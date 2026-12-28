"""Refit the frozen detail classifier and recount paired decisions without a browser.

Default uses numerical records. --retrain also re-extracts the public development
photos. --images adds the local, checksum-verified historical QA set. Never writes.
"""
import argparse
from hashlib import sha256
from io import BytesIO
import json
import math
from pathlib import Path
import sys

from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from backend import capture_quality as capture, detail_guard as guard
from scripts import audit_quality_holdout as audit, train_capture_quality as train
from scripts.audit_capture_transfer import CONDITIONS
from scripts.audit_quality_holdout import require

REPORT = ROOT / "docs/detail-guard-eval.json"
DEV = dict(zip(("near", "wide", "jintang"), train.SOURCES, strict=True))
VARIANTS = ("full", "bilinear", "reencoded", "small", "tiny", "moderate")
RADII = (0., .75, 1., 1.25)
POLICIES = ("old", "review", "strict", "research")
LABELS = (*capture.LABELS, "uncertain")
ROUTES = ("pillow", "edge")


def fit(features):
    """Equal mass per photo, preprocessing variant and class. Fold scaling into the two slopes."""
    cases = []
    for photo in DEV:
        require(set(features[photo]) == set(VARIANTS), "训练分组不符")
        for variant in VARIANTS:
            rows = features[photo][variant]
            require(len(rows) == 24 * len(RADII), "训练格数不符")
            for y in (0, 1):
                group = [x for i, x in enumerate(rows) if x is not None and bool(i % len(RADII)) == y]
                require(group and all(len(x) == 2 and all(0 < v <= 6 for v in x) for x in group), "训练特征异常")
                mass = 1 / (len(DEV) * len(VARIANTS) * 2 * len(group))
                cases.extend((a, b, y, mass) for a, b in group)
    mean = [sum(r[j] * r[3] for r in cases) for j in (0, 1)]
    std = [sum((r[j] - mean[j]) ** 2 * r[3] for r in cases) ** .5 for j in (0, 1)]
    samples = [((a - mean[0]) / std[0], (b - mean[1]) / std[1], y, mass) for a, b, y, mass in cases]
    u = v = bias = 0.
    for _ in range(250):
        du, dv, db = .005 * u, .005 * v, 0.
        for a, b, y, mass in samples:
            err = (1 / (1 + math.exp(-(a*u + b*v + bias))) - y) * mass
            du += err * a
            dv += err * b
            db += err
        u -= .7 * du
        v -= .7 * dv
        bias -= .7 * db
    u, v = u / std[0], v / std[1]
    return [round(w, 8) for w in (u, v, bias - u*mean[0] - v*mean[1])], len(samples)


def jpeg(image, quality):
    data = BytesIO()
    image.save(data, format="JPEG", quality=quality)
    data.seek(0)
    with Image.open(data) as source:
        return source.convert("RGB")


def extract(tiles):
    """Reproduce development augmentations entirely in memory, including rounded RGB resizes."""
    rows = {k: [] for k in VARIANTS}
    for _, image in tiles:
        def resized(side):
            size = tuple(round(n * side / max(image.size)) for n in image.size)
            return image.resize(size, Image.Resampling.LANCZOS)

        inputs = dict(full=image, bilinear=image, reencoded=resized(160), small=jpeg(resized(120), 88),
                      tiny=jpeg(resized(96), 88), moderate=jpeg(resized(224), 88))
        for name, original in inputs.items():
            for radius in RADII:
                blur = ImageFilter.GaussianBlur(radius * max(original.size) / 160)
                crop = original.filter(blur) if radius else original
                if name == "reencoded":
                    crop = jpeg(crop, 78)
                if name == "bilinear":
                    crop = crop.resize(tuple(round(x * (160 / max(crop.size))) for x in crop.size),
                                       Image.Resampling.BILINEAR)
                m = guard.detail_moments(guard.sampled_gray(crop))
                rows[name].append([m["bend"], m["turn"]] if m else None)
    return rows


def decisions(label, ambiguous, moments, model):
    """Run production strict and two frozen comparisons without passing any trial target."""
    score = guard.detail_score(moments, model)
    strict = guard.detail_decision(label, score, model)
    review = "uncertain" if strict != label else label
    resolve = ambiguous and score is not None and score >= model["strong"]
    return label, review, strict, "blur" if resolve else strict


def recount(records, model, previous=None):
    rows = []
    require(len(records) == 96, "单张分母不符")
    for i, (before, ambiguous, m, *after) in enumerate(records):
        require(type(before) is int and 0 <= before < len(LABELS) and type(ambiguous) is bool
                and (not ambiguous or LABELS[before] == "uncertain"), "原判或拒判原因不符")
        if m is not None:
            require(len(m) == 3 and type(m[0]) is int and 80 <= m[0] <= 51200
                    and all(0 < x <= 6 for x in m[1:]), "复核特征异常")
        moments = dict(zip(("support", "bend", "turn"), m, strict=True)) if m else None
        outputs = decisions(LABELS[before], ambiguous, moments, model)
        require([LABELS.index(k) for k in outputs[1:]] == after, "逐项分流不符")
        if previous is not None:
            old = previous[i]
            require(old["output"] == outputs[0] and (old.get("reason") == "ambiguous") == ambiguous,
                    "历史原判不符")
        rows.append(dict(target=capture.LABELS[i % 4], **dict(zip(POLICIES, outputs, strict=True))))
    result = {}
    for policy in POLICIES:
        summary = audit.outcome(rows, "single", policy)
        summary.update(gained=sum(r["old"] != r["target"] == r[policy] for r in rows),
                       lost=sum(r[policy] != r["target"] == r["old"] for r in rows),
                       newly_wrong=sum(r["old"] in ("uncertain", r["target"]) and
                                       r[policy] not in ("uncertain", r["target"]) for r in rows))
        result[policy] = summary
    return result


def verify(report):
    old = json.loads(audit.REPORT.read_text("utf8"))
    audit.verify(old)
    require(report["version"] == "detail-guard-eval-v1" and report["labels"] == list(LABELS)
            and report["primary"] == "strict" and report["policies"] == list(POLICIES), "版本或分流口径不同")
    require(audit.digest(capture.MODEL_PATH) == old["models"]["single"] == report["original_model"],
            "旧模型权重变化")
    require(report["development"] == {s: train.SOURCES[k] for s, k in DEV.items()}
            and report["regression"] == old["photos"], "照片来源不同")
    require(report["evidence_sha256"] == audit.trial_digest([report["freeze"], report["fit"], report["trials"]]),
            "特征或逐项摘要不符")
    require(set(report["fit"]) == set(DEV), "训练来源不符")
    model = guard.load_model()
    # The product drops the experimental version suffix. Every numeric parameter stays frozen.
    lab = dict(model, version=model["version"] + "-lab")
    serialized = json.dumps(lab, indent=2, allow_nan=False) + "\n"
    require(sha256(serialized.encode()).hexdigest() == report["freeze"]["methods"]["detail_model.json"],
            "与回归前冻结的模型参数不符")
    weights, used = fit(report["fit"])
    require(weights == model["weights"] and model == report["model"] and used == report["training_used"],
            "权重或阈值复算不符")
    sources = {*DEV, *old["photos"]}
    require(set(report["trials"]) == set(report["results"]) == sources, "来源遗漏")
    for name, levels in report["trials"].items():
        require(set(levels) == set(report["results"][name]) == set(CONDITIONS), "档位不符")
        for level, paths in levels.items():
            require(set(paths) == set(report["results"][name][level]) == set(ROUTES), "路径不符")
            for route, records in paths.items():
                require(levels["standard"][route][::4] == levels["mild"][route][::4], "原样格不一致")
                historical = name in old["trials"] and route == "pillow"
                prior = old["trials"][name]["single"][level] if historical else None
                require(recount(records, model, prior) == report["results"][name][level][route], "统计不符")


def replay(report, include_qa=False):
    """Optional full Pillow path. No QA image lookup until --images is explicit."""
    sources = list(DEV)
    if include_qa:
        from scripts.audit_locator_transfer import image
        sources.extend(audit.SOURCES)
    for source in sources:
        if source in DEV:
            tiles = list(train.crops(DEV[source]))
            require(extract(tiles) == report["fit"][source], "开发图特征不同 " + source)
        else:
            tiles = list(audit.grid(image(source)))
        for level, condition in CONDITIONS.items():
            saved = report["trials"][source][level]["pillow"]
            for (_, _, _, crop), row in zip(audit.single_examples(tiles, *condition), saved, strict=True):
                m = guard.detail_moments(guard.sampled_gray(crop))
                descriptor = [m[k] for k in ("support", "bend", "turn")] if m else None
                require(descriptor == row[2], "复核特征不同 " + source)
                old = capture.classify(crop)
                ambiguous = old["label"] == "uncertain" and old["advice"].startswith("几类拍摄")
                require(old["label"] == LABELS[row[0]] and ambiguous == row[1] and
                        guard.assess_capture(crop)["label"] == LABELS[row[4]], "产品分流不同 " + source)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--retrain", action="store_true", help="另从包内三张开发图重提训练特征并核对 Python 入口")
    parser.add_argument("--images", action="store_true", help="再加本机公开回归图，缺图即停，不下载")
    args = parser.parse_args(argv)
    report = json.loads(REPORT.read_text("utf8"))
    verify(report)
    if args.retrain or args.images:
        replay(report, args.images)
    print("已复算训练权重和所有分流。浏览器按封存数字重算。")
    print("开发图及历史回归图已复验" if args.images else "已复验开发图" if args.retrain else "未打开照片")
    print("轻度组，每张 24 项模糊中判为原样的数量，依次为原版和产品复核")
    for source in audit.SOURCES:
        print(source, *(route + "=" + "→".join(str(group[p]["confusion"][1][0]) for p in ("old", "strict"))
                        for route, group in report["results"][source]["mild"].items()))


if __name__ == "__main__":
    main()

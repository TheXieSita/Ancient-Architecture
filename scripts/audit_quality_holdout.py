"""Recount the archived capture holdouts. Only --images loads models and public QA photos."""
import argparse
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import random
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
REPORT = ROOT / "docs/quality-holdout.json"
SOURCES = {"A": "sceaux", "B": "sceaux", "courtyard": "courtyard"}
MODELS = {
    "single": "3b052fa61bea07135b6f7c9ab31940398393ea5cc479d46f6d06f2deb8142fb2",
    "pair": "c7ca50185de4816541c9a25472b2e13bf0e5abb8be580af944fbea0ce607f935",
}
LABELS = {"single": ["reference", "blur", "dark", "bright"],
          "pair": ["stable", "sharper", "softer", "lighter", "darker"]}
PAIR_TARGETS = ("stable", "softer", "sharper", "darker", "lighter", "lighter", "darker")
REVERSE = {"sharper": "softer", "softer": "sharper", "lighter": "darker", "darker": "lighter"}
LEVELS = {"single": ("standard", "mild"), "pair": ("standard", "mild", "stress")}
CONTROLS = ("different", "flat", "white", "alpha", "aspect", "noise", "shift")
PAIR_REASONS = {"transparent", "size", "clipped", "flat", "shape", "layout", "noise", "ambiguous", "mixed"}
SINGLE_REASONS = {"选区过小": "size", "选区含透明": "transparent", "色调过于均匀": "flat", "几类拍摄": "ambiguous"}
TILES = range(24)


def require(condition, message):
    if not condition:
        raise ValueError(message)


def digest(path):
    return sha256(path.read_text("utf-8").encode()).hexdigest()


def trial_digest(trials):
    return sha256(json.dumps(trials, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()).hexdigest()


def grid(im):
    for tile in TILES:
        y, x = divmod(tile, 6)
        yield tile, im.crop((im.width*x//6, im.height*y//4, im.width*(x+1)//6, im.height*(y+1)//4))


def single_examples(tiles, ranges, seed):
    """Match train_capture_quality.examples, but accept already verified, in-memory tiles."""
    from PIL import ImageEnhance, ImageFilter
    from backend import capture_quality as qc

    rng = random.Random(seed)
    for tile, im in tiles:
        yield tile, "reference", 1., im
        radius, dark, bright = (round(rng.uniform(*limits), 5) for limits in ranges)
        yield tile, "blur", radius, im.filter(ImageFilter.GaussianBlur(radius * max(im.size) / qc.SIDE))
        adjust = ImageEnhance.Brightness(im)
        yield tile, "dark", dark, adjust.enhance(dark)
        yield tile, "bright", bright, adjust.enhance(bright)


def single_trials(tiles, ranges, seed, model):
    from backend import capture_quality as qc
    from scripts import train_capture_quality as train

    rows = []
    for tile, target, factor, im in single_examples(tiles, ranges, seed):
        result = qc.classify(im, model)
        row = dict(tile=tile, target=target, factor=factor, output=result["label"],
                   baseline=train.baseline(result["metrics"]))
        if row["output"] == "uncertain":
            reason = next((v for k, v in SINGLE_REASONS.items() if result["advice"].startswith(k)), None)
            require(reason, "单张模型不可用或出现未知拒判原因")
            row["reason"] = reason
        else:
            row["score"] = result["confidence"]
        rows.append(row)
    return rows


def outcome(rows, task, field):
    labels = LABELS[task]
    matrix = [[sum(r["target"] == target and r[field] == pred for r in rows)
               for pred in [*labels, "uncertain"]] for target in labels]
    hits = sum(row[i] for i, row in enumerate(matrix))
    deferred = sum(row[-1] for row in matrix)
    result = dict(total=len(rows), correct=hits, wrong=len(rows)-hits-deferred, deferred=deferred,
                  changed_as_reference=sum(row[0] for row in matrix[1:]),
                  reference_as_changed=sum(matrix[0][1:-1]), confusion=matrix)
    if task == "pair":
        result["reversed"] = sum(REVERSE.get(r["target"]) == r[field] for r in rows)
    return result


def tally(rows, task):
    return dict(model=outcome(rows, task, "output"), baseline=outcome(rows, task, "baseline"),
                model_only=sum(r["output"] == r["target"] != r["baseline"] for r in rows),
                baseline_only=sum(r["baseline"] == r["target"] != r["output"] for r in rows),
                reasons=dict(Counter(r["reason"] for r in rows if r["output"] == "uncertain")))


def check_row(row, task, control=False):
    labels = LABELS[task]
    refused = row["output"] == "uncertain"
    fields = {"id", "output"} if control else {"target", "baseline", "output"}
    if not control:
        fields.update({"tile", "factor"} if task == "single" else {"id"})
        can_defer = task == "pair" and refused and row["reason"] not in ("ambiguous", "mixed")
        require(row["baseline"] in (["uncertain"] if can_defer else labels), "基线输出不符")
    if refused:
        fields.add("reason")
        valid = SINGLE_REASONS.values() if task == "single" else PAIR_REASONS
        require(row["reason"] in valid, "未知拒判原因")
    else:
        require(row["output"] in labels, "未知输出")
        if not control:
            fields.add("score")
            require((.6 if task == "single" else .63) <= row["score"] <= 1, "分值不符")
    require(set(row) == fields, "逐项字段不符")


def recount(source, data):
    ids = [f"{source}#{tile:02d}" for tile in TILES]
    require(set(data) == {"single", "pair", "controls", "factors"}, "分组不符")
    require(set(data["factors"]) == set(ids), "双图参数遗漏")
    for value in data["factors"].values():
        require(set(value) == {"standard", "mild"} and all(
            len(vals) == 3 and all(0 < v <= 3 for v in vals) for vals in value.values()), "双图参数不符")
    result = {}
    for task, levels in LEVELS.items():
        require(set(data[task]) == set(levels), "条件不符")
        result[task] = {}
        for level in levels:
            rows = data[task][level]
            if task == "single":
                require([(r["tile"], r["target"]) for r in rows] ==
                        [(n, k) for n in TILES for k in LABELS[task]], "单张顺序不符")
                require(all(0 < r["factor"] <= 4.2 for r in rows), "单张参数不符")
            else:
                require([(r["id"], r["target"]) for r in rows] ==
                        [(i, k) for i in ids for k in PAIR_TARGETS], "双图顺序不符")
            for row in rows:
                check_row(row, task)
            result[task][level] = tally(rows, task)
    require(data["single"]["standard"][::4] == data["single"]["mild"][::4], "原样格不一致")
    require(set(data["controls"]) == set(CONTROLS), "异常对照遗漏")
    result["controls"] = {}
    for name, rows in data["controls"].items():
        require([r["id"] for r in rows] == ids, "异常对照顺序不符")
        for row in rows:
            check_row(row, "pair", control=True)
        deferred = sum(r["output"] == "uncertain" for r in rows)
        passed = deferred + sum(name == "shift" and r["output"] == "stable" for r in rows)
        result["controls"][name] = dict(total=len(rows), correct=passed, wrong=len(rows)-passed,
                                        deferred=deferred, reasons=dict(Counter(
                                            r["reason"] for r in rows if r["output"] == "uncertain")))
    return result


def evaluation():
    sys.path.insert(0, str(ROOT))
    from backend import capture_quality as qc
    from scripts import train_capture_pair as pair, train_capture_quality as train
    from scripts.audit_capture_transfer import CONDITIONS
    from scripts.audit_locator_transfer import PUBLIC_QA, image

    runner = ROOT / "scripts/fit_capture_pair.mjs"
    methods = {"single": Path(qc.__file__), "pair": pair.MODEL.with_name("pairQuality.js"),
               "single_generator": Path(train.__file__), "pair_generator": Path(pair.__file__),
               "runner": runner, "audit": Path(__file__)}
    require(dict(single=digest(qc.MODEL_PATH), pair=digest(pair.MODEL)) == MODELS, "冻结参数已变更")
    require((train.ROWS, train.COLS, qc.SIDE, pair.SIDE) == (4, 6, 160, 96), "采样方式不符")
    model = qc._model()
    trials, results = {}, {}
    for source in SOURCES:
        tiles = list(grid(image(source)))
        single = {level: single_trials(tiles, *condition, model) for level, condition in CONDITIONS.items()}
        plates = [pair.plate(im, source, tile) for tile, im in tiles]
        payload = dict(auditHoldout=True, data={source: plates})
        output = subprocess.run(["node", str(runner)], cwd=ROOT, check=True, stdout=subprocess.PIPE,
                                input=json.dumps(payload).encode(), timeout=120).stdout
        checked = json.loads(output)[source]
        trials[source] = dict(single=single, pair={k: checked[k]["rows"] for k in LEVELS["pair"]},
                              controls={k: checked["controls"][k]["rows"] for k in CONTROLS},
                              factors={p["id"]: p["factors"] for p in plates})
        results[source] = recount(source, trials[source])
        for k in LEVELS["pair"]:
            for field in ("model", "baseline"):
                require(checked[k][field].items() <= results[source]["pair"][k][field].items(),
                        "与原双图统计不一致")
        for k in CONTROLS:
            cell = checked["controls"][k]
            require(all(cell[f] == results[source]["controls"][k][f] for f in ("correct", "deferred", "total")),
                    "与原异常对照统计不一致")
    return dict(version="quality-holdout-v1", buildings=SOURCES, labels=LABELS, models=MODELS,
                photos={s: PUBLIC_QA[s][1] for s in SOURCES},
                methods={k: digest(p) for k, p in methods.items()}, results=results,
                trial_sha256=trial_digest(trials), trials=trials)


def verify(report):
    require(report["version"] == "quality-holdout-v1" and report["labels"] == LABELS
            and report["models"] == MODELS and report["buildings"] == SOURCES, "封存口径不同")
    require(set(report["photos"]) == set(report["trials"]) == set(SOURCES), "来源不符")
    require({s: recount(s, report["trials"][s]) for s in SOURCES} == report["results"], "逐项统计不符")
    require(trial_digest(report["trials"]) == report["trial_sha256"], "逐项摘要不符")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--images", action="store_true", help="按本机公开 QA 照片完整复算，不下载")
    parser.add_argument("--init", action="store_true", help="仅首次创建，必须搭配 --images")
    args = parser.parse_args(argv)
    if args.init and (not args.images or REPORT.exists()):
        parser.error("仅可配合 --images 初次创建封存表")
    if args.init:
        report = evaluation()
        verify(report)
        with REPORT.open("x", encoding="utf-8", newline="\n") as out:
            json.dump(report, out, ensure_ascii=False, indent=2, allow_nan=False)
            out.write("\n")
    else:
        report = json.loads(REPORT.read_text("utf-8"))
        verify(report)
        if args.images:
            require(evaluation() == report, "完整推理与封存结果不一致")
    print("已从本机原图推理" if args.images else "仅复算封存表，未加载照片、模型和推理代码")
    print("命中/错判/拒判，分母含拒判")
    for source, summary in report["results"].items():
        for task, levels in LEVELS.items():
            for level in levels:
                group = summary[task][level]
                fields = ["correct", "wrong", "deferred"]
                print(source, task, level, *(
                    name + "=" + "/".join(str(group[name][f]) for f in fields)
                    for name in ("model", "baseline")))
        print(source, "异常对照未通过", {k: v["wrong"] for k, v in summary["controls"].items()})


if __name__ == "__main__":
    main()

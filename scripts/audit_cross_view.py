"""Offline, post-development comparison. Never writes a report or an image.

Default validation uses the standard library. --examples replays the shipped
subset and the corruption checks. --images also needs the original local
castle and courtyard fixtures. No trials here are a new blind benchmark.
"""

import argparse
import base64
import copy
import io
import json
import os
import platform
import statistics
import subprocess

if __package__:
    from . import audit_registration as old
else:
    import audit_registration as old

ROOT = old.ROOT
REPORT = ROOT / "docs/cross-view-eval.json"
REPORT_SHA256 = "35c1d91304a6aa65b6d9b170cd5585933b1f0a6f80cdcdbbffb71a021e21f518"
QINIAN = "frontend/public/examples/qinian/record.json"
FILES = (
    "scripts/cross_view_edge.cjs", "scripts/audit_registration.py",
    "docs/registration-eval.json", QINIAN,
    "frontend/public/examples/retake/retake-blur.json",
    "frontend/public/examples/retake/retake-clear.json",
    old.OFFLINE + "crossView.js", old.OFFLINE + "crossView.worker.ts",
    old.OFFLINE + "registerCrossView.ts",
)
RETAKE = (
    "ae66826233ee95f5e6dd0ee2bd49f644ad8b5103e7c65c95937436b8412c4b41",
    "4062aa0ea120b88430c3661f616bc9d38b6cac35575643ec989b759e6d7c3058",
)
require = old.require


def signatures():
    return {**old.signatures(), **{n: old.digest((ROOT / n).read_bytes()) for n in FILES}}


def verify_inputs(saved, actual):
    """V1.0 changed one editorial caption. Verify every other byte against the sealed run."""
    if saved == actual:
        return
    data = (ROOT / QINIAN).read_bytes()
    caption = "以下为示例人工校注".encode()
    require(data.count(caption) == 1 and actual.get(QINIAN) == old.digest(data),
            "unexpected Qinian release record")
    expected = "b161c662b913cf04147ab2994dcba9d08eec87c99e92c8b63caabf07f30e7c52"
    previous = "490508e48808a752cdbf48e09702687dc8c40db0eb2795f9cf1a1cdbc750e97e"
    require(actual[QINIAN] == expected and saved == {**actual, QINIAN: previous},
            "algorithm or inputs changed")


def frozen():
    report = json.loads(old.REPORT.read_text("utf8"))
    require(old.canonical(old.score(old.raw_answers(report))) == old.canonical(report),
            "first observations or scoring changed")
    return report["pairs"]


def controls(images):
    """Generate in memory only. All files are allowlisted independently of records."""
    from PIL import Image, ImageFilter

    record = json.loads((ROOT / QINIAN).read_text("utf8"))
    keys = json.loads((ROOT / "scripts/locator_pairs.json").read_text("utf8"))
    assets = record["assets"]
    sign = keys["pairs"][1]
    views = ("wide", "near")
    for name, asset in zip(views, assets, strict=True):
        require(old.PHOTOS[name][2] == asset["photo_id"], "invalid example asset")

    def photo(sha):
        with Image.open(io.BytesIO(images[sha])) as image:
            return {"size": list(image.size), "sha256": sha}

    def one(key, subset, source, target, box, expected=None, **extra):
        return dict(id=key, subset=subset, source=photo(source), target=photo(target),
                    rows=[dict(id=key, source=box, expected=expected, **extra)])

    for i, (start, end) in enumerate((views, views[::-1])):
        a, b = assets[i], assets[1-i]
        yield one("record-" + start, "archive", a["photo_id"], b["photo_id"], a["pixels"],
                  b["pixels"], sign=sign[end])

    for sha in RETAKE:
        data = (ROOT / f"frontend/public/examples/retake/{sha[:20]}.jpg").read_bytes()
        require(old.digest(data) == sha, "unexpected retake image")
        images[sha] = data
    for name, dest in (("clear", assets[1]["photo_id"]), ("blur", RETAKE[1])):
        key = "retake-" + name
        doc = json.loads((ROOT / f"frontend/public/examples/retake/{key}.json").read_text("utf8"))
        pair = doc["follow"]["versions"][-1]["images"]
        require([a["photo_id"] for a in pair] == [RETAKE[0], dest], "wrong retake version")
        yield one(key, "masked", RETAKE[0], dest, pair[0]["pixels"])

    # Two directions x two affected sides x two regions x three changes.
    # These are deliberate abstention checks even though the underlying photo
    # is the same. Never include them in the 'no corresponding subject' count.
    for i, start in enumerate(views):
        for side in ("source", "target"):
            altered = i if side == "source" else 1-i
            asset = assets[altered]
            for scope, region in (("archive", asset["pixels"]), ("sign", sign[views[altered]])):
                for radius in (0, 12, 32):
                    with Image.open(io.BytesIO(images[asset["photo_id"]])) as original:
                        image = original.convert("RGB")
                    if radius:
                        image.paste(image.crop(region).filter(ImageFilter.GaussianBlur(radius)), tuple(region))
                    else:
                        image.paste((125, 125, 125), tuple(region))
                    stream = io.BytesIO()
                    image.save(stream, format="JPEG", quality=96)
                    digest = old.digest(stream.getvalue())
                    images[digest] = stream.getvalue()
                    source, target = [a["photo_id"] for a in (assets[i], assets[1-i])]
                    action = f"blur{radius}" if radius else "gray"
                    yield one(f"{start}-{side}-{scope}-{action}", "altered",
                              digest if side == "source" else source,
                              digest if side == "target" else target, assets[i]["pixels"])


def collect(examples):
    import PIL

    files = signatures()
    groups, images = old.image_groups(examples)
    for index, group in enumerate(groups):
        group["subset"] = "stress" if index < (7 if examples else 16) else "prior"
    groups.extend(controls(images))
    env = {k: v for k, v in os.environ.items() if k not in ("DEBUG", "PWDEBUG", "DEBUG_FILE")}
    with subprocess.Popen(["node", "scripts/cross_view_edge.cjs"], cwd=ROOT, env=env,
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE) as child:
        def receive():
            line = child.stdout.readline()
            require(line and len(line) < 4096, "invalid browser response")
            return json.loads(line)

        def exchange(payload):
            child.stdin.write((old.canonical(payload) + "\n").encode())
            child.stdin.flush()
            return receive()

        runtime = dict(receive(), platform=platform.system(), python=platform.python_version(),
                       pillow=PIL.__version__)
        for group in groups:
            actual = exchange({k: base64.b64encode(images[group[k]["sha256"]]).decode("ascii")
                               for k in ("source", "target")})
            require(actual == [group["source"], group["target"]], "browser image mismatch")
            for row in group["rows"]:
                result = exchange(row["source"])
                require(set(result) == {"baseline", "current", "workerMs"}, f"{row['id']}: driver failed")
                row.update(result)
            print(group["id"], len(group["rows"]), flush=True)
        child.stdin.close()
        require(child.wait(timeout=30) == 0, "driver did not exit")
    require(files == signatures(), "code changed during evaluation")
    return dict(runtime=runtime, files=files, pairs=groups)


def judge(reply, row, size):
    box = reply["box"]
    require(set(reply) == {"box", "support", "reason"}, "bad response shape")
    allowed = ("both", "return", "mutual") if box else (
        "geometry", "appearance", "distant", "conflict", "points", "alpha")
    require(reply["reason"] in allowed, "unknown decision")
    result = old.judge("current", reply, row["expected"], size)
    if "sign" in row:
        sign = row["sign"]
        require(old.valid_box(sign, size), "bad sign label")
        result["signCoverage"] = None if not box else (
            max(0, min(sign[2], box[2]) - max(sign[0], box[0])) *
            max(0, min(sign[3], box[3]) - max(sign[1], box[1])) /
            ((sign[2]-sign[0]) * (sign[3]-sign[1])))
    return result


def score(raw):
    result = copy.deepcopy(raw)
    verify_inputs(result["files"], signatures())
    groups = result["pairs"]
    original = frozen()
    require(len(groups) == len(original) + 28, "wrong group count")
    for index, group in enumerate(original):
        newer = groups[index]
        labels = [dict(id=r["id"], **old.label(r)) for r in group["rows"]]
        require(dict(group, rows=labels, subset="stress" if index < 16 else "prior") ==
                dict(newer, rows=[dict(id=r["id"], **old.label(r)) for r in newer["rows"]]),
                "different test, ordering or reference rectangle")
        for before, after in zip(group["rows"], newer["rows"], strict=True):
            require(after["baseline"] == {k: before["final"][k] for k in ("box", "support", "reason")},
                    f"{after['id']}: original result changed")

    stats = {}
    for subset, expected in (("prior", 124), ("stress", 96), ("archive", 2), ("masked", 2), ("altered", 24)):
        part = [g for g in groups if g["subset"] == subset]
        rows = [r for g in part for r in g["rows"]]
        require(len(rows) == expected, "wrong sample count")
        for group in part:
            for row in group["rows"]:
                require(old.valid_box(row["source"], group["source"]["size"]), "invalid source")
                require(0 <= row["workerMs"] <= 25000, "timeout")
                size = group["target"]["size"]
                for field in ("baseline", "current"):
                    row[field] = judge(row[field], row, size)
        counts = {"count": len(rows), "medianMs": statistics.median(r["workerMs"] for r in rows),
                  "maxMs": max(r["workerMs"] for r in rows)}
        for field in ("baseline", "current"):
            values = [r[field]["decision"] for r in rows]
            counts[field] = {k: values.count(k) for k in ("hit", "misplaced", "miss", "reject", "falsePositive")}
        stats[subset] = counts
    return dict(result, format="cross-view-eval-v1", threshold=.5, stats=stats)


def raw_answers(report):
    pairs = copy.deepcopy(report["pairs"])
    for group in pairs:
        for row in group["rows"]:
            for field in ("baseline", "current"):
                for key in ("iou", "decision", "signCoverage"):
                    row[field].pop(key, None)
    return dict(runtime=report["runtime"], files=report["files"], pairs=pairs)


def replay(raw, examples):
    again = collect(examples)
    verify_inputs(raw["files"], again["files"])
    reference = raw["pairs"]
    if examples:
        reference = reference[:7] + [g for g in reference[16:] if
                                     g["subset"] != "prior" or g["id"].startswith("qinian-")]
    count = 0
    for a, b in zip(reference, again["pairs"], strict=True):
        for pair in (a, b):
            for r in pair["rows"]:
                require(0 <= r.pop("workerMs") <= 25000, "timeout")
        require(a == b, f"{a['id']}: numeric difference")
        count += len(a["rows"])
    print("Replayed", count, "responses per method", again["runtime"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    options = parser.add_mutually_exclusive_group()
    options.add_argument("--images", action="store_true")
    options.add_argument("--examples", action="store_true")
    args = parser.parse_args()
    data = REPORT.read_bytes()
    require(old.digest(data) == REPORT_SHA256, "report bytes changed")
    report = json.loads(data)
    raw = raw_answers(report)
    require(old.canonical(score(raw)) == old.canonical(report), "scores changed")
    for subset, stats in report["stats"].items():
        print(subset, stats)
    if args.images or args.examples:
        replay(raw, args.examples)


if __name__ == "__main__":
    main()

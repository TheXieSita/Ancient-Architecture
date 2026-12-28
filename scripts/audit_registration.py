"""Re-score first observations with stdlib only, or replay locally in Edge.

No switches write to the report. The page never receives the answer key.
"""

import argparse
import base64
import copy
import hashlib
import io
import json
import math
import os
import platform
import subprocess
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
REPORT = ROOT / "docs/registration-eval.json"
OFFLINE = "frontend/src/features/desk/offline/"
MODES = ("single", "projected", "assess", "final")
FULL = "d4974e765a727cf63957c68abf92431aea61d2ccf2526b73467fe9ba0be2fe9c"
SUBSET = "29114c4451c4d0ca68b9c21b1f42650eac1a0e08518477ad39199d5d27272800"
# SHA-256 of the first run's answers, identities, key, file digests and runtime,
# excluding all derived values (IoUs, decisions and totals).
SEAL = "f3a31fdce39513a0ce1c66c4b00152e3757b2b4fe31d2958f109d325068c76a7"
FILES = [
    OFFLINE + name for name in (
        "featureAlignment.js", "alignment.ts", "alignment.worker.ts", "FindArea.tsx",
        "locator.js", "locatorModel.json", "locator.worker.ts", "caseFiles.ts",
    )
] + [
    "frontend/src/lib/photo.ts", "frontend/src/lib/crypto.ts", "scripts/registration_edge.cjs",
    "scripts/registration_stress.py", "docs/registration-stress-protocol.md",
    "scripts/locator_pairs.json", "scripts/locator_castle.json",
]
# Identical controls and input allowlist to browser_locator.cjs. Additional
# synthetic fixtures are read and checked inside registration_stress.pairs.
PHOTOS = {
    "wide": ("frontend/public/examples/qinian/wide.jpg", (3000, 2000),
             "4e365b83d59941d9dd0f70d8c4bfad986c4ea68f3f162e03daa0399292cd4e38"),
    "near": ("frontend/public/examples/qinian/near.jpg", (3888, 2592),
             "cb0560d46e5200cf4547a55b7e807fc0a087561aca372d0edf71b821fc81f8fe"),
    "old": ("frontend/public/examples/jintang/original.jpg", (3072, 1728),
            "11f42e1a20b41594d8c271d70dca7029214384777a209478c58856e85d431c2c"),
    "A": ("work/followup-check/100_7101.JPG", (2832, 2128),
          "05de696ef02054a3d22af94f48fa3cb88df801cfe48561ad82010a130f408723"),
    "B": ("work/followup-check/100_7105.JPG", (2832, 2128),
          "e67d29ccf210fab3227fec99e5a32862d3266f81bf4694eeb30cbe984a0b309f"),
}


def require(ok, message):
    if not ok:
        raise ValueError(message)


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def signatures():
    return {name: digest((ROOT / name).read_bytes()) for name in FILES}


def label(row):
    return {k: row[k] for k in ("source", "expected")}


def stress_hash(groups):
    stream = hashlib.sha256()
    for group in groups:
        item = {k: group[k] for k in ("id", "kind")}
        for side in ("source", "target"):
            item[side] = group[side]["sha256"]
        item["rows"] = [label(row) for row in group["rows"]]
        stream.update((canonical(item) + "\n").encode())
    return stream.hexdigest()


def old_keys(examples):
    """Reconstruct every old label, including all four absent regions."""
    def photo(key):
        _, size, sha = PHOTOS[key]
        return {"size": list(size), "sha256": sha}

    for name, file, views, other in (
        ("qinian", "locator_pairs", ("wide", "near"), "old"),
        ("castle", "locator_castle", ("A", "B"), "wide"),
    ):
        if examples and name == "castle":
            continue
        keys = json.loads((ROOT / f"scripts/{file}.json").read_text("utf8"))
        for start, end in (views, views[::-1]):
            tracks = [("matched", end, keys["pairs"]), ("wrong-photo", other, keys["pairs"])]
            if start == "wide":
                tracks.append(("crop-away", end, keys["absent"]))
            for kind, target, rows in tracks:
                if kind == "crop-away":
                    prefix = "absent"
                elif name == "castle":
                    prefix = ("castle-" if target == end else "wide-") + start
                else:
                    prefix = ("" if target == end else "other-") + start
                yield {
                    "id": "qinian-absent" if kind == "crop-away" else f"{name}-{start}-{target}",
                    "kind": kind,
                    "source": photo(start), "target": photo(target),
                    "rows": [{"id": f"{prefix}-{i:02}", "source": row[start],
                              "expected": row.get(target)} for i, row in enumerate(rows, 1)],
                }


def image_groups(examples):
    # Import Pillow and read any images only after an explicit replay request.
    from PIL import Image
    if __package__:
        from .registration_stress import pairs
    else:
        from registration_stress import pairs

    def info(data, orientation=1):
        with Image.open(io.BytesIO(data)) as image:
            require(image.format == "JPEG" and image.getexif().get(274, 1) == orientation, "bad JPEG")
            return {"sha256": digest(data), "size": list(image.size)}

    groups = []
    images = {}
    for pair in pairs(examples_only=examples):
        for side in ("source", "target"):
            data = pair[side]
            pair[side] = info(data)
            images[pair[side]["sha256"]] = data
        for i, row in enumerate(pair["rows"], 1):
            row["id"] = f"{pair['id']}-{i:02}"
        groups.append(pair)
    require(stress_hash(groups) == (SUBSET if examples else FULL), "stress input digest changed")
    for key, (path, size, sha) in PHOTOS.items():
        if sha in images or (examples and key in ("A", "B")):
            continue
        data = (ROOT / path).read_bytes()
        require(digest(data) == sha, f"{key}: image digest changed")
        # The pinned wide JPEG has an unspecified (0) orientation. Edge's
        # openPhoto must independently confirm the expected display dimensions.
        require(info(data, 0 if key == "wide" else 1)["size"] == list(size), f"{key}: image size changed")
        images[sha] = data
    groups.extend(old_keys(examples))
    return groups, images


def collect(examples, log=lambda entry: None):
    """Only send the two photographs, then one source box per exchange."""
    import PIL
    files = signatures()
    groups, images = image_groups(examples)
    env = {k: v for k, v in os.environ.items() if k not in ("DEBUG", "PWDEBUG", "DEBUG_FILE")}
    with subprocess.Popen(["node", "scripts/registration_edge.cjs"], cwd=ROOT, env=env,
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE) as child:
        def receive():
            line = child.stdout.readline()
            require(line and len(line) < 4096, "Edge stopped or returned an unexpected reply")
            return json.loads(line)

        def exchange(payload):
            child.stdin.write((canonical(payload) + "\n").encode())
            child.stdin.flush()
            return receive()

        runtime = dict(receive(), platform=platform.system(), python=platform.python_version(),
                       pillow=PIL.__version__)
        header = {"runtime": runtime, "files": files}
        log(header)
        for group in groups:
            sides = [group[k] for k in ("source", "target")]
            actual = exchange({k: base64.b64encode(images[group[k]["sha256"]]).decode("ascii")
                               for k in ("source", "target")})
            require(actual == sides or actual == {"error": "decode-error"}, "browser input mismatch")
            log({key: value for key, value in group.items() if key != "rows"})
            for row in group["rows"]:
                reply = exchange(row["source"])
                if "error" in reply:
                    reply = {key: reply for key in MODES}
                require(set(reply) == set(MODES), "missing method")
                row.update(reply)
                log(row)
            print(group["id"], len(group["rows"]), flush=True)
        child.stdin.close()
        require(child.wait(timeout=30) == 0, "Edge driver failed")
    require(signatures() == files, "inputs changed during run")
    return dict(header, pairs=groups)


def valid_box(box, size, pixels=True):
    if not isinstance(box, list) or len(box) != 4:
        return False
    types = (int,) if pixels else (float, int)
    if not all(type(v) in types and math.isfinite(v) for v in box):
        return False
    x, y, r, b = box
    return (0 <= x < r <= size[0] and 0 <= y < b <= size[1]
            and (not pixels or min(r - x, b - y) >= 2))


def overlap(a, b):
    """Half-open original pixel coordinates. Do not round the target label."""
    def area(box):
        return (box[2] - box[0]) * (box[3] - box[1])

    shared = math.prod(max(0, min(a[i + 2], b[i + 2]) - max(a[i], b[i])) for i in (0, 1))
    return shared / (area(a) + area(b) - shared)


def judge(method, reply, expected, size):
    error = reply.get("error")
    box = reply.get("box")
    if error:
        require(error in {"invalid-box", "exception", "invalid-reply", "timeout",
                          "page-error", "decode-error"}, "unknown error")
        if error == "invalid-box":
            require(box is not None and not valid_box(box, size), "incorrect invalid-box tag")
        return dict(reply, iou=None, decision="error")
    require("box" in reply and (box is None or valid_box(box, size)), "invalid output")
    if method == "single":
        count, reason = reply["count"], reply["reason"]
        require(type(count) is int and count in range(4) and bool(count) == bool(box), "bad count")
        if reason == "ambiguous":
            require(count != 1, "ambiguous singleton displayed")
        elif reason:
            require(count == 0 and reason in ("weak", "flat", "size", "alpha"), "bad suppression")
        else:
            require(count > 0, "no single-region candidate")
    else:
        support = reply["support"]
        require(type(support) is int and (6 <= support <= 150 if box else support == 0),
                "invalid support")
        if method == "final":
            reasons = ("both", "return") if box else (
                "geometry", "appearance", "distant", "conflict", "points", "alpha")
            require(reply["reason"] in reasons, "unexpected calibration decision")
    iou = None
    if expected is None:
        decision = "reject" if box is None else "falsePositive"
    elif box is None:
        decision = "miss"
    else:
        iou = overlap(box, expected)
        decision = "hit" if iou >= .5 else "misplaced"
    return dict(reply, iou=iou, decision=decision)


def summary(groups):
    rows = [row for group in groups for row in group["rows"]]
    pos = sum(row["expected"] is not None for row in rows)
    neg = len(rows) - pos
    counts = {"present": pos, "absent": neg}
    for mode in MODES:
        decisions = [row[mode]["decision"] for row in rows]
        n = {k: decisions.count(k) for k in ("hit", "misplaced", "miss", "reject", "falsePositive")}
        n["shownPresent"] = n["hit"] + n["misplaced"]
        n["errorPresent"] = pos - n["shownPresent"] - n["miss"]
        n["errorAbsent"] = neg - n["reject"] - n["falsePositive"]
        require(n["errorPresent"] + n["errorAbsent"] == decisions.count("error"), "count mismatch")
        counts[mode] = n
    return counts


def statistics(groups):
    def grouped(key):
        bins = {}
        for group in groups:
            bins.setdefault(key(group), []).append(group)
        return {name: summary(part) for name, part in bins.items()}

    return {"all": summary(groups), "bySource": grouped(lambda g: g["id"].split("-")[0]),
            "byCondition": grouped(lambda g: g["kind"])}


def raw_answers(report):
    groups = copy.deepcopy(report["pairs"])
    for group in groups:
        for row in group["rows"]:
            for mode in MODES:
                del row[mode]["iou"], row[mode]["decision"]
    return {"runtime": report["runtime"], "files": report["files"], "pairs": groups}


def score(raw):
    """Start from the first numeric observations, not stored IoUs or totals."""
    require(digest(canonical(raw).encode()) == SEAL, "frozen observations changed")
    require(signatures() == raw["files"], "source or protocol digest changed")
    result = copy.deepcopy(raw)
    groups = result["pairs"]
    require(stress_hash(groups[:16]) == FULL and stress_hash(groups[:7]) == SUBSET,
            "synthetic labels or encoded image digests changed")
    require(len(groups) == 25, "expected 16 synthetic pairs and 9 old blocks")
    seen = set()
    for index, group in enumerate(groups):
        if index < 16:
            require(len(group["rows"]) == 6, "bad synthetic group")
            for i, row in enumerate(group["rows"], 1):
                require(row["id"] == f"{group['id']}-{i:02}", "wrong synthetic row order")
        for row in group["rows"]:
            require(row["id"] not in seen, "duplicate row")
            seen.add(row["id"])
            require(valid_box(row["source"], group["source"]["size"]), "bad source box")
            size, expected = group["target"]["size"], row["expected"]
            require(expected is None or valid_box(expected, size, False), "bad reference")
            for mode in MODES:
                row[mode] = judge(mode, row[mode], expected, size)
    for group, fixed in zip(groups[16:], old_keys(False), strict=True):
        labels = [dict(label(row), id=row["id"]) for row in group["rows"]]
        require(dict(group, rows=labels) == fixed, "old label mismatch")
    stats = {"stress": statistics(groups[:16]), "prior": statistics(groups[16:])}
    for subset, counts in (("stress", (76, 20)), ("prior", (60, 64))):
        totals = stats[subset]["all"]
        require((totals["present"], totals["absent"]) == counts, "unexpected denominators")
    return dict(result, format="registration-eval-v1", stressSha256=FULL, examplesSha256=SUBSET,
                threshold=.5, stats=stats)


def verify_replay(raw, examples):
    rerun = collect(examples)
    frozen = raw["pairs"]
    if examples:
        frozen = frozen[:7] + [g for g in frozen[16:] if g["id"].startswith("qinian-")]
    print("Replay runtime", rerun["runtime"])
    require(rerun["files"] == raw["files"], "replay source digest changed")
    diff = []
    for current, prior in zip(rerun["pairs"], frozen, strict=True):
        require(dict(current, rows=[]) == dict(prior, rows=[]), "different replay input")
        for a, b in zip(current["rows"], prior["rows"], strict=True):
            if a != b:
                diff.append((b["id"], [k for k in b if a.get(k) != b[k]]))
    require(not diff, f"replay differences {diff}")
    print("Verified numeric replies", sum(len(g["rows"]) for g in frozen))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--images", action="store_true", help="replay with pinned local JPEGs")
    parser.add_argument("--examples", action="store_true", help="replay bundled subset only")
    args = parser.parse_args()
    report = json.loads(REPORT.read_text("utf8"))
    raw = raw_answers(report)
    require(canonical(score(raw)) == canonical(report), "derived data changed")
    for group, item in report["stats"].items():
        data = item["all"]
        print(group, "present", data["present"], "absent", data["absent"])
        for mode in MODES:
            print(" ", mode, data[mode])
    if args.images or args.examples:
        verify_replay(raw, args.examples)


if __name__ == "__main__":
    main()

"""Recompute the matched trial and unblind every label against the original image and answer."""
import base64
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from scripts import audit_crop_reader, benchmark_vision as bench
from scripts.local_matched_probe import PROMPT, packet
from backend.crop_runtime import OPTIONS

ARMS = {"frame": "同提示 · 全图", "patch": "同提示 · 裁剪", "reader": "工作台 · 局部盲读"}
KINDS = {"YY":"yes", "NN":"no", "UU":"unclear"}


def check(ok, why):
    if not ok:
        raise ValueError(why)


def load(stem):
    return json.loads((ROOT / f"docs/{stem}.json").read_text("utf8"))


def collect():
    from backend.model import parse_vision_json
    frames = {}
    for case in bench.DATA["samples"]:
        _, url, meta = bench.sample(case)
        frames[case["id"]] = (base64.b64decode(url.split(",")[1], validate=True), meta)
    report = load("vision-matched")
    original = load("vision-local")
    rows = {}
    images = {}
    sequence = [(name, arm) for i, name in enumerate(frames)
                for arm in (("frame","patch") if i % 2 == 0 else ("patch","frame"))]
    check(report["mode"] == "local_offline" and report["network_calls"] == 0, "仅限离线")
    check(report["calls"] == len(sequence) and report["files"] == original["files"]
          and report["options"] == original["options"] == OPTIONS, "模型配置或调用数不符")
    for (name, arm), row in zip(sequence, report["results"], strict=True):
        crop, ctx = frames[name]
        check((row["id"], row["arm"], row["input"]) == (name, arm, ctx), "输入样本或顺序不符")
        call, = row["calls"]
        trace = call["local"]
        image = ctx["photo" if arm == "frame" else "crop"]
        check(trace["system"] == PROMPT and trace["request"] == packet(ctx) and trace["images"] == [image],
              "调用提示、图片或参数不符")
        if row["status"] == "完成":
            raw = parse_vision_json(call["answer"])
            check(bench.structure(raw, False) and raw["evidence_ref"] == ctx["evidence_ref"]
                  and raw["facts"] == row["assertions"] and trace["exit_code"] == 0, "实发原答不符")
        else:
            check(not row["assertions"], "失败样本不应计入核图")
        images[ctx["crop"]] = crop
        rows[name, arm] = dict(picture=ctx["crop"], raw=call.get("answer",""), seconds=call["seconds"],
                              label=row["status"], statements=row["assertions"], ran=True)
    product, repeat = load("crop-reader-eval"), load("reader-trace")
    audit_crop_reader.verify(product)
    audit_crop_reader.verify(repeat, require_trace=True)
    same = 0
    for first, second, (name, _, png, _) in zip(product["results"], repeat["results"],
                                                audit_crop_reader.inputs(), strict=True):
        result = first["result"]
        same += {k:v for k,v in result.items() if k != "seconds"} == {
            k:v for k,v in second["result"].items() if k != "seconds"}
        images[result["crop"]] = png
        rows[name,"reader"] = dict(picture=result["crop"], raw=(second["trace"] or {}).get("answer",""),
            label="完成" if result["ran"] else result.get("note","调用失败"), seconds=result.get("seconds",0),
            statements=result.get("statements",[]), ran=result["ran"], product=result)
    return rows, images, same


def audit():
    rows, images, same = collect()
    panel = load("vision-matched-panel")
    votes, distinct = {}, set()
    for group in panel["batches"]:
        pic = group["image"]
        check(pic in images and sha256(images[pic]).hexdigest() == pic, "核图图片不符")
        for entry in group["items"]:
            statement = entry["text"]
            check((pic,statement) not in distinct, "重复题未合并")
            distinct.add((pic,statement))
            check(len(entry["votes"]) == len(entry["notes"]) == 2 and all(c in "YNU" for c in entry["votes"])
                  and all(str(n).strip() for n in entry["notes"]), "核图票据不全")
            check(bool(entry["refs"]), "票据缺少来源")
            for name,arm,i in entry["refs"]:
                key = name,arm,i
                check(key not in votes, "重复计票")
                row = rows[name, arm]
                check(row["picture"] == pic and 0 <= i < len(row["statements"]) and row["statements"][i] == statement,
                      "打散后图文对应不符")
                votes[key] = entry
    summary = {}
    for arm in ARMS:
        stat = Counter(calls=0, issued=0, claims=0, yes=0, no=0, unclear=0, split=0,
                       any_yes=0, any_no=0, clean=0, seconds=0.0)
        for (name, mode), row in rows.items():
            if arm != mode:
                continue
            stat["calls"] += int(row["ran"] is not False)
            stat["seconds"] += row["seconds"]
            stat["issued"] += int(bool(row["statements"]))
            row["reviews"] = [votes.pop((name,arm,i)) for i in range(len(row["statements"]))]
            kinds = [KINDS.get(item["votes"],"split") for item in row["reviews"]]
            stat.update(kinds)
            stat["claims"] += len(kinds)
            stat["any_yes"] += "yes" in kinds
            stat["any_no"] += "no" in kinds
            stat["clean"] += "yes" in kinds and "no" not in kinds
        stat["seconds"] = round(stat["seconds"], 3)
        summary[arm] = dict(stat)
    check(not votes, "有未核对的票据")
    pairs = Counter()
    for case in bench.DATA["samples"]:
        votes_by_arm = [sum(x["votes"]=="YY" for x in rows[case["id"],a]["reviews"]) for a in ("frame","patch")]
        a,b = votes_by_arm
        pairs["more" if b>a else "equal" if a==b else "less"] += 1
    totals = dict(summary=summary, pairs=dict(pairs), unique=len(distinct), repeated=same,
                  agreement=sum(x["votes"][0] == x["votes"][1] for g in panel["batches"] for x in g["items"]))
    return rows, totals, panel, images


if __name__ == "__main__":
    with bench.isolated_database(True):
        print(json.dumps(audit()[1], ensure_ascii=False, indent=2))

"""打包祈年殿双向找位回放。只读两张白名单照片和已封存的表，不运行模型。"""
from base64 import b64encode
from hashlib import sha256
import json
from pathlib import Path
import re

if __package__:
    from . import audit_registration as registration
else:
    import audit_registration as registration


HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
DOCS = ROOT / "docs"
OUT = ROOT / "work/round3/补图找位实测.html"
PHOTOS = ROOT / "frontend/public/examples/qinian"
SIZES = {"wide": [3000, 2000], "near": [3888, 2592]}
LATTICE = [512, 341]
IMAGES = {
    "wide": "4e365b83d59941d9dd0f70d8c4bfad986c4ea68f3f162e03daa0399292cd4e38",
    "near": "cb0560d46e5200cf4547a55b7e807fc0a087561aca372d0edf71b821fc81f8fe",
}
REFERENCE = "e92937ab71072501deef8f1eed81bfcc367fffc6b9ca45cdf212f4690c96a7b0"
VISUAL = "2b29acae3fe227414e9f2302945775861aea76e389a79bd9a69b790cec4892ea"


def check(ok, message):
    if not ok:
        raise ValueError(message)


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def digest(path):
    return sha256(path.read_bytes()).hexdigest()


def embedded(photo, recorded):
    data = (PHOTOS / f"{photo}.jpg").read_bytes()
    check(sha256(data).hexdigest() == IMAGES[photo] == recorded, "示例照片摘要不符 " + photo)
    return b64encode(data).decode("ascii")


def check_match(trial):
    """The plotted coordinates are on the original frame, scores on the 512 × 341 lattice."""
    key, raw = trial["id"], trial["ungated"]
    expected = trial["expected"]
    for item in raw:
        x, y, r, b = item["box"]
        check(0 <= x < r <= 512 and 0 <= y < b <= 341, "候选坐标越界 " + key)
        a, c, u, v = expected
        intersection = max(0, min(u, r) - max(a, x)) * max(0, min(v, b) - max(c, y))
        union = (r - x) * (b - y) + (u - a) * (v - c) - intersection
        check(abs(intersection / union - item["overlap"]) < 1e-8, "交并比不符 " + key)


def visible(trial):
    options = trial["options"]
    return [] if trial["reason"] == "ambiguous" and len(options) < 2 else options


def figures(rows):
    def score(entry):
        return int(bool(entry) and (entry["overlap"] or 0) >= .5)

    def count(get):
        sets = [get(t) for t in rows]
        return (
            sum(bool(batch) for batch in sets),
            sum(score(next(iter(batch), None)) for batch in sets),
            sum(any(map(score, batch)) for batch in sets),
        )

    raw, raw1, raw3 = count(lambda t: t["ungated"])
    given, top1, top3 = count(lambda t: t["options"])
    displayed, displayed_top1, displayed_top3 = count(visible)
    return dict(n=len(rows), copy=sum((t["copy"] or 0) >= .5 for t in rows),
                coarse=sum(score(t["coarse"]) for t in rows), raw=raw, raw1=raw1, raw3=raw3,
                given=given, top1=top1, top3=top3,
                ambiguous=sum(t["reason"] == "ambiguous" for t in rows),
                displayed=displayed, displayed_top1=displayed_top1, displayed_top3=displayed_top3)


def summary(report):
    result = {}
    for name, recorded in report["results"].items():
        if name in ("repeated", "distinct"):
            rows = [r for r in report["trials"] if r["expected"] and r["repeat"] == (name == "repeated")]
        else:
            rows = [r for r in report["trials"] if r["id"].startswith(name + "-")]
        stats = figures(rows)
        check(all(stats[k] == v for k, v in recorded.items()), "统计不符 " + name)
        result[name] = stats
    return result


def select_case(row):
    first, second = row["ungated"], row["options"]
    check(first == sorted(first, key=lambda r: -r["rank"]), "原始排序不符 " + row["id"])
    check(second == [r for r in first if r["rank"] >= .8], "阈值不符 " + row["id"])
    if second and len(first) >= 2:
        close = first[0]["rank"] - first[1]["rank"] < .13
        check(close == (row["reason"] == "ambiguous"), "竞争差不符 " + row["id"])
    # No paths, raw model outputs or media from the transfer dataset enter this page.
    return dict(id=row["id"], reason=row["reason"], given=len(second), shown=len(visible(row)),
                copy=row["copy"], coarse=row["coarse"] and row["coarse"]["overlap"])


def replay_row(row, pairs, guide):
    item = select_case(row)
    check_match(row)
    start, index = row["id"].split("-")
    target = row["target"]
    pair = pairs[int(index) - 1]
    check(start != target and target in SIZES, "方向不符 " + row["id"])
    for key, frame in [("expected", target), ("naive", start)]:
        mapped = [round(n * LATTICE[i % 2] / SIZES[frame][i % 2], 5)
                  for i, n in enumerate(pair[frame])]
        check(mapped == row[key], "原片选区不符 " + row["id"])
    item.update(raw=row["ungated"])
    if guide:
        check(bool(item["shown"]) == guide["oldShown"], "单框界面规则不符 " + row["id"])
        if guide["support"]:
            order = [c["box"] for c in item["raw"]].index(guide["chosen"])
            check(abs(item["raw"][order]["overlap"] - guide["guided"]) < 1e-6, "组合结果不符")
            item["guide"] = dict(order=order, support=guide["support"])
    return item


def calibration(rows, pairs):
    """Replay historical results even when today's product sources have changed."""
    report = read(DOCS / "registration-eval.json")
    raw = registration.raw_answers(report)
    check(registration.digest(registration.canonical(raw).encode()) == registration.SEAL,
          "整图校准原始回执已变化")
    check(report["format"] == "registration-eval-v1" and report["threshold"] == .5 and
          report["files"]["scripts/locator_pairs.json"] == REFERENCE, "整图校准评测约定不符")
    # Re-score from the original boxes. No rerun, source fingerprint check or
    # external photographs are needed to display this archived observation.
    for group in raw["pairs"]:
        for trial in group["rows"]:
            for method in registration.MODES:
                trial[method] = registration.judge(method, trial[method], trial["expected"],
                                                   group["target"]["size"])
    check(raw["pairs"] == report["pairs"], "整图校准分数或判定不符")
    prior, stress = raw["pairs"][16:], raw["pairs"][:16]
    check(report["stats"] == dict(prior=registration.statistics(prior),
                                  stress=registration.statistics(stress)), "整图校准统计不符")
    stored = {}
    for start, target in (("wide", "near"), ("near", "wide")):
        group = next(g for g in prior if g["id"] == f"qinian-{start}-{target}")
        check(group["kind"] == "matched" and len(group["rows"]) == len(pairs), "缺少实拍对应题")
        for side, frame in (("source", start), ("target", target)):
            check(group[side] == dict(size=SIZES[frame], sha256=IMAGES[frame]), "校准原片不符")
        for i, (trial, pair) in enumerate(zip(group["rows"], pairs), 1):
            key = f"{start}-{i:02}"
            check(trial["id"] == key and trial["source"] == pair[start] and
                  trial["expected"] == pair[target], "校准部位或方向不符 " + key)
            stored[key] = {method: trial[method] for method in registration.MODES}
    for row in rows:
        row["calibration"] = stored[row["id"]]
    # Keep counts only for the other building, negative cases and stress set.
    old = report["stats"]["prior"]
    return dict(qinian=old["bySource"]["qinian"], castle=old["bySource"]["castle"],
                prior=old["all"], stress=report["stats"]["stress"]["all"])


def visual_counts(first, second, rows):
    # Export only aggregate counts and the two mapped choices per public example.
    # Raw answers, other photos, their coordinates and runtime details stay out.
    path = DOCS / "visual-selection.json"
    if not path.exists():
        return None
    data = read(path)
    check(sha256(registration.canonical(data).encode()).hexdigest() == VISUAL and
          data["mode"] == "offline_choice_v1" and data["config"]["model"] == "Qwen3-VL-2B-Instruct",
          "换序实验原始封存表不符")
    check(data["config"]["first"] == digest(first) and data["config"]["second"] == digest(second),
          "视觉选择使用的候选表不一致")
    check(data["calls"] == len(data["records"]) == 2 * sum(
        group["all"]["tested"] for group in data["counts"].values()), "换序次数不符")
    recorded = {r["id"]: r for r in data["rows"]}
    for row in rows:
        key = row["id"]
        answers = [r for r in data["records"] if r["id"] == key]
        check(len(answers) == (2 if len(row["raw"]) == 3 else 0), "缺少换序记录 " + key)
        if not answers:
            continue
        # A/B/C is the input position, never the original candidate number.
        def pick(reply):
            letter = reply["selection"]
            check(letter in ("A", "B", "C", "X"), "无效换序回答 " + key)
            return None if letter == "X" else reply["order"]["ABC".index(letter)]

        a, b = map(pick, answers)
        item = recorded[key]
        check(item["first"] == a and item["twice"] == (a if a == b else None) and
              item["matches"] == [i for i, c in enumerate(row["raw"]) if c["overlap"] >= .5],
              "换序选择与候选表不符 " + key)
        row["picks"] = [a, b]
    out = {}
    for name in ("qinian", "castle", "absent", "old", "courtyard"):
        group = data["counts"][name]["all"]
        out[name] = {key: int(group[key]) for key in ("total", "tested")}
        for key in ("raw", "gated", "first", "twice"):
            out[name][key] = {k: int(group[key][k]) for k in ("hit", "selected")}
    return out


def build():
    first, second = DOCS / "locator-eval.json", DOCS / "locator-transfer.json"
    labels = HERE / "locator_pairs.json"
    primary, transfer = read(first), read(second)
    check(digest(labels) == REFERENCE == primary["reference"], "独立参考框摘要不符")
    check(primary["code"] == transfer["code"] and primary["side"] == 512, "基础模型或采样边长不符")
    check((len(primary["trials"]), len(transfer["trials"])) == (63, 128), "记录不完整")
    pairs = read(labels)["pairs"]
    stats, extra = summary(primary), summary(transfer)
    qinian = [r for r in primary["trials"] if r["id"].startswith(("near-", "wide-"))]
    castle = [r for r in transfer["trials"] if r["id"].startswith("castle-")]
    stats["all"] = figures(qinian)
    check((len(pairs), len(qinian), len(castle)) == (14, 28, 32), "双向记录数不符")
    check({r["id"] for r in qinian} == {f"{k}-{n:02}" for k in SIZES for n in range(1, 15)},
          "缺少双向记录")
    path = DOCS / "group-geometry.json"
    geometry = read(path) if path.exists() else None
    guided = {r["id"]: r for r in geometry["records"]
              if r["dataset"] == "qinian" and r["target"] == "cross"} if geometry else {}
    rows = [replay_row(r, pairs, guided.get(r["id"])) for r in qinian]
    if geometry:
        check(len(guided) == 28 and sum("guide" in r for r in rows) == geometry["stats"]["qinian"]["suggestions"],
              "组合记录不完整")
    other_rows = [dict(**select_case(r), repeat=r["repeat"],
                       overlaps=[c["overlap"] for c in r["ungated"]]) for r in castle]
    data = dict(sizes=SIZES, lattice=LATTICE, pairs=pairs, rows=rows, stats=stats, extra=extra,
                transfer=other_rows, geometry=geometry and geometry["stats"],
                registration=calibration(rows, pairs), visual=visual_counts(first, second, rows))
    html = (HERE / "location-review.html").read_text(encoding="utf-8")
    for name in SIZES:
        encoded = embedded(name, primary["source_sha256"][f"qinian/{name}.jpg"])
        html = html.replace(f"__{name.upper()}_JPEG__", encoded)
    payload = json.dumps(data, ensure_ascii=False, separators=(",", ":")).replace("<", r"\u003c")
    html = html.replace("__TRIALS__", payload)
    for tag in ("style", "script"):
        blocks = re.findall(f"<{tag}>(.*?)</{tag}>", html, flags=re.S)
        check(len(blocks) == 1, "缺少或多出内联代码块 " + tag)
        encoded = b64encode(sha256(blocks[0].encode("utf-8")).digest()).decode("ascii")
        html = html.replace(f"__{tag.upper()}_HASH__", encoded)
    check(not re.search(r"__[A-Z_]+__", html), "页面占位符未替换")
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(html, encoding="utf-8", newline="\n")
    print(f"{OUT.name}  {OUT.stat().st_size} bytes  祈年殿 {len(rows)} 次  追加 {len(other_rows)} 次"
          f"  校准 {len(rows) * len(registration.MODES)} 项"
          f"  组合 {'有' if geometry else '无'}  视觉汇总 {'有' if data['visual'] else '无'}")


if __name__ == "__main__":
    build()

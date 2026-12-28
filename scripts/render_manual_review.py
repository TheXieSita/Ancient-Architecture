"""从 V10 公开归档生成可直接双击的单文件引文核对页，不启动服务或模型。"""
import argparse
from base64 import b64encode
from hashlib import sha256
import json
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "work/round3/灵灵引文核对.html"
ARCHIVE = "docs/handbook-supported.json"
SAMPLES = "scripts/lingling_blind_v10.json"
HANDBOOK = "backend/data/lingling.v1.json"
REPORT_HASH = "9453cc13e8e708d81aef915ddaeb1630af3e0e778736bf03f71d0fde4635743d"
SAMPLE_HASH = "5e7c1856589c09abb10383a4bd7e586012618bc8ef3fc932ba749b4f1f2a48ed"
METHODS = ("v1", "veto_only", "api")


def verified_json(name, expected_hash, *, raw=False):
    # The V10 digest covers the exact source bytes. Project sources use LF.
    data = (ROOT / name).read_bytes()
    if not raw:
        data = data.replace(b"\r\n", b"\n")
    if sha256(data).hexdigest() != expected_hash:
        raise ValueError(f"{name} 与 V10 首测的文件摘要不符。")
    return json.loads(data)


def matches(row, method):
    return row[method] in row["ids"] if row["ids"] else row[method] is None


def score(rows, method):
    pos = [r for r in rows if r["ids"]]
    neg = [r for r in rows if not r["ids"]]
    top = sum(matches(r, method) for r in pos)
    missing = sum(r[method] is None for r in pos)
    refused = sum(matches(r, method) for r in neg)
    return dict(positive=len(pos), top1=top, missing=missing, wrong_card=len(pos) - top - missing,
                negative=len(neg), refused=refused, false_answer=len(neg) - refused,
                verified_citations=sum(r[method] is not None for r in rows))


def verify_rows(fresh, questions):
    rows = fresh["rows"]
    normalized = json.dumps(questions, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode()
    if (fresh["file_sha256"] != SAMPLE_HASH or fresh["questions_sha256"] != sha256(normalized).hexdigest()
            or len(rows) != 120 or fresh["size"] != len(rows)
            or [{k: v for k, v in row.items() if k not in METHODS} for row in rows] != questions):
        raise ValueError("原题、上一问、标签、判据或题序与首测不符。")
    turns = [row for row in rows if row["previous"]]
    for key, sample in (("scores", rows), ("with_history", turns)):
        if fresh[key] != {method: score(sample, method) for method in METHODS}:
            raise ValueError(f"{key} 三种方法的逐题复算与归档不符。")
    failures = [i for i, row in enumerate(rows, 1) if not matches(row, "api")]
    drops = [i for i in failures if matches(rows[i - 1], "v1")]
    gains = sum(matches(r, "api") and not matches(r, "v1") for r in rows)
    if (len(turns) != 33 or failures != fresh["failures"] or len(drops) != fresh["regressions"]
            or drops != [36, 68] or gains != fresh["gains"]):
        raise ValueError("追问、错题、改进或回退题与首测不符。")


def load_material():
    report = verified_json(ARCHIVE, REPORT_HASH)
    questions = verified_json(SAMPLES, SAMPLE_HASH, raw=True)
    if SAMPLE_HASH not in (ROOT / "docs/handbook-supported.md").read_text("utf-8"):
        raise ValueError("首测说明中未找到原题文件摘要。")
    fresh = report["items"]["fresh"]
    verify_rows(fresh, questions)
    rows = fresh["rows"]
    used = {key for row in rows for key in [*row["ids"], *(row[m] for m in METHODS)] if key}
    handbook = {card["id"]: card for card in verified_json(HANDBOOK, report["source"][HANDBOOK])}
    cards = {}
    for key in sorted(used):
        cite = report["citations"][key]
        # The archive keeps a 220-character excerpt. The public handbook has the
        # full workshop.stack answer. Never silently present a truncated passage.
        text = handbook[key]["text"] if key in handbook else cite["evidence"]
        if (cite["id"] != key or cite["evidence"] != text[:220]
                or sha256(text.encode()).hexdigest() != cite["answer_sha256"]
                or key in handbook and any(cite[k] != handbook[key][k] for k in ("title", "source"))):
            raise ValueError(f"无法逐字核对 {key} 的出处、引文和完整正文。")
        cards[key] = dict(title=cite["title"], source=cite["source"], text=text)
    return dict(rows=rows, cards=cards, sampleHash=SAMPLE_HASH, reportHash=REPORT_HASH)


def render():
    data = json.dumps(load_material(), ensure_ascii=False, separators=(",", ":")).replace("<", r"\u003c")
    template = Path(__file__).with_name("manual-review.html").read_text("utf-8")
    for ext in ("css", "js"):
        content = Path(__file__).with_name("manual-review." + ext).read_text("utf-8")
        digest = b64encode(sha256(content.encode()).digest()).decode("ascii")
        template = template.replace(f"@@{ext}-hash@@", digest).replace(f"@@{ext}@@", content)
    return template.replace("@@data@@", data)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=OUTPUT)
    parser.add_argument("--check", action="store_true", help="仅核对归档、题目和已生成页，不写文件")
    args = parser.parse_args()
    try:
        data = render().encode("utf-8")
        if args.check:
            if args.output.read_bytes() != data:
                raise ValueError("现有离线页与本次生成的内容不符。")
        else:
            args.output.parent.mkdir(parents=True, exist_ok=True)
            args.output.write_bytes(data)
        print(args.output, len(data), sha256(data).hexdigest())
    except (KeyError, OSError, ValueError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()

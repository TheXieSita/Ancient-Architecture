"""从已存的公开样本生成离线课堂核图单，或在教师端还原匿名记录。"""
import argparse
import base64
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from scripts import benchmark_vision as bench

FORMAT = "gujian-class-v1"
MAX_BYTES = 16384
OUTPUT = ROOT / "work/round3/我来核图.html"


def load_material():
    # Isolate settings before importing any backend code. audit() replays saved traces only.
    with bench.isolated_database(True):
        from scripts import vision_panel
        _, totals, panel, images = vision_panel.audit()
    return ordered_batches(panel, totals), images, vision_panel.ARMS


def ordered_batches(panel, totals):
    """One ordering for the anonymous sheet, classroom report and individual review."""
    # Stable order independent of group names and earlier reviewers' judgements.
    batches = sorted(panel["batches"], key=lambda g: sha256(("classroom:" + g["image"]).encode()).digest())
    if len(batches) != 9 or totals["unique"] != 54 or len({g["image"] for g in batches}) != 9:
        raise ValueError("题单已变化，请核对样本范围与图片许可")
    return batches


def questions(batches):
    # Explicit allowlist. Teacher-only source positions and notes never enter the HTML.
    return [dict(image=g["image"], texts=[item["text"] for item in g["items"]]) for g in batches]


def edition(groups):
    raw = json.dumps(groups, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return sha256(raw.encode()).hexdigest()


def render(batches, images):
    groups = questions(batches)
    version = edition(groups)
    for group in groups:
        png = images[group["image"]]
        if sha256(png).hexdigest() != group["image"] or not png.startswith(b"\x89PNG\r\n\x1a\n"):
            raise ValueError("裁剪图与题单不符")
        group["src"] = "data:image/png;base64," + base64.b64encode(png).decode("ascii")
    data = dict(format=FORMAT, edition=version, limit=MAX_BYTES, groups=groups)
    payload = json.dumps(data, ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c")
    return Path(__file__).with_name("visual-check.html").read_text("utf8").replace("@@DATA@@", payload)


def strict_object(pairs):
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError("记录字段重复")
    return obj


def parse_record(raw, version, count):
    if len(raw) > MAX_BYTES:
        raise ValueError("文件过大")
    try:
        record = json.loads(raw.decode("utf-8-sig"), object_pairs_hook=strict_object)
    except (UnicodeError, json.JSONDecodeError, RecursionError) as exc:
        raise ValueError("无法解析记录") from exc
    if not isinstance(record, dict) or set(record) != {"format", "edition", "answers"}:
        raise ValueError("记录字段不符")
    if record["format"] != FORMAT or record["edition"] != version:
        raise ValueError("记录与当前题单版本不符")
    answers = record["answers"]
    if not isinstance(answers, list) or len(answers) != count or any(
        answer not in (None, "Y", "N", "U") for answer in answers
    ):
        raise ValueError("题数或选项不符")
    return answers


def summarize(batches, arms, files):
    version = edition(questions(batches))
    items = [item for g in batches for item in g["items"]]
    all_answers = Counter()
    by_arm = {key: Counter() for key in arms}
    seen = set()
    records = []
    for i, file in enumerate(files, 1):
        try:
            with file.open("rb") as stream:
                answers = parse_record(stream.read(MAX_BYTES + 1), version, len(items))
        except (ValueError, OSError) as exc:
            raise ValueError(f"第 {i} 份记录无效，已停止汇总。{exc}") from exc
        seen.add(tuple(answers))
        records.append(dict(序号=i, 已答=len(items) - answers.count(None), 未答=answers.count(None)))
        for answer, item in zip(answers, items, strict=True):
            label = answer or "未答"
            all_answers[label] += 1
            for _, arm, _ in item["refs"]:
                by_arm[arm][label] += 1

    def counts(tally):
        return dict(应答=sum(tally.values()), **{key: tally[key] for key in ("Y", "N", "U", "未答")})

    return dict(题单=version, 文件数=len(records), 与此前答卷完全相同的份数=len(records) - len(seen),
                逐份进度=records, 去重题目合计=counts(all_answers),
                还原到原组={arms[key]: counts(tally) for key, tally in by_arm.items()},
                说明="Y 可见，N 不符，U 存疑。未答单列。每份 9 张图、54 题，同图同句只答一次，按原位置还原为 58 条。",
                样本边界="仅限 8 个公开教学场景，含加工图、同景不同尺寸和对照图。组间有重叠，不能推断新图准确率或建筑安全。"
                         "按文件计数，不能确认独立人数。请每人只取最终一份，重复文件也会计入。")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--output", type=Path, default=OUTPUT, help="生成单文件核图页")
    mode.add_argument("--summary", type=Path, nargs="+", help="核验并汇总一份或多份导出的 JSON")
    args = parser.parse_args(argv)
    try:
        batches, images, arms = load_material()
        if args.summary:
            report = summarize(batches, arms, args.summary)
            print(json.dumps(report, ensure_ascii=False, indent=2))
        else:
            html = render(batches, images)
            args.output.parent.mkdir(parents=True, exist_ok=True)
            args.output.write_text(html, encoding="utf8", newline="\n")
            print(args.output, args.output.stat().st_size)
    except (ValueError, OSError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()

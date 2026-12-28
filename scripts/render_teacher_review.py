"""把原有核图练习配成一个可独立打开的教师复核页，原题与学生记录不变。"""
import argparse
import base64
from hashlib import sha256
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from scripts import render_blind_review as student

OUTPUT = ROOT / "work/round3/课堂复核.html"


def render(batches, images):
    groups = student.questions(batches)
    version = student.edition(groups)
    for group in groups:
        png = images[group["image"]]
        if not png.startswith(b"\x89PNG\r\n\x1a\n") or sha256(png).hexdigest() != group["image"]:
            raise ValueError("裁剪图与题单不符")
        group["src"] = "data:image/png;base64," + base64.b64encode(png).decode("ascii")
    # Keep the same public, ordered payload as the anonymous student sheet.
    # In particular, do not embed answers, evaluation arms or reviewer metadata.
    data = dict(format=student.FORMAT, edition=version, limit=student.MAX_BYTES, groups=groups)
    payload = json.dumps(data, ensure_ascii=False, separators=(",", ":")).replace("<", r"\u003c")
    src = Path(__file__).parent
    template = (src / "teacher-review.html").read_text("utf8")
    for filename in ("teacher-review.css", "teacher-records.js", "teacher-review.js"):
        template = template.replace("@@" + filename + "@@", (src / filename).read_text("utf8"))
    return template.replace("@@DATA@@", payload)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=OUTPUT)
    args = parser.parse_args(argv)
    try:
        batches, images, _ = student.load_material()
        html = render(batches, images)
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(html, encoding="utf8", newline="\n")
        print(args.output, args.output.stat().st_size)
    except (OSError, ValueError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()

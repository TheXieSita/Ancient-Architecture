"""Run or verify a bounded eight-fixture diagnostic through the product CropReader, offline."""
import argparse
import asyncio
import base64
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import sys

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from scripts import benchmark_vision as bench


def inputs():
    from backend.crop_reader import clean_preview
    for entry in bench.DATA["samples"]:
        _, url, meta = bench.sample(entry)
        original = base64.b64decode(url.split(",",1)[1],validate=True)
        with Image.open(BytesIO(original)) as image:
            image.thumbnail((1280, 1280), Image.Resampling.LANCZOS)
            buf = BytesIO()
            image.save(buf,"PNG")
        png, size = clean_preview(buf.getvalue())
        yield entry["id"], meta["crop"], png, size


async def execute():
    from backend.crop_reader import CropReader
    from backend.crop_runtime import READER_OPTIONS
    from backend.model import ModelError
    from backend.crop_runtime import signature

    class PublicFixtureReader(CropReader):
        # Only public, hash-checked fixtures reach this subclass. User previews never take this path.
        async def _infer(self, png, prompt, packet, disconnected):
            self.trace = dict(input_sha256=sha256(png).hexdigest(), prompt=prompt, packet=packet)
            answer = await super()._infer(png, prompt, packet, disconnected)
            self.trace["answer"] = answer
            return answer

    reader = PublicFixtureReader()
    rows = []
    for name, source, png, size in inputs():
        reader.trace = None
        print("单独验证",name,flush=True)
        try:
            result = await reader.read(png, size, None)
        except (OSError, ValueError, RuntimeError, ModelError) as exc:
            result = dict(ran=None, error=type(exc).__name__, crop=sha256(png).hexdigest(),
                          width=size[0],height=size[1])
        rows.append(dict(id=name, source=source, result=result, trace=reader.trace))
    return dict(mode="reader_offline", boundary="material-v2", options=READER_OPTIONS, network_calls=0, results=rows, files=signature()[1],
                scope="本机工作台同一推理实现，Pillow 将预览长边限为 1280。浏览器重采样可能有差异。"
                      "单色预判先于调用，按例保留错误。复用前一对照组输入，不能与盲核合并计分。")


def verify(report, *, require_trace=False):
    from backend.crop_reader import reader_input, separate_reading, review_material
    from backend.crop_runtime import READER_OPTIONS
    if require_trace or "files" in report:
        manifest = json.loads((ROOT / "backend/data/vision_runtime.v1.json").read_text("utf8"))
        if report.get("files") != manifest:
            raise ValueError("本机推理组件记录不一致")
        require_trace = True
    from backend.pixel_review import uniform_signal
    if report["options"] != READER_OPTIONS or report["network_calls"] != 0 or report["mode"] != "reader_offline":
        raise ValueError("运行配置不符")
    seconds, skipped, failed = [], [], []
    for row,(name, source, png, size) in zip(report["results"], inputs(), strict=True):
        result = row["result"]
        if ((row["id"], row["source"]) != (name, source) or
                result["crop"] != sha256(png).hexdigest() or (result["width"],result["height"])!=size):
            raise ValueError("预览来源不符")
        if result["ran"] is None:
            failed.append(name)
        elif not result["ran"]:
            if not uniform_signal(png) and min(size)>=32:
                raise ValueError("未重现跳过条件")
            if row.get("trace") is not None:
                raise ValueError("已跳过的记录不应包含调用")
            skipped.append(name)
        else:
            if require_trace:
                trace = row.get("trace") or {}
                prompt, packet = reader_input(result["crop"])
                if (trace.get("input_sha256") != result["crop"] or trace.get("prompt") != prompt or
                        trace.get("packet") != packet or not isinstance(trace.get("answer"), str)):
                    raise ValueError("盲读请求不一致")
                fields = separate_reading(trace["answer"], packet["evidence_ref"])
                if report.get("boundary") == "material-v2":
                    fields = review_material(fields)
                if any(result[key] != value for key, value in fields.items()):
                    raise ValueError("局部盲读原答与界面结果不符")
            if (uniform_signal(png) or min(size)<32 or result["seconds"] <= 0 or
                    not result["statements"] and not result["guesses"]):
                raise ValueError("局部盲读结果与选区不一致")
            seconds.append(result["seconds"])
    return dict(succeeded=len(seconds), skipped=skipped, failed=failed, seconds=round(sum(seconds),2))


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--new",type=Path,help="用已安装的本机模型重跑并写入新文件，不得覆盖原记录")
    args = cli.parse_args()
    with bench.isolated_database(True):
        if args.new:
            if args.new.exists():
                cli.error("请指定新文件")
            run = asyncio.run(execute())
            with args.new.open("x",encoding="utf8",newline="\n") as output:
                output.write(json.dumps(run,ensure_ascii=False,indent=2)+"\n")
        else:
            run = json.loads((ROOT/"docs/crop-reader-eval.json").read_text("utf8"))
        print(verify(run))
        if not args.new:
            traced = json.loads((ROOT/"docs/reader-trace.json").read_text("utf8"))
            print("保留原答的跨次重跑", verify(traced, require_trace=True))
            final = json.loads((ROOT/"docs/reader-final.json").read_text("utf8"))
            print("新增材质分流后", verify(final, require_trace=True))

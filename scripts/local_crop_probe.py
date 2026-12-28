"""A follow-up diagnostic with only the crop. Never sends an image to a service."""
import argparse
import asyncio
import json
from pathlib import Path
import sys
import time

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from scripts.local_vision_pairs import LocalProcess, bench, digest, OPTIONS, MODEL, VISION, COMMAND


async def probe():
    from backend.vision_review import schema_for
    from backend.model import parse_vision_json, ModelError
    engine = LocalProcess()
    from backend.crop_runtime import CROP_PROMPT as prompt
    rows = []
    for s in bench.DATA["samples"]:
        _, crop, ctx = bench.sample(s)
        ref = ctx["evidence_ref"]
        schema = schema_for("看图员", ref, None)
        packet = dict(ctx, output_schema=schema)
        row = dict(id=s["id"], arm="crop", input=ctx, calls=[], assertions=[], status="调用失败")
        start = time.perf_counter()
        attempt = dict(role="局部诊断", structured=False, anchored=False)
        try:
            answer = await engine.describe_image(crop, prompt, crop_url=None,
                label=json.dumps(packet, ensure_ascii=False), output_schema=schema)
            attempt["answer"] = answer
            row["status"] = "格式不符"
            raw = parse_vision_json(answer)
            attempt["structured"] = bench.structure(raw, False)
            attempt["anchored"] = isinstance(raw, dict) and raw.get("evidence_ref") == ref
            if attempt["structured"] and attempt["anchored"]:
                row.update(assertions=raw["facts"], status="完成")
        except (TimeoutError, ModelError, TypeError, ValueError) as exc:
            attempt["error_type"] = type(exc).__name__
        attempt.update(seconds=round(time.perf_counter()-start, 3), local=engine.traces[-1])
        row["calls"].append(attempt)
        rows.append(row)
    return dict(mode="local_offline", note="看到首轮结果后追加的裁剪诊断，提示词和输入同时改变，未改变工作台默认流程。",
                calls=engine.calls, model=engine.name, files={f.name: digest(f) for f in [COMMAND, MODEL, VISION]},
                options=OPTIONS, network_calls=0, results=rows)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    output = parser.parse_args().output
    if output.exists():
        parser.error("请使用新文件")
    with bench.isolated_database(True):
        result = asyncio.run(probe())
    with output.open("x", encoding="utf8", newline="\n") as out:
        out.write(json.dumps(result, ensure_ascii=False, indent=2) + "\n")

"""Paired local inference on public fixtures only. No endpoint, client key or user archive."""
import argparse
import asyncio
import base64
from hashlib import sha256
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from scripts import benchmark_vision as bench

from backend.crop_runtime import COMMAND, MODEL, VISION, OPTIONS, digest, run_offline, verify_installation


class LocalProcess:
    name = "Qwen3-VL-2B-Instruct (local GGUF)"
    last_usage = {}

    def __init__(self):
        verify_installation()
        self.calls = 0
        self.traces = []

    async def describe_image(self, whole, prompt, *, crop_url, label, output_schema):
        images = []
        for url in filter(None, [whole, crop_url]):
            header, payload = url.split(",", 1)
            mime = {"data:image/jpeg;base64": "image/jpeg", "data:image/png;base64": "image/png"}[header]
            images.append((mime, base64.b64decode(payload, validate=True)))
        self.calls += 1
        trace = dict(images=[sha256(binary).hexdigest() for mime, binary in images],
                     system=prompt, request=json.loads(label))
        self.traces.append(trace)
        print(f"{self.calls:02}  {trace['request']['evidence_ref']}  {len(images)} image(s)", flush=True)
        answer = await run_offline(images, prompt, label, output_schema)
        trace["exit_code"] = 0
        return answer


def run():
    engine = LocalProcess()
    files = {p.name: digest(p) for p in (COMMAND, MODEL, VISION)}
    with bench.isolated_database(True):
        inputs = {s["id"]: bench.sample(s) for s in bench.DATA["samples"]}
        report = asyncio.run(bench._compare_samples(engine, 3 * len(inputs), inputs))
    attempts = [c for r in report["results"] for c in r["calls"]]
    if engine.calls != report["calls"] or len(attempts) != len(engine.traces):
        raise ValueError("推理记录不完整")
    for call, trace in zip(attempts, engine.traces):
        call["local"] = trace
    report.update(mode="local_offline", files=files, options=OPTIONS, network_calls=0,
                  scope="本机进程每次重新加载，含冷启动。格式与引用受 JSON 约束，不能用作视觉正确率。")
    return report


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--output", type=Path, required=True)
    target = cli.parse_args().output
    if target.exists():
        cli.error("请用新文件保存，以免覆盖已记录结果")
    data = run()
    with target.open("x", encoding="utf8", newline="\n") as out:
        out.write(json.dumps(data, ensure_ascii=False, indent=2) + "\n")
    print(data["calls"], data["summary"])


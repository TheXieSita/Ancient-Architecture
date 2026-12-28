"""Standalone, deterministic material planner / inspector. Its only project API is MCP."""
import asyncio
import base64
import io
import json
from math import isclose
import os
from statistics import median
import sys

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client
from PIL import Image


def palette(jpeg):
    """Prefer warm midtones for wood and low-chroma darks for tile. No material inference."""
    with Image.open(io.BytesIO(base64.b64decode(jpeg, validate=True))) as img:
        img.thumbnail((180, 180))
        pixels = list(img.convert("RGB").get_flattened_data())
    shades = [p for p in pixels if 24 < sum(p) / 3 < 214]
    neutral = [p for p in shades if max(p) - min(p) < 35]
    warm = [p for p in shades if p[0] > p[1] + 8 and p[1] >= p[2] and sum(p) < 490]
    def color(rows, fallback):
        if len(rows) < 10:
            return fallback
        return [int(median(channel)) for channel in zip(*rows)]
    return [color(warm, [142, 83, 50]), color([p for p in neutral if sum(p) < 270], [58, 66, 72]),
            color([p for p in neutral if sum(p) >= 330], [164, 161, 145])]


async def run(role):
    args = ["--mcp"] if getattr(sys, "frozen", False) else ["-B", "-m", "backend.collab.mcp_server"]
    options = StdioServerParameters(
        command=sys.executable, args=args,
        env={k: os.environ[k] for k in ("GUJIAN_AGENT_TOKEN", "GUJIAN_AGENT_PORT", "GUJIAN_AGENT_WORKER")})
    async with stdio_client(options) as streams, ClientSession(*streams) as client:
        await client.initialize()
        names = {t.name for t in (await client.list_tools()).tools}
        async def call(tool, **params):
            if tool not in names:
                raise RuntimeError("tool unavailable")
            result = await client.call_tool(tool, params)
            if result.isError or not result.structuredContent:
                raise RuntimeError(tool)
            return result.structuredContent
        context = await call("job_context")
        draft = context["draft"]
        if role == "build":
            colors = None
            if draft["component"] != "import":
                photo = await call("read_photo", region=draft["region"])
                colors = palette(photo["data"])
                if context.get("plan"):
                    # Retain a visible contribution from the local reference.
                    colors = [[round((a + b * 2) / 3) for a, b in zip(sample, style)]
                              for sample, style in zip(colors, context["plan"]["palette"])]
            quality = (await call("job_build", palette=colors))["quality"]
            if not quality["passed"] or quality["triangles"] <= 0:
                raise RuntimeError("quality")
        elif role == "inspect":
            result = await call("job_inspect")
            quality = context["quality"]
            if (not result["passed"] or result["triangles"] != quality["triangles"]
                    or abs(result["width"] - draft["width_m"]) > max(.0001, draft["width_m"] * .001)):
                raise RuntimeError("verification")
            form = (context.get("plan") or {}).get("form")
            if form:
                expected = {k: v for k, v in form.items() if k.endswith("_ratio")}
                if (quality["params"]["form"] != expected or form["component"] != draft["component"]
                        or any(not isclose(reading[k], v, rel_tol=1e-4)
                               for reading in (quality["measured_form"], result["measured_form"])
                               for k, v in expected.items())):
                    raise RuntimeError("form verification")
        else:
            raise RuntimeError("unknown role")
        return {"task_id": context["task_id"], "role": role, "accepted": True}


if __name__ == "__main__":
    print(json.dumps(asyncio.run(run(sys.argv[1]))))

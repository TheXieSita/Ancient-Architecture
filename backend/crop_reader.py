"""Temporary single-crop reading. Only an explicitly enabled loopback launch supplies the reader."""
import asyncio
from hashlib import sha256
from io import BytesIO
import json
import time

from fastapi import HTTPException, Request
from PIL import Image, ImageOps
from starlette.concurrency import run_in_threadpool

from . import crop_runtime
from .evidence_check import MATERIAL_CLAIM, READING, compact
from .http_boundary import local_request
from .model import ModelError, parse_vision_json
from .observation import read_photo
from .pixel_review import uniform_signal


def available(request):
    return bool(local_request(request) and not getattr(request.state, "public_settings", False)
                and getattr(request.state, "crop_reader", None) is not None)


def clean_preview(data):
    """Normalize orientation, strip metadata and never feed a supplied container to the native decoder."""
    with Image.open(BytesIO(data), formats=["PNG"]) as im:
        if max(im.size) > 1280:
            raise HTTPException(413, "选区预览的长边不能超过 1280 像素。")
        view = ImageOps.exif_transpose(im).convert("RGBA")
        if view.getextrema()[3][0] != 255:
            raise HTTPException(422, "请使用不含透明像素的原片重新选区。")
        image = view.convert("RGB")
        image.info.clear()
        buf = BytesIO()
        image.save(buf, "PNG")
        return buf.getvalue(), image.size


def reader_input(digest):
    from .vision_review import schema_for
    ref = "crop/" + digest[:12]
    schema = schema_for("看图员", ref, None)
    for name, limit in (("facts", 2), ("hypotheses", 1), ("limitations", 1)):
        schema["properties"][name]["maxItems"] = limit
    prompt = (crop_runtime.CROP_PROMPT.replace("1至3句", "1至2句短句")
              .replace("最多2句", "最多1句").replace("最多3句", "最多1句"))
    # No original, user label, previous opinion, chat or other region.
    packet = dict(crop=digest, evidence_ref=ref, output_schema=schema)
    return prompt, packet


def separate_reading(answer, ref):
    """Same validation in the workbench and in read-only replay of the public fixtures."""
    from .vision_review import RISK, validate
    raw = parse_vision_json(answer)
    if not isinstance(raw, dict) or set(raw) != {"evidence_ref", "facts", "limitations", "hypotheses"}:
        raise ValueError("字段不全")
    # The public pre/post material trial records these two stages separately.
    # CropReader.read always applies review_material before returning a result.
    checked = validate(raw, "看图员", ref, None, defer_material=True)
    if any(RISK.search(t) for t in checked["limitations"]):
        raise ValueError("超出照片判断边界")
    observed, guesses = [], []
    for claim in checked["claims"]:
        text = claim["text"]
        output = guesses if claim["kind"] != "事实" or READING.search(text) else observed
        if text not in output:
            output.append(text)
    return dict(statements=observed, guesses=guesses, limits=list(dict.fromkeys(checked["limitations"])))


def review_material(output):
    moved = [s for s in output["statements"] if MATERIAL_CLAIM.search(compact(s))]
    if not moved:
        return output
    return dict(statements=[s for s in output["statements"] if s not in moved],
                guesses=list(dict.fromkeys([*moved, *output["guesses"]])),
                limits=[*output["limits"], "含材质断言的整句已移至推测，外观不能证实材质。请另核物体与位置。"])


class CropReader:
    def __init__(self):
        self.installation = crop_runtime.verify_installation()
        self.lock = asyncio.Lock()

    async def read(self, png, size, disconnected):
        digest = sha256(png).hexdigest()
        receipt = dict(crop=digest, width=size[0], height=size[1])
        if min(size) < 32:
            return dict(**receipt, ran=False, note="选区过小，请扩大到边缘和附近纹理。")
        if await run_in_threadpool(uniform_signal, png):
            return dict(**receipt, ran=False, note="画面几乎只有一种颜色，请核对遮挡或重新框选。")
        if self.lock.locked():
            raise HTTPException(429, "本机正在读另一张选区，请稍后再试。")
        async with self.lock:
            if crop_runtime.signature()[0] != self.installation:
                raise HTTPException(503, "本机视觉组件已变化，请重启并重新校验。")
            prompt, packet = reader_input(digest)
            start = time.perf_counter()
            answer = await self._infer(png, prompt, packet, disconnected)
            output = review_material(separate_reading(answer, packet["evidence_ref"]))
            return dict(**receipt, ran=True, seconds=round(time.perf_counter() - start, 2),
                        model="Qwen3-VL-2B", **output)

    async def _infer(self, png, prompt, packet, disconnected):
        return await crop_runtime.run_offline(
            [("image/png", png)], prompt, json.dumps(packet, ensure_ascii=False),
            packet["output_schema"], disconnected=disconnected, timeout=65, interactive=True)


async def read_selection(request: Request):
    if not available(request):
        raise HTTPException(404, "本次工作台未启用本机局部盲读。")
    data, mime = await read_photo(request)
    if mime != "image/png":
        raise HTTPException(415, "局部盲读仅接受选区 PNG 预览。")
    if request.headers.get("x-preview-sha256") != sha256(data).hexdigest():
        raise HTTPException(409, "预览已更换，请重新检查选区。")
    try:
        png, size = await run_in_threadpool(clean_preview, data)
        return await request.state.crop_reader.read(png, size, request.is_disconnected)
    except TimeoutError:
        raise HTTPException(504, "本次盲读超过 65 秒，已停止。请手动核图。") from None
    except ConnectionAbortedError:
        raise HTTPException(409, "已取消本次盲读。") from None
    except (ValueError, ModelError, TypeError, RecursionError):
        raise HTTPException(422, "本机输出未通过格式、选区或内容核对，请人工核图。") from None
    except (OSError, RuntimeError):
        raise HTTPException(503, "本机视觉组件未完成本次盲读。原会勘不受影响。") from None

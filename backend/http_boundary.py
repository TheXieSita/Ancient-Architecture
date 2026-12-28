"""共享本机与公开入口的浏览器访问策略。"""
import base64
from functools import lru_cache
import hashlib
import os
from pathlib import Path
import re

from fastapi.responses import JSONResponse
import httpx


def same_origin(request):
    host = request.headers.get("host", "")
    return (len(request.headers.getlist("host")) == 1
            and len(request.headers.getlist("origin")) <= 1
            and request.headers.get("origin") in (None, request.scope["scheme"] + "://" + host)
            and request.headers.get("sec-fetch-site") in (None, "same-origin", "none"))


def local_request(request):
    # testclient is Starlette's in-process transport, never a network peer address.
    peer = request.client.host if request.client else ""
    host = request.headers.get("host", "").lower()
    if peer == "testclient" and host == "testserver":
        return same_origin(request)
    return (peer in {"127.0.0.1", "::1", "testclient"}
            and re.fullmatch(r"(?:127\.0\.0\.1|localhost|\[::1\])(?::[0-9]{1,5})?", host)
            and (not request.scope["path"].startswith("/api/") or same_origin(request)))


@lru_cache(maxsize=4)
def _startup_scripts(path, modified):
    html = path.read_text("utf-8")
    scripts = re.findall(r"<script\b[^>]*>(.*?)</script>", html, re.I | re.S)
    return " ".join("'sha256-" + base64.b64encode(hashlib.sha256(js.encode()).digest()).decode() + "'"
                    for js in scripts if js.strip())


def mobile_embed():
    return os.environ.get("GUJIAN_MOBILE_EMBED") == "1"


def protect(response, path, public=False):
    response.headers.update({"Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff"})
    framed = public and mobile_embed()
    if not framed:
        response.headers["X-Frame-Options"] = "DENY"
    if path.startswith("/api/"):
        response.headers.setdefault("Cache-Control", "private, no-store")
    frame = "https://gujian-native.invalid" if framed else "'none'"
    csp = f"frame-ancestors {frame}; object-src 'none'; base-uri 'none'; form-action 'self'"
    if response.headers.get("content-type", "").startswith("text/html") and path != "/api/docs":
        index = Path(__file__).resolve().parents[1] / "frontend/dist/index.html"
        hashes = _startup_scripts(index, index.stat().st_mtime_ns) if index.is_file() else ""
        csp += ("; default-src 'self'; script-src 'self' 'wasm-unsafe-eval' " + hashes +
                "; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:;"
                " worker-src 'self' blob:; connect-src 'self' blob: data:; media-src 'self' blob:")
    response.headers["Content-Security-Policy"] = csp
    return response


async def workbench_guard(request, call_next):
    public = getattr(request.state, "public_settings", False)
    path = request.scope["path"]
    if not public and not local_request(request):
        return protect(JSONResponse({"detail": "仅允许本机同源访问。"}, 403), path)
    return protect(await call_next(request), path, public)


async def limited_request(client, method, url, *, limit=1_000_000, **options):
    """先限制传输体积，再解析 JSON。重试仍由各调用方单独决定。"""
    headers = {**options.pop("headers", {}), "Accept-Encoding": "identity"}
    async with client.stream(method, url, headers=headers, **options) as reply:
        if reply.headers.get("content-encoding", "identity").lower() != "identity":
            raise httpx.DecodingError("服务未按约定返回未压缩数据")
        length = reply.headers.get("content-length", "")
        if length and (not re.fullmatch("[0-9]{1,12}", length) or int(length) > limit):
            raise httpx.DecodingError("响应超过大小上限")
        data = bytearray()
        async for block in reply.aiter_bytes(65536):
            if len(data) + len(block) > limit:
                raise httpx.DecodingError("响应超过大小上限")
            data.extend(block)
        return httpx.Response(reply.status_code, content=bytes(data), request=reply.request,
                              headers={"content-type": reply.headers.get("content-type", "application/json")})


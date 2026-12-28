"""独立受邀用户站入口。只接受 HTTPS 根路径部署，访问码不出现在 HTTP 地址中。"""
import asyncio
import base64
from collections import deque
from functools import lru_cache
import hashlib
import hmac
import os
from pathlib import Path
import re
import secrets
from time import monotonic, time
from types import MappingProxyType
from urllib.parse import urlsplit

from dotenv import dotenv_values
from starlette.datastructures import MutableHeaders
from starlette.requests import ClientDisconnect, Request
from starlette.responses import HTMLResponse, JSONResponse, Response

from . import public_downloads, public_server, settings
from .http_boundary import same_origin

COOKIE = "__Host-gujian-invited"
LIFETIME = 7 * 86400
_ENTRIES = deque()
_ACTIONS = deque()
_DOWNLOADS = public_downloads.PublicDownloads()
_MODEL_FIELDS = frozenset("""
    MODEL_API_KEY MODEL_BASE_URL MODEL_NAME MODEL_API_STYLE ANTHROPIC_WORKSPACE_ID
    VISION_API_KEY VISION_BASE_URL VISION_MODEL_NAME VISION_API_STYLE
    VISION_STRUCTURED_OUTPUT VISION_TIMEOUT_SECONDS EDIT_API_KEY EDIT_BASE_URL
    EDIT_MODEL_NAME MESHY_API_KEY TRIPO_API_KEY MODEL3D_PROVIDER
""".split())

_SCRIPT = """(async () => {
  const code = location.hash.slice(1);
  history.replaceState(null, "", "/invited");
  try {
    if (/^[a-f0-9]{64}$/.test(code)) {
      const reply = await fetch("/invited/enter", {
        method: "POST", headers: {"Content-Type": "text/plain"}, body: code,
        credentials: "same-origin", cache: "no-store", redirect: "error"
      });
      if (reply.status === 204) { location.replace("/"); return; }
    }
  } catch {}
  document.querySelector("p").textContent = "无法进入，请使用最新的完整受邀用户链接重试。";
})();"""
_HASH = base64.b64encode(hashlib.sha256(_SCRIPT.encode()).digest()).decode()
_PAGE = ('<!doctype html><html lang="zh-CN"><meta charset="utf-8">'
         '<meta name="viewport" content="width=device-width,initial-scale=1">'
         '<title>古建修缮局</title><p>正在进入受邀用户工作台…</p>'
         f'<script>{_SCRIPT}</script></html>')
_CSP = ("default-src 'none'; connect-src 'self'; frame-ancestors 'none'; "
        f"base-uri 'none'; form-action 'none'; script-src 'sha256-{_HASH}'")


def _limited(window, identity, per_minute, total):
    # 单进程，检查与登记之间没有 await。队列大小受全站限额约束。
    now = monotonic()
    while window and window[0][0] <= now - 60:
        window.popleft()
    if len(window) >= total or sum(peer == identity for _, peer in window) >= per_minute:
        return True
    window.append((now, identity))
    return False


def _https_url(value):
    parts = urlsplit(value)
    return (re.fullmatch(r"https://[a-zA-Z0-9.:\[\]-]+(?:/[a-zA-Z0-9._~/+-]*)?", value)
            and parts.hostname and (parts.port is None or parts.port > 0)
            and not parts.netloc.endswith(":"))


@lru_cache(maxsize=1)
def _read_models(path, modified):
    with path.open(encoding="utf-8-sig") as stream:
        raw = dotenv_values(stream=stream, interpolate=False)
    data = {name: value for name, value in raw.items() if name in _MODEL_FIELDS and value}
    for name, value in data.items():
        if (any(ord(char) < 32 for char in value) or "\x7f" in value
                or (name.endswith("_BASE_URL") and not _https_url(value))):
            raise ValueError
    return MappingProxyType(data)


def _models():
    path = Path(os.environ.get("GUJIAN_INVITED_CONFIG", ""))
    if not path.is_absolute():
        raise ValueError
    path = path.resolve(strict=True)
    if (not path.is_file() or path == settings.ENV_FILE.resolve()
            or path == Path(__file__).resolve().parents[1] / ".env"):
        raise ValueError
    return _read_models(path, path.stat().st_mtime_ns)


def _credential(key):
    payload = f"{secrets.token_hex(16)}.{int(time()) + LIFETIME}"
    return payload + "." + hmac.new(key, payload.encode(), "sha256").hexdigest()


def _valid(value, key):
    if not re.fullmatch(r"[a-f0-9]{32}\.[0-9]{10}\.[a-f0-9]{64}", value):
        return False
    payload, signature = value.rsplit(".", 1)
    return (int(payload.split(".")[1]) > time()
            and hmac.compare_digest(hmac.new(key, payload.encode(), "sha256").hexdigest(), signature))


async def _code(request):
    body = bytearray()
    async for block in request.stream():
        if len(body) + len(block) > 64:
            return b""
        body.extend(block)
    return bytes(body)


def _deny(status=403):
    return JSONResponse({"detail": {
        403: "请使用有效的受邀用户链接，或检查该操作是否允许。",
        413: "请求大小不符合要求。",
        429: "请求过于频繁，请稍后重试。",
        503: "受邀用户工作台暂不可用。",
    }[status]}, status)


async def _check(request, path):
    """返回终止响应，或仅供当前授权请求使用的只读模型配置。"""
    headers = request.headers
    host = os.environ.get("GUJIAN_INVITED_HOST", "")
    if (request.scope["scheme"] != "https" or request.scope.get("root_path")
            or not re.fullmatch(r"(?:[a-z0-9.-]+|\[[a-f0-9:]+\])(?::[0-9]{1,5})?", host)
            or headers.getlist("host") != [host] or len(headers.getlist("sec-fetch-site")) > 1
            or headers.get("sec-fetch-dest") in ("iframe", "frame", "embed", "object")):
        return _deny()
    origin = "https://" + host
    if path == "/invited" and request.method == "GET":
        # 允许从邮件等外站直接点击链接。页面本身没有权限，也不含访问码。
        if request.scope["query_string"] or headers.getlist("origin") not in ([], [origin]):
            return _deny()
        return HTMLResponse(_PAGE, headers={"Content-Security-Policy": _CSP})
    if not same_origin(request) or (request.method not in ("GET", "HEAD")
                                    and headers.getlist("origin") != [origin]):
        return _deny()
    access = os.environ.get("GUJIAN_INVITED_ACCESS", "")
    secret = os.environ.get("GUJIAN_VISITOR_SECRET", "")
    if not re.fullmatch("[0-9a-f]{64}", access) or len(secret.encode()) < 32 or secret == access:
        return _deny(503)
    # 将签名绑定到本站及本次邀请。更换访问码后旧 Cookie 即刻失效。
    key = hmac.digest(secret.encode(), f"invited-v1:{host}:{access}".encode(), "sha256")
    if path == "/invited/enter":
        if (request.method != "POST" or request.scope["query_string"]
                or headers.get("content-type", "").partition(";")[0].lower() != "text/plain"):
            return _deny()
        if headers.getlist("content-length") != ["64"] or "transfer-encoding" in headers:
            return _deny(413)
        if _limited(_ENTRIES, request.client.host if request.client else "", 40, 120):
            return _deny(429)
        try:
            body = await asyncio.wait_for(_code(request), timeout=5)
        except (asyncio.TimeoutError, ClientDisconnect):
            return _deny()
        if not hmac.compare_digest(body, access.encode()):
            return _deny()
        _models()
        response = Response(status_code=204)
        response.set_cookie(COOKIE, _credential(key), max_age=LIFETIME, path="/",
                            secure=True, httponly=True, samesite="lax")
        return response

    cookie = request.cookies.get(COOKIE, "")
    if not _valid(cookie, key):
        return _deny()
    if public_downloads.permitted(request):
        return _models()
    clean = path.rstrip("/")
    # 共享账号的任务列表和人工绑定也不能供访客访问。
    if (clean.startswith(("/invited", "/api/client-releases", "/api/client-download",
                          "/api/agent", "/api/admin", "/api/proxy"))
            or clean in public_server.BLOCKED
            or (clean.startswith("/api/provider-settings") and
                (clean != "/api/provider-settings" or request.method != "GET"))
            or clean.endswith(("/probe", "/consultations/local", "/candidates", "/reconcile"))):
        return _deny()
    if request.method == "POST" and clean.endswith((
            "/survey", "/consultations", "/observations", "/observe", "/submit",
            "/versions", "/reviews", "/confirm", "/chat")):
        if _limited(_ACTIONS, cookie[:32], 12, 48):
            return _deny(429)
    return _models()


async def app(scope, receive, send):
    if scope["type"] == "lifespan":
        return await public_server.app(scope, receive, send)
    if scope["type"] != "http":
        return await send({"type": "websocket.close", "code": 1008})

    async def protected(message):
        if message["type"] == "http.response.start":
            headers = MutableHeaders(scope=message)
            headers.update({"Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer",
                            "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY",
                            "Cross-Origin-Resource-Policy": "same-origin",
                            "Strict-Transport-Security": "max-age=31536000"})
            headers.setdefault("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
        await send(message)

    request = Request(scope, receive)
    try:
        result = await _check(request, scope["path"])
    except (OSError, ValueError):
        result = _deny(503)
    if isinstance(result, Response):
        return await result(scope, receive, protected)
    if public_downloads.permitted(request):
        return await _DOWNLOADS.serve(request, receive, protected)
    token = settings.invited_config.set(result)
    try:
        await public_server.app(scope, receive, protected)
    finally:
        settings.invited_config.reset(token)

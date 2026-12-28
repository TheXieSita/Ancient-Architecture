"""HTTPS-only public entry. Database and settings follow a server-issued visitor cookie."""
from collections import deque
import hashlib
import hmac
import os
from pathlib import Path
import re
import secrets
from time import monotonic, time

from fastapi import FastAPI
from fastapi.responses import JSONResponse
from .http_boundary import mobile_embed, protect, same_origin
from .server import app as workbench
from .settings import visitor_file

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
app.mount("/", workbench)
COOKIE = "__Host-gujian-visitor"
BLOCKED = {"/openapi.json", "/docs", "/redoc", "/api/docs", "/api/docs/oauth2-redirect",
           "/api/repair/edit-service/probe", "/api/provider-settings/probe", "/api/archives", "/api/detail-photos/crop-read"}
# A stable secret is required in production. No fallback to the workbench's own secrets.
LIFETIME = 30 * 86400
starts = deque()
active = 0


def visitor(raw, secret):
    ident, _, rest = raw.partition(".")
    expires, _, signature = rest.partition(".")
    def mac(value):
        return hmac.new(secret, value.encode("ascii"), hashlib.sha256).hexdigest()
    if (re.fullmatch("[0-9a-f]{48}", ident) and re.fullmatch("[0-9]{10}", expires)
            and int(expires) > time() and re.fullmatch("[0-9a-f]{64}", signature)
            and hmac.compare_digest(mac(ident + "." + expires), signature)):
        return ident, None
    ident = secrets.token_hex(24)
    signed = ident + "." + str(int(time()) + LIFETIME)
    return ident, signed + "." + mac(signed)


@app.middleware("http")
async def public_boundary(request, call_next):
    global active
    path = request.scope["path"].rstrip("/")
    def deny(status, detail):
        return protect(JSONResponse({"detail": detail}, status), path, public=True)
    if request.scope["scheme"] != "https":
        return deny(403, "公开工作台需要 HTTPS。")
    if path in BLOCKED or path.startswith(("/api/admin", "/api/agent", "/api/client-download/")):
        return deny(403, "公开环境不提供此功能。")
    if path.startswith("/api/") and not same_origin(request):
        return deny(403, "禁止跨站请求。")
    secret = os.environ.get("GUJIAN_VISITOR_SECRET", "").encode()
    if len(secret) < 32:
        return deny(503, "公开服务尚未完成访客隔离配置。")
    ident, cookie = visitor(request.cookies.get(COOKIE, ""), secret)
    folder = Path(os.environ.get("GUJIAN_VISITOR_SETTINGS_DIR", "/var/lib/gujian-visitor-settings"))
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    if active >= 32:
        return deny(429, "请求过多，请稍后重试。")
    if path.startswith("/api/"):
        now = monotonic()
        while starts and starts[0] < now - 60:
            starts.popleft()
        if len(starts) >= 600:
            return deny(429, "请稍后再试。")
        starts.append(now)
        if request.method not in ("GET", "HEAD"):
            length = request.headers.get("content-length", "")
            if not re.fullmatch(r"[0-9]{1,9}", length) or int(length) > 11*1024**2:
                return deny(413, "请求过大或缺少长度。")
        if not (folder / (ident + ".sqlite3")).exists() and not (folder / (ident + ".env")).exists():
            if len(list(folder.glob("*.sqlite3"))) + len(list(folder.glob("*.env"))) >= 1000:
                return deny(503, "访客存储已达上限。")
    active += 1
    token = visitor_file.set(folder / (ident + ".env"))
    request.state.public_settings = True
    try:
        response = await call_next(request)
    finally:
        visitor_file.reset(token)
        active -= 1
    if cookie:
        embedded = mobile_embed() and request.headers.get("sec-fetch-dest") == "iframe"
        response.set_cookie(COOKIE, cookie, max_age=LIFETIME, httponly=True,
                            samesite="none" if embedded else "strict", secure=True)
        if embedded:
            # Only a fresh mobile frame gets a partitioned cross-site cookie.
            response.headers["set-cookie"] += "; Partitioned"
    response.headers["Strict-Transport-Security"] = "max-age=31536000"
    return response

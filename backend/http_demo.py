"""独立的匿名 HTTP 演示站。仅供公开材料使用，单进程运行。"""

from collections import deque
from functools import lru_cache
import os
from pathlib import Path
import re
from time import monotonic
from types import MappingProxyType
from urllib.parse import urlsplit

from starlette.datastructures import MutableHeaders
from starlette.requests import Request
from starlette.responses import HTMLResponse, JSONResponse, Response
from starlette.routing import Router

from . import public_downloads, review_visits, settings
from .http_boundary import protect, same_origin

COOKIE = "gujian-http-visitor"
INDEX = Path(__file__).resolve().parents[1] / "frontend" / "dist" / "index.html"
MAX_BODY = 11 * 1024 * 1024
MAX_VISITORS = 1000
MAX_ACTIVE = 32
_API_GROUPS = frozenset({
    "health", "sessions", "consultations", "detail-photos", "observations",
    "photo-projects", "cases", "lingling", "repair", "provider-settings",
})
_MODEL_ACTIONS = (
    "/survey", "/consultations", "/observations", "/observe", "/submit",
    "/versions", "/reviews", "/confirm", "/chat",
)
_MODEL_FIELDS = (
    "MODEL_API_KEY", "MODEL_BASE_URL", "MODEL_NAME", "MODEL_API_STYLE",
    "ANTHROPIC_WORKSPACE_ID", "VISION_API_KEY", "VISION_BASE_URL",
    "VISION_MODEL_NAME", "VISION_API_STYLE", "VISION_STRUCTURED_OUTPUT",
    "VISION_TIMEOUT_SECONDS", "EDIT_API_KEY", "EDIT_BASE_URL", "EDIT_MODEL_NAME",
    "MESHY_API_KEY", "TRIPO_API_KEY", "MODEL3D_PROVIDER",
)


def _models():
    # 只读服务进程的独立命名空间。不加载工作区、受邀用户或访客的 .env。
    values = {name: value for name in _MODEL_FIELDS
              if (value := os.environ.get("GUJIAN_HTTP_" + name))}
    for name, value in values.items():
        if re.search(r"[\x00-\x1f\x7f]", value):
            raise ValueError
        if name.endswith("_BASE_URL"):
            url = urlsplit(value)
            if (not re.fullmatch(r"https://[a-zA-Z0-9.:\[\]-]+(?:/[a-zA-Z0-9._~/+-]*)?", value)
                    or not url.hostname or url.netloc.endswith(":") or url.port == 0):
                raise ValueError
    return MappingProxyType(values)


def _status():
    # 复用模型构造时的视觉回退规则。构造函数不会连接服务商。
    from .model import HTTPModel, ModelError
    from .repair_preview import edit_service, model_service

    def configured(vision):
        try:
            HTTPModel(vision=vision)
        except ModelError:
            return False
        return True

    edit = edit_service()
    # 两家三维服务可手动切换。展示整体可用性，提交时仍核对选中的服务。
    return JSONResponse({
        "文字会商": {"configured": configured(False)},
        "视觉复核": {"configured": configured(True)},
        "图片编辑": {"configured": edit["configured"] and not edit["obsolete"]},
        "三维生成": {"configured": any(model_service()["configured"].values())},
    })


@lru_cache(maxsize=1)
def _runtime():
    # store 在首次导入时会取本机数据库配置，因此连导入过程也必须隔离。
    token = settings.http_demo_config.set({})
    try:
        from . import public_server
        return public_server
    finally:
        settings.http_demo_config.reset(token)


@lru_cache(maxsize=1)
def _page(index, modified):
    html = index.read_text(encoding="utf-8")
    marker = 'name="gujian-http-demo" content="0"'
    if html.count(marker) != 1:
        # 旧构建仍可能显示密钥输入表单，不能发布给匿名 HTTP 访客。
        raise ValueError
    return html.replace(marker, 'name="gujian-http-demo" content="1"', 1)


def _admit(window, peer, visitor, *, total, per_peer, per_visitor):
    now = monotonic()
    while window and window[0][0] <= now - 60:
        window.popleft()
    if (len(window) >= total or sum(ip == peer for _, ip, _ in window) >= per_peer
            or sum(vid == visitor for _, _, vid in window) >= per_visitor):
        return False
    window.append((now, peer, visitor))
    return True


def _permitted(request, path):
    headers = request.headers
    host = os.environ.get("GUJIAN_HTTP_HOST", "")
    if (request.scope["scheme"] != "http" or request.scope.get("root_path")
            or not re.fullmatch(r"(?:[a-z0-9.-]+|\[[a-f0-9:]+\])(?::[0-9]{1,5})?", host)
            or headers.getlist("host") != [host]
            or headers.get("sec-fetch-dest") in ("iframe", "frame", "embed", "object")
            or len(headers.getlist("sec-fetch-site")) > 1
            or not path.startswith("/") or "//" in path or "\\" in path
            or any(part in (".", "..") for part in path.split("/"))):
        return False
    clean = path.rstrip("/")
    if clean in _runtime().BLOCKED:
        return False
    if not path.startswith("/api/"):
        return (request.method in ("GET", "HEAD") and not path.startswith(("/invited", "/api"))
                and (path == "/index.html" or not clean.lower().endswith(".html")))
    if public_downloads.permitted(request):
        return same_origin(request)
    if (path.split("/")[2] not in _API_GROUPS
            or clean.endswith(("/probe", "/consultations/local", "/candidates", "/reconcile"))
            or not same_origin(request)):
        return False
    if clean.startswith("/api/provider-settings"):
        return path == "/api/provider-settings" and request.method == "GET"
    return request.method in ("GET", "HEAD") or (
        request.method in ("POST", "PUT") and headers.getlist("origin") == ["http://" + host])


class HTTPDemo:
    def __init__(self):
        self.requests = deque()
        self.actions = deque()
        self.downloads = public_downloads.PublicDownloads()
        self.active = 0
        # 禁止运行私人工作台的启动扫描。访客工单在各自的数据库内按需恢复。
        self.lifespan = Router()

    async def __call__(self, scope, receive, send):
        if scope["type"] == "lifespan":
            return await self.lifespan(scope, receive, send)
        if scope["type"] != "http":
            return await send({"type": "websocket.close", "code": 1008})
        request = Request(scope, receive)
        path = scope["path"]
        api = path.startswith("/api/")
        home = path in ("/", "/index.html")

        async def reject(status, message):
            response = JSONResponse({"detail": message}, status, headers={"Cache-Control": "no-store"})
            return await protect(response, path, public=True)(scope, receive, send)

        if not _permitted(request, path):
            return await reject(403, "公开演示站不允许此请求。")
        if self.active >= MAX_ACTIVE:
            return await reject(429, "当前请求较多，请稍后再试。")
        if api and request.method not in ("GET", "HEAD"):
            lengths = request.headers.getlist("content-length")
            if (len(lengths) != 1 or not re.fullmatch("[0-9]{1,9}", lengths[0])
                    or int(lengths[0]) > MAX_BODY or "transfer-encoding" in request.headers):
                return await reject(413, "请求过大或缺少长度。")

        runtime = _runtime()
        secret = os.environ.get("GUJIAN_HTTP_VISITOR_SECRET", "").encode()
        root = Path(os.environ.get("GUJIAN_HTTP_DATA_DIR", ""))
        if len(secret) < 32 or not root.is_absolute():
            return await reject(503, "匿名访客存储尚未配置。")
        ident, cookie = runtime.visitor(request.cookies.get(COOKIE, ""), secret)
        folder = root / "http-visitors"
        if api:
            peer = request.client.host if request.client else ""
            if not _admit(self.requests, peer, ident, total=600, per_peer=300, per_visitor=180):
                return await reject(429, "请求过于频繁，请稍后再试。")
            clean = path.rstrip("/")
            if request.method == "POST" and (clean.endswith(_MODEL_ACTIONS)
                    or (clean.startswith("/api/repair/jobs/") and clean.endswith("/sync"))):
                if not _admit(self.actions, peer, ident, total=48, per_peer=24, per_visitor=12):
                    return await reject(429, "AI 请求过于频繁，请稍后再试。")
        try:
            config = _models() if api else {}
            if api:
                folder.mkdir(mode=0o700, parents=True, exist_ok=True)
                if (not (folder / (ident + ".sqlite3")).exists()
                        and sum(1 for _ in folder.glob("*.sqlite3")) >= MAX_VISITORS):
                    return await reject(503, "访客存储已达上限。")
            if home:
                html = _page(INDEX, INDEX.stat().st_mtime_ns)
        except (OSError, ValueError):
            return await reject(503, "演示站资源或服务配置暂不可用。")

        async def deliver(message):
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                if api or home:
                    headers["Cache-Control"] = "private, no-store"
                    if cookie:
                        jar = Response()
                        jar.set_cookie(COOKIE, cookie, max_age=runtime.LIFETIME,
                                       httponly=True, samesite="lax", path="/")
                        headers.append("set-cookie", jar.headers["set-cookie"])
            await send(message)

        self.active += 1
        visitor = settings.visitor_file.set(folder / (ident + ".env"))
        models = settings.http_demo_config.set(config)
        request.state.public_settings = True
        try:
            if home:
                response = HTMLResponse(html if request.method == "GET" else "")
            elif public_downloads.permitted(request):
                return await self.downloads.serve(request, receive, deliver)
            elif path == "/api/provider-settings":
                response = _status()
            else:
                return await runtime.workbench(scope, receive, deliver)
            await protect(response, path, public=True)(scope, receive, deliver)
        finally:
            settings.http_demo_config.reset(models)
            settings.visitor_file.reset(visitor)
            self.active -= 1
        if (home and request.method == "GET" and response.status_code == 200
                and os.environ.get("GUJIAN_HTTP_VISIT_STATS") == "1"):
            await review_visits.record(root, request.headers, ident, secret)


app = HTTPDemo()

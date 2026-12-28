"""两个独立入口的 Windows 分发。只读当前发布目录，不使用工作台或访客配置。"""
from collections import deque
from datetime import date
from functools import lru_cache
import hashlib
import json
import os
from pathlib import Path
import re
from time import monotonic

from starlette.concurrency import run_in_threadpool
from starlette.responses import FileResponse, JSONResponse

from .http_boundary import protect

LIST = "/api/client-releases"
WINDOWS = "/api/client-download/windows"


def permitted(request):
    return (request.scope["path"] in (LIST, WINDOWS)
            and request.method in ("GET", "HEAD")
            and not request.scope["query_string"]
            and bool(os.environ.get("GUJIAN_PUBLIC_RELEASE_DIR"))
            and bool(os.environ.get("GUJIAN_PUBLIC_WINDOWS_SHA256")))


@lru_cache(maxsize=4)
def _digest(path, size, modified, changed, device, inode):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def _release():
    # 目录由部署方以只读方式提供。摘要独立固定，替换清单不能切换安装包。
    root = Path(os.environ["GUJIAN_PUBLIC_RELEASE_DIR"])
    expected = os.environ["GUJIAN_PUBLIC_WINDOWS_SHA256"]
    if not root.is_absolute() or not re.fullmatch("[0-9a-f]{64}", expected):
        return None
    manifest = root / "manifest.json"
    if (manifest.resolve(strict=True) != manifest or not manifest.is_file()
            or manifest.stat().st_size > 65536):
        return None
    entries = json.loads(manifest.read_text(encoding="utf-8"))
    if not isinstance(entries, list):
        return None
    row = next((e for e in entries if isinstance(e, dict) and e.get("platform") == "windows"), None)
    if not row or row.get("sha256") != expected:
        return None
    version = row.get("version")
    if not isinstance(version, str) or not re.fullmatch(r"[0-9]{1,6}\.[0-9]{1,6}\.[0-9]{1,6}", version):
        return None
    file = root / f"gujian-{version}-windows-x64.exe"
    if row.get("file") != file.name or file.resolve(strict=True) != file or not file.is_file():
        return None
    stat = file.stat()
    if (not 0 < stat.st_size <= 512 * 1024**2 or stat.st_size != row.get("size")
            or stat.st_nlink != 1 or _digest(file, stat.st_size, stat.st_mtime_ns,
                    stat.st_ctime_ns, stat.st_dev, stat.st_ino) != expected):
        return None
    # 只返回页面依赖的字段，不透传清单中的任意备注、路径和链接。
    signing = "未签名" if str(row.get("signing", "")).startswith("未签名") else "请核对文件签名"
    info = dict(platform="windows", ready=True, version=version, size=stat.st_size,
                sha256=expected, updated=date.fromisoformat(row["updated"]).isoformat(),
                signing=f"{signing} · Windows x64 协作版", url=WINDOWS)
    return file, stat, info


class PublicDownloads:
    def __init__(self):
        self.windows = deque()
        self.lists = deque()
        self.active = 0

    def _allowed(self, peer, windows):
        window, limit, total = (self.windows, 6, 24) if windows else (self.lists, 60, 240)
        now = monotonic()
        while window and window[0][0] <= now - 60:
            window.popleft()
        if len(window) >= total or sum(p == peer for _, p in window) >= limit:
            return False
        window.append((now, peer))
        return True

    async def serve(self, request, receive, send):
        path = request.scope["path"]
        windows = path == WINDOWS

        async def reply(response):
            response.headers.update({"Cache-Control": "private, no-store",
                                     "Cross-Origin-Resource-Policy": "same-origin"})
            await protect(response, path, public=True)(request.scope, receive, send)

        if not permitted(request):
            return await reply(JSONResponse({"detail": "下载未开放。"}, 403))
        peer = request.client.host if request.client else ""
        if self.active >= 4 or not self._allowed(peer, windows):
            return await reply(JSONResponse({"detail": "下载请求较多，请稍后重试。"}, 429))
        ranges = request.headers.getlist("range")
        if ranges and (len(ranges) != 1 or not re.fullmatch(r"bytes=(?:[0-9]{1,12}-[0-9]{0,12}|-[0-9]{1,12})", ranges[0])):
            return await reply(JSONResponse({"detail": "仅支持单段下载。"}, 416))
        self.active += 1
        try:
            try:
                release = await run_in_threadpool(_release)
            except (OSError, ValueError, KeyError, TypeError, RuntimeError, RecursionError):
                release = None
            if not windows:
                item = release[2] if release else {"platform": "windows", "ready": False}
                # 受邀站的扫码设备没有邀请会话，不将受邀地址写进二维码。
                url = str(request.base_url) + "?downloads=1" if request.scope["scheme"] == "http" else None
                return await reply(JSONResponse({"items": [item, {"platform": "android", "ready": False}],
                                                 "downloadPageUrl": url}))
            if not release:
                return await reply(JSONResponse({"detail": "安装包尚未就绪或校验未通过。"}, 404))
            file, stat, _ = release
            await reply(FileResponse(file, filename=file.name, stat_result=stat,
                                     media_type="application/octet-stream"))
        finally:
            self.active -= 1

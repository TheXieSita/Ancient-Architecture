"""One explicit, bounded, catalogue-only check of saved workbench settings."""
import asyncio
import re
import socket
import ssl
from urllib.parse import urlsplit

import httpx

from .http_boundary import limited_request
from .model import HTTPModel, ModelError
from .settings import settings


def result(stage, message, *, status=None, listed=None):
    return {"stage": stage, "message": message, "http": status, "listed": listed}


async def probe(vision: bool):
    if vision:
        config = settings()
        if not all(config.get(name) for name in ("VISION_MODEL_NAME", "VISION_API_KEY", "VISION_BASE_URL")):
            return result("settings", "视觉复核尚未独立配置。体检不会借用文字服务，请先保存视觉地址、模型名称与密钥。")
    try:
        model = HTTPModel(vision=vision)
    except ModelError:
        return result("settings", "请先保存有效的模型名称、接口协议与对应服务密钥。")
    try:
        parts = urlsplit(model.base)
        if (not parts.hostname or parts.username is not None or parts.password is not None
                or parts.query or parts.fragment or parts.port == 0
                or not re.fullmatch(r"[a-zA-Z0-9:/._~%+\[\]-]+", model.base)
                or parts.path.endswith(("/responses", "/chat/completions", "/images/edits", "/models"))
                or not (parts.scheme == "https" or
                        parts.scheme == "http" and parts.hostname in ("127.0.0.1", "localhost", "::1"))):
            raise ValueError
    except ValueError:
        return result("settings", "请检查基础地址，使用 HTTPS 或本机回环地址，移除密钥、查询参数和调用路径。")

    async def catalogue():
        async with httpx.AsyncClient(timeout=5, follow_redirects=False, trust_env=False) as client:
            return await limited_request(client, "GET", model.base + "/models",
                                         headers={"Authorization": "Bearer " + model.key}, limit=524288)
    try:
        reply = await asyncio.wait_for(catalogue(), timeout=8)
    except (httpx.TimeoutException, asyncio.TimeoutError):
        return result("timeout", "直连服务超时，请检查网络、本机端口或服务是否需要代理。")
    except httpx.ConnectError as exc:
        cause = exc
        for _ in range(8):
            if isinstance(cause, ssl.SSLError) or "CERTIFICATE_VERIFY_FAILED" in str(cause):
                return result("tls", "TLS 加密连接失败，请检查域名、系统时间和证书链。")
            if isinstance(cause, socket.gaierror):
                return result("dns", "DNS 无法解析服务域名，请核对拼写和网络设置。")
            cause = cause.__cause__ or cause.__context__
            if cause is None:
                break
        return result("connect", "无法直连服务，请检查主机、端口和防火墙。")
    except (httpx.HTTPError, httpx.InvalidURL, ValueError):
        return result("response", "未获得有效的模型目录响应，请核对接口格式、地址及响应大小。")

    code = reply.status_code
    if code != 200:
        hints = {401:"密钥未通过认证，请核对密钥与服务商。", 403:"目录访问受限，请核对账号权限。",
                 404:"未提供模型目录，请确认基础路径。", 405:"服务不支持查询目录，请向服务商核对。",
                 429:"服务限流，请稍后手动重试。"}
        message = "已拒绝重定向，请核对最终服务地址。" if 300 <= code < 400 else "目录服务异常，请核对服务状态。"
        return result("http", hints.get(code, message), status=code)
    try:
        data = reply.json()
        entries = data.get("data") if isinstance(data, dict) else None
        if not isinstance(entries, list) or not all(isinstance(e, dict) and isinstance(e.get("id"), str) for e in entries):
            raise ValueError
    except (ValueError, RecursionError):
        return result("protocol", "服务有响应，但格式与模型目录不符，请核对兼容接口基础地址。", status=code)
    listed = any(e["id"] == model.name for e in entries)
    transport = "HTTPS 已连接" if parts.scheme == "https" else "已连到本机 HTTP 服务"
    message = "目录包含已配置的模型。" if listed else "返回目录中未找到所填模型，请核对名称或可见范围。"
    style = "Chat Completions" if model.style == "chat" else "Responses"
    return result("catalogue", f"{transport}，{message}当前选择 {style}。仅验证目录访问，未测试推理、工具或多图能力。",
                  status=code, listed=listed)


"""服务端按需读取项目配置，显式环境变量优先。"""
import os
from contextvars import ContextVar
from threading import Lock
from collections import ChainMap
from pathlib import Path

from dotenv import dotenv_values

ENV_FILE = Path(os.environ.get("GUJIAN_ENV_FILE") or Path(__file__).resolve().parents[1] / ".env")


visitor_file = ContextVar("visitor_settings_file", default=None)
# 只有独立受邀用户入口验证通过后才设置，绝不根据进程里是否存在受邀用户环境变量切换。
invited_config = ContextVar("invited_model_config", default=None)
# HTTP 演示站只接收本入口明确提供的配置。空映射也不能回退到本机配置。
http_demo_config = ContextVar("http_demo_config", default=None)

def env_file():
    return visitor_file.get() or ENV_FILE

provider_lock = Lock()
_task_config = ContextVar("model_task_config", default=None)


def settings():
    demo = http_demo_config.get()
    if demo is not None:
        return demo if visitor_file.get() is not None else {}
    invited = invited_config.get()
    if invited is not None:
        return invited if visitor_file.get() is not None else {}
    current = _task_config.get()
    if current is not None:
        return current
    if visitor_file.get() is not None:
        from .provider_settings import PUBLIC_BASES
        data = dotenv_values(env_file(), encoding="utf-8-sig", interpolate=False)
        # 旧配置也须重新校验。不能把旧密钥转发给回退服务。
        if any(value not in PUBLIC_BASES for name, value in data.items() if name.endswith("_BASE_URL")):
            return {}
        return {k:v for k,v in data.items() if k.startswith(("MODEL_", "VISION_", "EDIT_", "TRIPO_", "MESHY_", "MODEL3D_"))}
    return ChainMap(os.environ, dotenv_values(ENV_FILE, encoding="utf-8-sig", interpolate=False))

class ModelTaskSettings:
    """多阶段任务在接收请求时使用同一份服务端模型配置，包括派生的后台任务。"""
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http" and scope["method"] == "POST" and scope["path"].endswith(("/survey", "/consultations", "/observations", "/observe", "/submit", "/versions", "/reviews", "/confirm", "/provider-settings/probe")):
            values = settings()
            snapshot = {k: values[k] for k in values if k.startswith(("MODEL_", "VISION_", "ANTHROPIC_", "EDIT_", "MESHY_", "TRIPO_", "MODEL3D_"))}
            token = _task_config.set(snapshot)
            try:
                await self.app(scope, receive, send)
            finally:
                _task_config.reset(token)
        else:
            await self.app(scope, receive, send)


def vision_timeout():
    try:
        return min(180,max(10,int(settings().get("VISION_TIMEOUT_SECONDS") or 60)))
    except (TypeError,ValueError):
        return 60

"""仅供本机工作台使用的写入界面；读取接口永不返回密钥。"""
import os
from pathlib import Path
from tempfile import NamedTemporaryFile
from . import store
import re
from urllib.parse import urlsplit
from .http_boundary import local_request

from dotenv import set_key
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, SecretStr

from . import settings as config

router = APIRouter(prefix="/api/provider-settings")
PROVIDERS = {"OpenAI":"https://api.openai.com/v1","Claude":"https://api.anthropic.com/v1",
             "Gemini":"https://generativelanguage.googleapis.com/v1beta/openai",
             "DeepSeek":"https://api.deepseek.com","本机视觉":"http://127.0.0.1:18196/v1",
             "阿里云百炼":"https://dashscope.aliyuncs.com/compatible-mode/v1",
             "硅基流动":"https://api.siliconflow.cn/v1","OpenRouter":"https://openrouter.ai/api/v1"}
PUBLIC_BASES = frozenset(url for url in PROVIDERS.values() if url.startswith("https://"))
GROUPS = {"文字会商":"MODEL","视觉复核":"VISION","图片编辑":"EDIT","三维生成":"MESHY"}



def local(request):
    if getattr(request.state,"public_settings",False): return
    if not local_request(request):
        raise HTTPException(403,"设置仅限本机页面访问。")


class Update(BaseModel):
    model_config = ConfigDict(extra="forbid")
    group: str
    provider: str
    model: str = Field(default="",max_length=150,pattern=r"^[a-zA-Z0-9._:/-]*$")
    key: SecretStr | None = None
    base_url: str | None = Field(default=None,max_length=500)
    protocol: str = "chat"


@router.get("")
def status(request: Request):
    local(request)
    env=config.settings()
    result={}
    for group,p in GROUPS.items():
        if p=="MESHY" and env.get("MODEL3D_PROVIDER")=="Tripo": p="TRIPO"
        base=env.get(p+"_BASE_URL") or ("https://api.openai.com/v1" if p in ("MODEL","EDIT") else "")
        provider=next((name for name,url in PROVIDERS.items() if url==base.rstrip("/")),"自定义兼容接口")
        result[group]={"provider":("Tripo" if p=="TRIPO" else "Meshy") if p in ("MESHY","TRIPO") else provider,
                       "base_url":base if not urlsplit(base).username and not urlsplit(base).query else "",
                       "protocol":env.get(p+"_API_STYLE","chat"),
                       "model":env.get(p+"_MODEL_NAME" if p!="MODEL" else "MODEL_NAME") or "",
                       "configured":bool(env.get(p+"_API_KEY"))}
    return result


class Probe(BaseModel):
    model_config = ConfigDict(extra="forbid")
    group: str = Field(pattern="^(文字会商|视觉复核)$")


@router.post("/probe")
async def probe_saved_model(body: Probe, request: Request):
    if (getattr(request.state, "public_settings", False) or not local_request(request)
            or request.headers.get("x-workbench-settings") != "1"):
        raise HTTPException(403, "体检仅限本机设置页面。")
    from .model_probe import probe
    return await probe(body.group == "视觉复核")


@router.put("")
def save(body:Update,request:Request):
    local(request)
    if request.headers.get("x-workbench-settings")!="1":
        raise HTTPException(403,"请通过工作台设置保存。")
    p=GROUPS.get(body.group)
    allowed={"EDIT":["OpenAI","自定义兼容接口"],"MESHY":["Meshy","Tripo"]}.get(p,[*PROVIDERS,"自定义兼容接口"])
    if not p or body.provider not in allowed:
        raise HTTPException(422,"服务不适用于这个角色。")
    if p=="MESHY" and body.provider=="Tripo": p="TRIPO"
    secret=body.key.get_secret_value() if body.key else ""
    if len(secret)>2048 or any(not 33<=ord(c)<=126 or c in "'\\$" for c in secret):
        raise HTTPException(422,"密钥格式无效。")
    if p=="TRIPO" and secret.startswith("tcli_"):
        raise HTTPException(422,"这是 Tripo Client ID，请填写创建时显示的完整 API Key。")
    with config.provider_lock:
        env=config.settings()
        values={}
        if p in ("MESHY","TRIPO"):
            values["MODEL3D_PROVIDER"]=body.provider
        if p not in ("MESHY","TRIPO"):
            if not body.model: raise HTTPException(422,"请填写服务商提供的模型名称。")
            base=(body.base_url or "").strip().rstrip("/") if body.provider=="自定义兼容接口" else PROVIDERS[body.provider]
            if getattr(request.state, "public_settings", False) and base not in PUBLIC_BASES:
                raise HTTPException(422, "公开工作台仅支持内置的 HTTPS 服务。")
            try:
                parts = urlsplit(base)
                if (not re.fullmatch(r"[a-zA-Z0-9:/._~%+\[\]-]+", base)
                        or not 0 < (parts.port if parts.port is not None else 443) <= 65535):
                    raise ValueError
            except ValueError:
                raise HTTPException(422, "服务地址格式无效。") from None
            if not parts.hostname or parts.username or parts.password or parts.query or parts.fragment or any(c.isspace() for c in base) or (parts.scheme!="https" and not (parts.scheme=="http" and parts.hostname in ("127.0.0.1","localhost","::1"))):
                raise HTTPException(422,"请填写不含密钥、查询参数的HTTPS基础地址；本机可用HTTP。")
            if parts.path.endswith(("/chat/completions","/responses","/images/edits")):
                raise HTTPException(422,"请填写基础地址，不要包含具体调用路径。")
            if body.protocol not in ("chat","responses"):
                raise HTTPException(422,"协议只支持 chat 或 responses。")
            if env.get(p+"_BASE_URL","").rstrip("/")!=base and not secret:
                raise HTTPException(422,"更换服务商需要输入该服务商的密钥。")
            if p=="MODEL" and env.get("VISION_API_KEY") and not env.get("VISION_BASE_URL") and env.get("MODEL_BASE_URL")!=base:
                raise HTTPException(409,"请先为独立视觉密钥指定视觉服务商，再更换文字服务。")
            values[p+"_BASE_URL"]=base
            values["MODEL_NAME" if p=="MODEL" else p+"_MODEL_NAME"]=body.model
            if p in ("MODEL","VISION"): values[p+"_API_STYLE"]=body.protocol
            if p=="VISION": values["VISION_STRUCTURED_OUTPUT"]="1" if body.provider=="本机视觉" else "0"
        if p in ("MESHY","TRIPO") and secret and env.get(p+"_API_KEY") and secret!=env.get(p+"_API_KEY"):
            import json
            with store.connect() as db:
                exists=db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='repair_jobs'").fetchone()
                if exists:
                    for job in db.execute("SELECT refs FROM repair_jobs WHERE state IN ('提交中','处理中','提交待核对')"):
                        saved=json.loads(job[0] or "[]")
                        service=saved.get("service","Meshy") if isinstance(saved,dict) else "Meshy"
                        if service==body.provider:
                            raise HTTPException(409,"该服务商有三维任务仍在进行或待核对，请先完成查询，再更换密钥。")
        if secret: values[p+"_API_KEY"]=secret
        elif not env.get(p+"_API_KEY"): raise HTTPException(422,"请填写密钥。")
        if config.visitor_file.get() is None and any(k in os.environ and os.environ[k]!=v for k,v in values.items()):
            raise HTTPException(409,"启动进程的环境变量覆盖了该设置，请先在启动环境修改。")
        path=config.env_file()
        path.parent.mkdir(parents=True,exist_ok=True)
        with NamedTemporaryFile(dir=path.parent,prefix=".env.",delete=False) as f:
            temp=Path(f.name)
            if path.exists(): f.write(path.read_bytes().decode("utf-8-sig").encode("utf8"))
        try:
            for k,v in values.items(): set_key(str(temp),k,v)
            os.replace(temp,path)
        finally:
            temp.unlink(missing_ok=True)
    return status(request)

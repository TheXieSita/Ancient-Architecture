"""独立验收服务。编辑响应只使用颜色标记，Meshy 返回项目原创 GLB；真实读图仍走本机。"""
import base64, os
from pathlib import Path
from email import policy
from email.parser import BytesParser
import httpx,io
from PIL import Image,ImageEnhance
from types import SimpleNamespace
from uuid import uuid4
from backend import settings as config
from backend.settings import settings
QA=Path("work/repair-verification")
QA.mkdir(parents=True,exist_ok=True)
local=settings()
assert local.get("VISION_BASE_URL")=="http://127.0.0.1:18196/v1"
for key in ("VISION_BASE_URL","VISION_API_KEY","VISION_API_STYLE","VISION_MODEL_NAME","VISION_STRUCTURED_OUTPUT"):
    if local.get(key): os.environ[key]=local[key]
os.environ["GAME_DB"]=str(QA/"archive.db")
config.ENV_FILE=QA/".env"
from backend.detail_regions import encode_image
from backend import repair_preview as repair
from backend.server import app

assert settings().get("VISION_BASE_URL")=="http://127.0.0.1:18196/v1"
os.environ["EDIT_API_KEY"]="qa-placeholder";os.environ["MESHY_API_KEY"]="qa-placeholder"
def provider(req):
    if req.url.path.endswith("images/edits"):
        mime=BytesParser(policy=policy.default).parsebytes(("Content-Type: "+req.headers["content-type"]+"\r\n\r\n").encode()+req.content)
        parts={p.get_param("name",header="content-disposition"):p.get_payload(decode=True) for p in mime.iter_parts()}
        im=Image.open(io.BytesIO(parts["image"])).convert("RGB")
        out=encode_image(ImageEnhance.Brightness(im).enhance(1.4),"PNG")
        return httpx.Response(200,json={"data":[{"b64_json":base64.b64encode(out).decode()}]})
    if req.method=="POST": return httpx.Response(200,json={"result":"fixture-"+uuid4().hex})
    if req.url.host=="assets.meshy.ai":
        return httpx.Response(200,content=Path("frontend/public/examples/gray-house.glb").read_bytes())
    return httpx.Response(200,json={"id":req.url.path.rsplit("/",1)[-1],"status":"SUCCEEDED","model_urls":{"glb":"https://assets.meshy.ai/test.glb"}})

repair.httpx=SimpleNamespace(AsyncClient=lambda **kw:httpx.AsyncClient(transport=httpx.MockTransport(provider),**kw),HTTPError=httpx.HTTPError)

import base64
import hashlib
import io
import json
from email.parser import BytesParser
from email import policy
from pathlib import Path
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient
from PIL import Image
from backend import store, settings, repair_preview as repair
from backend.server import app


@pytest.fixture
def client(tmp_path,monkeypatch):
    monkeypatch.setattr(store,"DB",tmp_path/"photo.db")
    return TestClient(app,base_url="http://localhost")


def test_settings_keep_secrets_and_bind_to_provider(client,monkeypatch):
    for k in ["MODEL_NAME","MODEL_API_KEY","MODEL_BASE_URL"]:monkeypatch.delenv(k,raising=False)
    headers={"x-workbench-settings":"1","origin":"http://localhost"}
    body={"group":"文字会商","model":"test-model","provider":"Claude","key":"test-only-key"}
    path="/api/provider-settings"
    assert client.put(path,json=body).status_code==403
    r=client.put(path,json=body,headers=headers)
    assert r.status_code==200 and "test-only-key" not in r.text
    assert settings.settings()["MODEL_BASE_URL"]=="https://api.anthropic.com/v1"
    assert client.put(path,json={**body,"provider":"Gemini","key":None},headers=headers).status_code==422
    assert client.put(path,json=body,headers={**headers,"origin":"https://untrusted.example"}).status_code==403
    assert "test-only-key" not in client.get(path).text


def photo(client,color):
    raw=repair.encode_image(Image.new("RGB",(160,96),color),"PNG")
    pid=hashlib.sha256(raw).hexdigest()
    assert client.put("/api/detail-photos/"+pid,content=raw,headers={"Content-Type":"image/png"}).is_success
    return pid


def test_immutable_versions_masks_multiview_idempotence_and_local_glb(client,monkeypatch):
    monkeypatch.setenv("EDIT_API_KEY","test-only")
    monkeypatch.setenv("MESHY_API_KEY","test-only")
    pid=photo(client,"gray")
    ref=photo(client,"blue")
    box=dict(left=.5,top=.25,right=1,bottom=.75)
    assert client.post("/api/detail-photos/"+pid+"/regions",json={"key":str(uuid4()),"box":box,"name":"右檐"}).is_success
    payloads=[]; colors=iter(["red","green"])
    glb=(Path(__file__).resolve().parents[2]/"frontend/public/examples/gray-house.glb").read_bytes()
    statuses=iter(["IN_PROGRESS","SUCCEEDED"])
    def provider(request):
        if request.url.path.endswith("/images/edits"):
            multipart=BytesParser(policy=policy.default).parsebytes(("Content-Type: "+request.headers["content-type"]+"\r\n\r\n").encode()+request.content)
            files={part.get_param("name",header="content-disposition"):part.get_payload(decode=True) for part in multipart.iter_parts()}
            mask=Image.open(io.BytesIO(files["mask"])).getchannel("A")
            assert mask.getpixel((800,512))==0 and mask.getpixel((100,512))==255
            assert Image.open(io.BytesIO(files["image"])).size==mask.size
            result=repair.encode_image(Image.new("RGB",mask.size,next(colors)),"PNG")
            return httpx.Response(200,json={"data":[{"b64_json":base64.b64encode(result).decode()}]})
        if request.method=="POST":
            payloads.append((request.url.path,json.loads(request.content)))
            return httpx.Response(200,json={"result":"remote-id"})
        if request.url.host=="assets.meshy.ai":
            assert "authorization" not in request.headers
            return httpx.Response(200,content=glb)
        return httpx.Response(200,json={"id":"remote-id","status":next(statuses),"progress":37,"model_urls":{"glb":"https://assets.meshy.ai/example.glb"}})
    real=httpx.AsyncClient
    monkeypatch.setattr(httpx,"AsyncClient",lambda **kw:real(transport=httpx.MockTransport(provider),**kw))
    versions=f"/api/repair/photos/{pid}/1/versions"
    quote=client.get("/api/repair/edit-service").json()["quote"]
    assert client.post(versions,json={"confirmed_quote":"0"*64,"box":box,"prompt":"补齐屋瓦"}).status_code==409
    assert client.post(versions,json={"box":box,"prompt":"补齐屋瓦"}).status_code==422
    assert not payloads
    ids=[client.post(versions,json={"confirmed_quote":quote,"box":box,"prompt":"补齐屋瓦"}).json()["id"] for _ in range(2)]
    assert len(set(ids))==2 and not payloads
    base="/api/repair/versions/"+ids[0]
    result=client.get(base+"/effect.png").content
    im=Image.open(io.BytesIO(result));assert im.size==(160,96) and im.getpixel((150,60))==(255,0,0)
    assert im.crop((0,0,80,96)).tobytes()==Image.new("RGB",(80,96),"gray").tobytes()
    assert client.post(base+"/views",json={"scope":"局部构件","label":"侧檐","photo":ref,"same_subject":True}).status_code==422
    rid=client.post(base+"/views",json={"scope":"局部构件","label":"侧檐","photo":ref,"same_subject":True,"box":box}).json()["id"]
    assert client.post("/api/repair/versions/"+ids[1]+"/confirm",json={"scope":"局部构件","views":[rid]}).status_code==409
    assert client.post(base+"/confirm",json={"scope":"整栋外观"}).status_code==409
    for uid in ids: assert client.post("/api/repair/versions/"+uid+"/adopt").is_success
    single=client.post(base+"/confirm",json={"scope":"整栋外观"}).json()
    assert payloads[0][0].endswith("/image-to-3d") and base64.b64decode(payloads[0][1]["image_url"].split(",")[1])==result
    params={"scope":"局部构件","views":[rid]}
    job=client.post(base+"/confirm",json=params).json()
    assert client.post(base+"/confirm",json=params).json()==job
    path,body=payloads[1];assert len(payloads)==2 and path.endswith("/multi-image-to-3d")
    images=[Image.open(io.BytesIO(base64.b64decode(s.split(",")[1]))) for s in body["image_urls"]]
    assert images[0].size==(80,48) and images[0].getpixel((0,0))==(255,0,0)
    assert images[1].size==(80,48)
    root="/api/repair/jobs/"+job["id"]
    assert client.get(root+"/workbench").status_code==409
    assert client.get("/api/repair/jobs/missing/workbench").status_code==404
    assert client.post(root+"/sync").json()["progress"]==37
    assert client.get(versions).json()[1]["jobs"][1]["progress"]==37
    assert client.post(root+"/sync").json()["progress"]==100
    assert client.get(root+"/model.glb").content==glb
    board=client.get(root+"/workbench").json()
    assert board["job"]["version"]==ids[0] and board["version"]["photo"]==pid
    assert board["version"]["region"]==1 and board["model"]==root+"/model.glb"
    assert board["effect"]==base+"/effect.png" and board["job"]["size"]==len(glb)
    assert len(board["inputs"])==2 and board["evidence"]==[]
    assert client.get(root+"/workbench").json()==board and len(payloads)==2

    assert len(client.get(versions).json()[1]["jobs"])==2
    saved=client.get(f"/api/cases/{pid}/1").json()
    first=next(v for v in saved["repairs"] if v["id"]==ids[0])
    assert len(first["jobs"])==2
    assert all(j["version"]==ids[0] for j in first["jobs"])
    stored=first["jobs"][0]["inputs"][0]
    assert client.get(stored["url"]).content==result
    assert stored["sha256"]==hashlib.sha256(result).hexdigest()
    assert len(payloads)==2  # 详情读取不得再调用生成服务。
    assert client.get(f"/api/cases/{pid}/999").status_code==404
    # 同一效果版本、同一范围，改变质量才会产生另一次显式生成。
    high={"scope":"整栋外观","quality":"高质量生成"}
    dry=client.post(base+"/input-preview",json=high).json()
    assert len(payloads)==2 and dry["images"][0]["sha256"]==hashlib.sha256(result).hexdigest()
    assert dry["parameters"]["geometry_resolution"]=="4k" and dry["parameters"]["should_remesh"] is False
    high_job=client.post(base+"/confirm",json=high).json()
    assert high_job["id"]!=single["id"] and high_job["parameters"]==dry["parameters"]
    assert client.post(base+"/confirm",json=high).json()==high_job and len(payloads)==3
    assert client.get("/api/repair/jobs/"+high_job["id"]+"/inputs/0").content==result
    cropped=client.post(base+"/input-preview",json={**high,"framing":box}).json()
    assert (cropped["images"][0]["width"],cropped["images"][0]["height"])==(80,48)
    mult=client.post(base+"/input-preview",json={**params,"quality":"高质量生成"}).json()
    assert mult["parameters"]["geometry_resolution"]=="2k" and len(mult["images"])==2
    assert not high_job["views"] and len(payloads)==3
    monkeypatch.delenv("MESHY_API_KEY")
    assert client.post("/api/repair/versions/"+ids[1]+"/confirm",json={"scope":"整栋外观"}).status_code==503
    assert client.get(base+"/effect.png").content==result

    report=client.get("/api/detail-photos/"+pid+"/report").json()
    records=report["parts"][0]["repairs"]
    assert records[0]["effect"]==base+"/effect.png"
    assert records[0]["jobs"][1]["glb"]==root+"/model.glb"

    # 计费请求被拒绝或回执丢失，都保留已确认图片。未知回执不得自动再付费。
    monkeypatch.setenv("MESHY_API_KEY","test-only")
    outcomes=iter([402,503,200])
    attempted=[]
    def broken(req):
        if req.method=="POST":
            attempted.append(req.content)
            return httpx.Response(next(outcomes),json={"result":"retried"})
        return httpx.Response(200,json={"id":"existing-task","status":"PENDING"})
    monkeypatch.setattr(httpx,"AsyncClient",lambda **kw:real(transport=httpx.MockTransport(broken),**kw))
    second="/api/repair/versions/"+ids[1]
    before=client.get(second+"/effect.png").content
    params={"scope":"整栋外观","retry":True}
    assert client.post(second+"/confirm",json=params).json()["state"]=="失败"
    pending=client.post(second+"/confirm",json=params).json()
    assert pending["state"]=="提交待核对" and client.get(second+"/effect.png").content==before
    assert client.post(second+"/confirm",json=params).json()==pending and len(attempted)==2
    recover="/api/repair/jobs/"+pending["id"]+"/reconcile"
    assert client.post(recover,json={"remote":"existing-task","verified":False}).status_code==422
    assert client.post(recover,json={"remote":"existing-task","verified":True}).json()["remote"]=="existing-task"
    assert len(attempted)==2


def test_review_requires_two_image_bases_for_each_comparison():
    from pydantic import ValidationError
    with pytest.raises(ValidationError):
        repair.Opinion.model_validate({"门窗数量":"2","檐口轮廓":"2","修复部位":"1"})


def test_successful_remote_download_failure_preserves_progress_and_retry(client,monkeypatch):
    monkeypatch.setenv('MESHY_API_KEY','test-key')
    with repair.archive() as db:
        db.execute("INSERT INTO repair_jobs(id,version,scope,remote,state,refs,progress) VALUES('recover','version','整栋外观','paid-task','处理中','[]',0)")
    failed=True;methods=[]
    glb=(Path(__file__).resolve().parents[2]/'frontend/public/examples/gray-house.glb').read_bytes()
    def handler(req):
        methods.append(req.method)
        if req.url.host=='assets.meshy.ai':
            if failed:raise httpx.ConnectError('private-signed-url',request=req)
            return httpx.Response(200,content=glb)
        return httpx.Response(200,json={'id':'paid-task','status':'SUCCEEDED','progress':100,'model_urls':{'glb':'https://assets.meshy.ai/result.glb'}})
    real=httpx.AsyncClient
    monkeypatch.setattr(httpx,'AsyncClient',lambda **kw:real(transport=httpx.MockTransport(handler),**kw))
    r=client.post('/api/repair/jobs/recover/sync');assert r.status_code==502
    assert 'Meshy已生成成功' in r.json()['detail'] and 'private-signed-url' not in r.text
    with repair.archive() as db:
        j=repair.item(db,'repair_jobs','recover');assert j['progress']==100 and j['remote']=='paid-task' and j['state']=='处理中' and not j['glb']
    failed=False
    result=client.post('/api/repair/jobs/recover/sync').json();assert result['state']=='已完成' and not result['error']
    assert client.get('/api/repair/jobs/recover/model.glb').content==glb
    assert set(methods)=={'GET'}

import base64
import hashlib
import io
import json
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from backend import followup, store
from backend.server import app
from backend.tests.test_detail_regions import patterned_image, register, select


@pytest.fixture
def case(tmp_path,monkeypatch):
    return make_case(tmp_path / "follow.db", monkeypatch)


def make_case(database: Path, monkeypatch):
    """Only for disposable test databases, with two generated patterns as photos."""
    monkeypatch.setattr(store, "DB", database)
    monkeypatch.setenv("MODEL_NAME","test-model")
    monkeypatch.setenv("MODEL_API_KEY","test-only-key")
    client=TestClient(app)
    a=patterned_image(128,72)
    b=patterned_image(64,96)
    root,meta=register(client,a)
    _,second=register(client,b)
    select(client,root,{"left":.25,"top":.25,"right":.75,"bottom":.75})
    # 用真实数据库中的已完成双角色结构作为补图基线。
    from backend import review_store
    run,lease=review_store.acquire(meta["photo_id"],1)
    obs={"call_id":"initial","claims":[{"id":"F1","kind":"事实","text":"有浅色竖边。"},
                                        {"id":"H1","kind":"推测","text":"表层可能剥落。"}],"limitations":["接缝不清楚。"]}
    rev={"call_id":"first-review","checks":[{"claim_id":"F1","verdict":"支持","basis":"左侧可见连续边缘。","correction":""},
         {"claim_id":"H1","verdict":"证据不足","basis":"边缘模糊。","correction":""}],"retake":"从地面换角度补拍接缝。"}
    with review_store.connect() as db:
        db.execute("UPDATE vision_surveys SET state='已完成',observer=?,reviewer=?,lease=NULL WHERE id=?",
                   (json.dumps(obs),json.dumps(rev),run["id"]))
    return client,root,root+"/regions/1/followups",a,b,second["photo_id"]


def new(case,mode="补图",v=1):
    client,_,url,*_=case
    r=client.post(url,json={"mode":mode,"base_version":v,"reason":"核对接缝"})
    assert r.status_code==200,r.text
    return url+"/"+r.json()["requests"][-1]["id"]


def form(case):
    return {"second_photo":case[-1],"second_box":{"left":.1,"top":.4,"right":.6,"bottom":.95},"match":"同一处"}


def provider(monkeypatch,style,*,bad=False):
    seen=[]
    def handle(request):
        body=json.loads(request.content)
        parts=body["messages"][1]["content"] if style=="chat" else body["input"][0]["content"]
        context=json.loads(parts[0]["text"])
        urls=[p["image_url"]["url"] if style=="chat" else p["image_url"] for p in parts[1:]]
        blobs=[base64.b64decode(u.partition(",")[2],validate=True) for u in urls]
        assert [hashlib.sha256(b).hexdigest() for b in blobs]==context["sha256"]
        seen.append((context,blobs))
        changes={item["id"]:{"clarity":"看不清" if item["id"]=="H1" else "可辨认","status":"支持",
                 "evidence":"补图下沿有一处轮廓。","judgment":"外侧轮廓清晰可见。","reason":"另一机位可见的边缘更长。"} for item in context["previous"]}
        text=json.dumps({"evidence_ref":"wrong" if bad and len(seen)==1 else context["evidence_ref"],"changes":changes,"questions":["背面是否有同样痕迹？"]})
        reply={"choices":[{"message":{"content":text}}]} if style=="chat" else {"output":[{"type":"message","content":[{"type":"output_text","text":text}]}]}
        return httpx.Response(200,json=reply)
    orig=httpx.AsyncClient
    monkeypatch.setenv("MODEL_API_STYLE",style)
    monkeypatch.setattr(httpx,"AsyncClient",lambda **kw:orig(transport=httpx.MockTransport(handle),**kw))
    return seen


@pytest.mark.parametrize("style",["chat","responses"])
def test_four_native_images_old_and_new_judgments_and_report(case,monkeypatch,style):
    client,root,url,a,b,_=case
    first=client.get(url).json()["versions"][0]
    action=new(case)
    assert client.post(root+"/regions/1/survey?fresh=true").status_code==409
    seen=provider(monkeypatch,style)
    body=form(case)
    response=client.post(action+"/submit",json=body)
    assert response.status_code==200,response.text
    history=response.json(); version=history["versions"][1]
    assert history["versions"][0]==first
    assert version["base"]==1 and version["version"]==2
    assert version["items"][0]["previous"]==first["items"][0]["judgment"]
    assert version["items"][1]["status"]=="证据不足"
    packet,blobs=seen[0]
    assert blobs[0]==a and blobs[2]==b and blobs[1]!=blobs[3]
    for idx,full in [(0,a),(1,b)]:
        expected=Image.open(io.BytesIO(full)).convert("RGB").crop(version["images"][idx]["pixels"])
        actual=Image.open(io.BytesIO(blobs[2*idx+1]))
        assert expected.tobytes()==actual.tobytes()
        assert client.get(version["images"][idx]["crop"]).status_code==200
    assert packet["previous"]==first["items"]
    assert client.post(action+"/submit",json=body).json()==history
    assert len(seen)==1 and client.get(url).json()==history
    report=client.get(root+"/report").json()["parts"][0]
    assert report["version"]==2 and len(report["supported"])==1 and len(report["open"])==2 and len(report["images"])==2
    assert client.get(action+"/calls").json()[0]["request"]["input"]["sha256"]==version["image_sha256"]


@pytest.mark.parametrize("match",["不同处","无法确认"])
def test_confirmation_required_and_nonmatch_never_updates(case,monkeypatch,match):
    client,root,url,*_=case
    seen=provider(monkeypatch,"chat")
    action=new(case)
    body=form(case)
    for invalid in [body|{"match":None},body|{"second_box":None},body|{"second_photo":root.split("/")[-1]}]:
        assert client.post(action+"/submit",json=invalid).status_code==422
    result=client.post(action+"/submit",json=body|{"match":match}).json()
    assert result["requests"][-1]["state"]=="未合并"
    assert len(result["versions"])==1 and not seen
    assert client.get(root+"/report").json()["parts"][0]["version"]==1


def test_correction_is_immutable_and_becomes_next_primary(case,monkeypatch):
    client,root,url,*_=case
    seen=provider(monkeypatch,"chat")
    action=new(case,"纠正选区")
    original=client.get(url).json()["versions"][0]
    revised={"left":.1,"top":.05,"right":.5,"bottom":.55}
    v2=client.post(action+"/submit",json={"original_box":revised}).json()["versions"][1]
    assert v2["images"][0]["photo_id"]==v2["images"][1]["photo_id"]
    assert v2["primary"]["box"]==revised and original["primary"]["box"]!=revised
    assert seen[0][1][0]==seen[0][1][2] and seen[0][1][1]!=seen[0][1][3]
    assert client.post(action+"/submit",json={"original_box":original["primary"]["box"]}).status_code==409
    action=new(case,v=2)
    versions=client.post(action+"/submit",json=form(case)).json()["versions"]
    assert versions[0]==original and versions[1]==v2 and versions[2]["images"][0]==v2["primary"]


def test_failure_retry_and_stale_version(case,monkeypatch):
    client,root,url,*_=case
    seen=provider(monkeypatch,"chat",bad=True)
    action=new(case)
    body=form(case)
    result=client.post(action+"/submit",json=body).json()
    assert result["requests"][-1]["state"]=="失败" and len(result["versions"])==1
    assert client.post(action+"/submit",json=body).json()["versions"][-1]["version"]==2
    assert [a["state"] for a in client.get(action+"/calls").json()]==["失败","成功"]
    assert len(seen)==2
    assert client.post(url,json={"mode":"补图","base_version":1,"reason":"旧页面"}).status_code==409


def test_cancelled_request_and_foreign_card(case):
    client,root,url,*_=case
    req=new(case)
    assert client.post(req+"/cancel").json()["requests"][-1]["state"]=="已取消"
    assert client.post(req+"/submit",json=form(case)).status_code==409
    assert client.get(req.replace("/regions/1/","/regions/999/")+"/calls").status_code==404


def test_failure_while_running_preserves_attempt_and_rejects_double_submit(case,monkeypatch):
    client,root,url,*_=case
    req=new(case)
    async def timed_out(*args,**kwargs):
        assert client.post(req+"/submit",json=form(case)).status_code==409
        raise TimeoutError()
    monkeypatch.setattr(followup.HTTPModel,"describe_image",timed_out)
    result=client.post(req+"/submit",json=form(case)).json()
    assert len(result["versions"])==1 and "超时" in result["requests"][0]["error"]
    assert len(client.get(req+"/calls").json())==1


def test_causal_certainty_is_not_a_supported_photo_finding(case):
    client,root,url,*_=case
    new(case)
    with followup.database() as db:
        prior=followup.history(db,root.rsplit("/",1)[1],1)["versions"][0]
        prior["items"][0]["judgment"]="由雨水侵蚀而形成灰色痕迹。"
        db.execute("UPDATE followup_versions SET data=?",(json.dumps(prior),))
    part=client.get(root+"/report").json()["parts"][0]
    assert not part["supported"] and any("待核实" in term for term in part["open"])

def test_targeted_retake_preserves_other_claims(case,monkeypatch):
    client,_,url,*_=case
    assert client.post(url,json={"mode":"补图","reason":"核对模糊接缝","base_version":1,"target_claim_id":"missing"}).status_code==409
    assert client.post(url,json={"mode":"补图","reason":"核对模糊接缝","base_version":1,"target_claim_id":"F1"}).status_code==409
    archive=client.post(url,json={"mode":"补图","reason":"核对模糊接缝","base_version":1,"target_claim_id":"H1"}).json()
    target=archive["requests"][-1]
    assert target["target_claim_id"]=="H1"
    seen=provider(monkeypatch,"chat")
    result=client.post(url+"/"+target["id"]+"/submit",json=form(case))
    assert result.status_code==200,result.text
    versions=result.json()["versions"]
    assert len(versions)==2
    assert [i["id"] for i in seen[0][0]["previous"]]==["H1"]
    assert len(seen[0][1])==4
    assert versions[1]["items"][0]["carried_forward"] is True
    assert versions[1]["items"][0]["judgment"]==versions[0]["items"][0]["judgment"]
    assert versions[1]["items"][1]["status"]=="证据不足"
    assert len(versions[1]["items"][1]["evidence_sources"])==2
    assert client.get(url).json()["versions"]==versions


def test_targeted_decision_sources_after_reopen(case, monkeypatch):
    build_targeted_history(case, monkeypatch)


def build_targeted_history(case, monkeypatch):
    """Exercise the same persisted, three-version history in pytest and the browser."""
    client, root, url, *_ = case
    pid = root.split("/")[-1]
    from backend.server import app as server
    provider(monkeypatch, "chat")
    project = "/api/photo-projects/" + pid
    for v in (1, 2):
        req = client.post(url, json={"mode": "补图", "reason": "核对接缝", "base_version": v,
                                     "target_claim_id": "H1"}).json()["requests"][-1]
        body = form(case)
        body["second_box"]["left"] = .1 * v
        versions = client.post(url + "/" + req["id"] + "/submit", json=body).json()["versions"]
        assert len(versions) == v + 1
        with TestClient(server) as reopened:
            assert reopened.post(project + ("/sync" if v > 1 else ""), json={}).is_success
            state = reopened.get(project).json()
            f, h = state["evidence"]
            assert f["images"] == versions[0]["images"]
            assert f["source_version"] == 1 and f["carried_forward"]
            assert h["images"] == versions[-1]["images"] and h["source_version"] == v+1
            assert not h["carried_forward"] and not state["stale"]
            from backend.photo_project import PhotoCouncil
            council = PhotoCouncil(state)
            assert council.use_tool("investigation_records", {}, "勘察员")["result"] == [f,h]
    return pid


def test_copied_evidence_keeps_old_version_and_raw_response(case,monkeypatch):
    client,_,url,*_=case
    action=new(case)
    original=client.get(url).json()["versions"][0]
    async def copied(*args,**kwargs):
        record=json.loads(kwargs["label"])
        return json.dumps({"evidence_ref":record["evidence_ref"],"changes":{
            i["id"]:{"clarity":"可辨认","status":"支持","evidence":i["evidence"],
                     "judgment":i["judgment"],"reason":"完全一致。"} for i in record["previous"]},"questions":[]})
    monkeypatch.setattr(followup.HTTPModel,"describe_image",copied)
    result=client.post(action+"/submit",json=form(case)).json()
    assert result["versions"]==[original]
    assert result["requests"][-1]["state"]=="失败"
    assert "上一版依据" in result["requests"][-1]["error"]
    attempt=client.get(action+"/calls").json()[-1]
    assert attempt["response"]["changes"]["F1"]["evidence"]==original["items"][0]["evidence"]
    assert len(attempt["request"]["input"]["sha256"])==4


@pytest.mark.parametrize(("detail", "has_clue"), [
    ("图4{paraphrase}", False),
    ("图4左边与原图一致。", False),
    ("图4中清楚一点。", False),
    ("图4左侧比之前清楚一点。", False),
    ("图4左侧有蓝色纹理，拍摄的是另一处。", True),
    ("图4右上角与图2左边的蓝色条纹一致。", False),
    ("图4右上角有一处红斑。", True),
    ("图4左侧有蓝色纹理，右侧还有另一处红斑。", True),
    ("图4左侧比原图多一条黄线。", True),
    ("图4与图2相比，左侧多一条黄线。", True),
    ("图4{paraphrase}下缘还有一道竖线。", True),
])
def test_new_clue_alone_cannot_establish_occlusion(detail, has_clue):
    fixture = Path(__file__).resolve().parents[2] / "frontend/public/examples/retake/retake-clear.json"
    call = json.loads(fixture.read_text("utf-8"))["retake_calls"][0][1]
    ctx = call["request"]["input"]
    previous = [item for item in ctx["previous"] if item["id"] == "F1"]
    old = call["response"]["changes"]["F1"]
    paraphrase = old["evidence"].replace("位于", "处在")
    assert paraphrase != old["evidence"]
    change = {**old, "evidence": detail.format(paraphrase=paraphrase)}
    # 红斑、黄线等仍算新线索，但不能据此支持「原来的灰块仍遮挡匾额」。
    assert followup.new_detail(change["evidence"], old["evidence"]) is has_clue
    raw = {"evidence_ref": ctx["evidence_ref"], "changes": {"F1": change}, "questions": []}
    items, _ = followup.validate_reply(raw, ctx["evidence_ref"], previous)
    assert items[0]["status"] == "证据不足"
    assert items[0]["evidence"] == change["evidence"]
    assert "待人工核实" in items[0]["judgment"]


@pytest.mark.parametrize(("old", "new_detail"), [
    ("左侧有一道竖线。", "图4左侧有两道竖线。"),
    ("右侧有蓝色条纹。", "图4右侧有黄色条纹。"),
])
def test_small_visible_corrections_are_not_paraphrases(old, new_detail):
    previous = [{"id": "F1", "kind": "事实", "status": "支持", "judgment": old, "evidence": old}]
    change = {"clarity": "可辨认", "status": "修正", "evidence": new_detail,
              "judgment": new_detail, "reason": "原照片部分被挡住。"}
    raw = {"evidence_ref": "fixture", "changes": {"F1": change}, "questions": []}
    items, _ = followup.validate_reply(raw, "fixture", previous)
    assert items[0]["status"] == "修正"

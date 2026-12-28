import asyncio
import base64
import hashlib
import json

import httpx
import pytest
from fastapi.testclient import TestClient
from backend import store, vision_review as review, review_store
from backend.main import app
from backend.model import ModelError
from backend.tests.test_detail_regions import patterned_image, register, select


@pytest.fixture
def scene(tmp_path,monkeypatch):
    monkeypatch.setattr(store,"DB",tmp_path/"survey.db")
    client=TestClient(app)
    photo=patterned_image(128,96)
    root,_=register(client,photo)
    card=select(client,root,{"left":.25,"top":.25,"right":.75,"bottom":.75}).json()
    return client, card, root+"/regions/1/survey", photo


def fake_provider(monkeypatch, scene, style="chat", break_review=False):
    client,card,_,photo=scene
    crop=client.get(card["crop"]).content
    seen=[]
    def handler(req):
        body=json.loads(req.content)
        if style=="chat":
            system=body["messages"][0]["content"]
            pieces=body["messages"][1]["content"]
            urls=[p["image_url"]["url"] for p in pieces[1:]]
        else:
            system=body["instructions"]
            pieces=body["input"][0]["content"]
            urls=[p["image_url"] for p in pieces[1:]]
        packet=json.loads(pieces[0]["text"])
        assert [base64.b64decode(url.split(",")[1]) for url in urls]==[photo,crop]
        assert packet["image_sha256"]==[hashlib.sha256(b).hexdigest() for b in (photo,crop)]
        assert packet["photo_id"]==card["photo_id"] and packet["region"]==card["number"]
        assert packet["pixels"]==card["pixels"]
        before=len(seen)
        seen.append(packet)
        if system.startswith("你是看图员"):
            assert "observer_opinion" not in packet
            answer={"evidence_ref":packet["evidence_ref"],"facts":["线条由左到右排列。"],"hypotheses":[],"limitations":[]}
        else:
            assert system.startswith("你是独立的复核员")
            first=packet["observer_opinion"]
            assert first["claims"]==[{"id":"F1","kind":"事实","text":"线条由左到右排列。"}]
            log=client.get(scene[2]).json()
            assert first==log["observer"] and first["call_id"]==log["calls"][0]["id"]
            assert packet["image_sha256"]==seen[0]["image_sha256"]
            answer={"evidence_ref":packet["evidence_ref"],"checks":[{"claim_id":"wrong" if break_review and before==1 else "F1",
                    "verdict":"支持","basis":"局部左缘和右缘均可见同一组轮廓。","correction":""}],"retake":"无需"}
        text=json.dumps(answer,ensure_ascii=False)
        reply={"choices":[{"message":{"content":text}}]} if style=="chat" else {"output":[{"type":"message","content":[{"type":"output_text","text":text}]}]}
        return httpx.Response(200,json=reply)
    monkeypatch.setenv("MODEL_API_STYLE",style)
    monkeypatch.setenv("MODEL_NAME","unit-test")
    monkeypatch.setenv("MODEL_API_KEY","test-only-key")
    orig=httpx.AsyncClient
    monkeypatch.setattr(httpx,"AsyncClient",lambda **kw:orig(transport=httpx.MockTransport(handler),**kw))
    return seen


@pytest.mark.parametrize("style",["responses","chat"])
def test_two_independent_native_calls_have_same_images_and_exact_handoff(scene,monkeypatch,style):
    client,card,url,_=scene
    seen=fake_provider(monkeypatch,scene,style)
    result=client.post(url).json()
    assert result["state"]=="已完成" and len(seen)==2
    assert [c["role"] for c in result["calls"]]==["看图员","复核员"]
    assert all(c["end"]>=c["start"] and c["status"]=="成功" for c in result["calls"])
    assert result["unknowns"]==["结构安全","内部腐朽情况","维修费用"]
    assert result["reviewer"]["checks"][0]["verdict"]=="支持"
    assert not result["reviewer"]["retake"]
    assert client.post(url).json()==result and len(seen)==2
    assert client.get(url.rsplit("/1/",1)[0]).json()[0]["survey"]==result


def test_review_retry_keeps_initial_statement_and_failed_call(scene,monkeypatch):
    client,card,url,_=scene
    seen=fake_provider(monkeypatch,scene,break_review=True)
    first=client.post(url).json()
    assert first["state"]=="失败" and first["observer"] and not first["reviewer"]
    second=client.post(url).json()
    assert second["state"]=="已完成" and second["observer"]==first["observer"]
    assert [c["status"] for c in second["calls"]]==["成功","失败","成功"]
    assert seen[-1]["retry_feedback"] == first["error"]
    assert len(seen)==3


def test_timeout_and_no_unearned_reviewer_output(scene,monkeypatch):
    client,card,url,_=scene
    monkeypatch.setenv("MODEL_NAME","test")
    monkeypatch.setenv("MODEL_API_KEY","test-only-key")
    async def slow(*args,**kwargs): await asyncio.sleep(2)
    monkeypatch.setattr(review.HTTPModel,"describe_image",slow)
    monkeypatch.setattr(review,"TIMEOUT",.01)
    result=client.post(url).json()
    assert result["state"]=="失败" and "超时" in result["error"]
    assert len(result["calls"])==1 and not result["reviewer"]


def test_ref_verdict_ground_limits_and_unknowns():
    ref="test/R1/ref"
    obs={"evidence_ref":ref,"facts":["窗间有红色分隔。","屋面可能为琉璃瓦。"],"hypotheses":[],"limitations":["右侧被树枝遮挡。"]}
    initial=review.validate(obs,"看图员",ref,None)
    assert initial["claims"][1]["kind"]=="推测" and initial["claims"][1]["id"]=="H1"
    checks=[{"claim_id":"F1","verdict":"修正","basis":"右侧只露出一段竖边。","correction":"可以看清一条红色竖边。"},
            {"claim_id":"H1","verdict":"证据不足","basis":"叶片遮住了接缝。","correction":""}]
    raw={"evidence_ref":ref,"checks":checks,"retake":"无需"}
    result=review.validate(raw,"复核员",ref,initial)
    assert result["retake"]==review.POSITIONS["侧移避挡"]
    for invalid in [raw|{"evidence_ref":"other"},raw|{"checks":checks[:1]},raw|{"checks":[checks[0],checks[0]]},
                    raw|{"checks":[checks[0]|{"correction":""},checks[1]]},raw|{"retake":"爬上屋顶"}]:
        with pytest.raises(ModelError): review.validate(invalid,"复核员",ref,initial)
    with pytest.raises(ModelError): review.validate(obs|{"facts":["结构安全。"]},"看图员",ref,None)


def test_duplicate_request_and_expired_lease(scene):
    client,card,url,_=scene
    first,lease=review_store.acquire(card["photo_id"],1)
    assert client.post(url).status_code==409
    with review_store.connect() as db: db.execute("UPDATE vision_surveys SET expires=0")
    recovered=client.get(url).json()
    assert recovered["state"]=="失败" and "中断" in recovered["error"]
    assert client.post(url.replace("/1/","/99/")).status_code==404

@pytest.mark.parametrize('recover',[True,False])
def test_initial_shape_repair_is_bounded_and_audited(scene,monkeypatch,recover):
    client,card,url,_=scene
    packets=[]
    class Model:
        name='format-fixture';style='chat'
        async def describe_image(self,*args,**kw):
            p=json.loads(kw['label']);packets.append(p)
            if 'observer_opinion' in p:
                return json.dumps({'evidence_ref':p['evidence_ref'],'checks':[{'claim_id':'F1','verdict':'支持','basis':'图二左侧边界清楚可见。','correction':''}],'retake':'无需'})
            return json.dumps({'evidence_ref':p['evidence_ref'],'facts':['边缘连续。'],'hypotheses':[],'limitations':[] if recover and len(packets)>1 else ['看不清。']*4})
    monkeypatch.setattr(review,'HTTPModel',lambda **kw:Model())
    result=client.post(url).json()
    assert result['calls'][0]['response']['limitations']==['看不清。']*4
    assert 'limitations' in result['calls'][0]['error']
    assert packets[1]['format_repair'] and packets[1]['image_sha256']==packets[0]['image_sha256']
    assert result['state']==('已完成' if recover else '失败')
    assert len(packets)==(3 if recover else 2)
    assert bool(result['reviewer'])==recover

"""验证坐标契约、双图传输及重复操作。"""
import base64
import hashlib
import io
import json
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient
from PIL import Image, ImageOps

from backend import store
from backend.main import app


@pytest.fixture
def client(tmp_path,monkeypatch):
    monkeypatch.setattr(store,"DB",tmp_path/"details.db")
    return TestClient(app)


def patterned_image(width, height, orientation=1):
    im = Image.new("RGB",(width,height))
    im.putdata([((x*7)%256,(y*9)%256,(x+y)%256) for y in range(height) for x in range(width)])
    buf = io.BytesIO()
    exif = Image.Exif()
    exif[274] = orientation
    im.save(buf,"JPEG",quality=96,exif=exif)
    return buf.getvalue()


def register(client, data):
    root = "/api/detail-photos/" + hashlib.sha256(data).hexdigest()
    response = client.put(root,content=data,headers={"Content-Type":"image/jpeg"})
    assert response.status_code == 200, response.text
    return root, response.json()


def select(client,root,box,key=None,name="屋檐"):
    return client.post(root+"/regions",json={"key":str(key or uuid4()),"name":name,"box":box})


@pytest.mark.parametrize("size,orientation",[((230,110),1),((110,230),1),((230,110),6),((230,110),8),((230,110),2)])
def test_crop_pixel_exact_in_display_orientation(client,size,orientation):
    data = patterned_image(*size,orientation)
    root, info = register(client,data)
    display = ImageOps.exif_transpose(Image.open(io.BytesIO(data))).convert("RGB")
    w,h = display.size
    assert (info["width"],info["height"]) == display.size
    expected_box = (13,21,w-7,h-11)
    box = dict(zip(("left","top","right","bottom"),(13/w,21/h,(w-7)/w,(h-11)/h)))
    card = select(client,root,box).json()
    assert card["pixels"] == list(expected_box)
    assert card["box"] == box
    cropped = Image.open(io.BytesIO(client.get(card["crop"]).content))
    expected = display.crop(expected_box)
    assert cropped.size == expected.size
    assert cropped.tobytes() == expected.tobytes()
    assert client.get(root+"/original").content == data
    assert client.get(root+"/regions").json() == [card]


def test_normalized_bounds_and_idempotent_registration(client):
    data = patterned_image(100,100)
    root,_ = register(client,data)
    box={"left":0,"top":0,"right":.4,"bottom":.5}
    key=uuid4()
    a=select(client,root,box,key).json()
    assert select(client,root,box,key).json()==a
    assert select(client,root,box,key,"另一处").status_code==409
    for invalid in [box|{"bottom":1.1},box|{"left":-.01},box|{"left":.4},box|{"right":.001}]:
        assert select(client,root,invalid).status_code==422
    assert client.put(root,content=patterned_image(50,50),headers={"Content-Type":"image/jpeg"}).status_code==409
    assert client.get(root+"/regions").json()==[a]


@pytest.mark.parametrize("style",["chat","responses"])
def test_observer_gets_full_photo_then_true_crop(client,monkeypatch,style):
    data = patterned_image(64,48)
    root,_=register(client,data)
    card=select(client,root,{"left":.25,"top":.25,"right":.75,"bottom":1}).json()
    crop=client.get(card["crop"]).content
    calls=[]
    def receive(request):
        packet=json.loads(request.content)
        parts = packet["input"][0]["content"] if style=="responses" else packet["messages"][1]["content"]
        urls=[p["image_url"] if style=="responses" else p["image_url"]["url"] for p in parts[1:]]
        assert [base64.b64decode(url.split(",",1)[1]) for url in urls]==[data,crop]
        assert "屋檐" in parts[0]["text"]
        calls.append(True)
        text=json.dumps({"visible":"测试现象","uncertain":"测试边界"})
        body={"choices":[{"message":{"content":text}}]} if style=="chat" else {"output":[{"type":"message","content":[{"type":"output_text","text":text}]}]}
        return httpx.Response(200,json=body)
    monkeypatch.setenv("MODEL_API_KEY","test-key")
    monkeypatch.setenv("MODEL_NAME","test-model")
    monkeypatch.setenv("MODEL_API_STYLE",style)
    original=httpx.AsyncClient
    monkeypatch.setattr(httpx,"AsyncClient",lambda **kw:original(transport=httpx.MockTransport(receive),**kw))
    observed=client.post(root+"/regions/1/observe").json()
    assert observed["status"]=="complete"
    assert observed["notes"]["visible"]=="测试现象"
    assert client.post(root+"/regions/1/observe").json()==observed
    assert calls==[True]


def test_no_key_retains_named_card_and_real_crop(client):
    root,_=register(client,patterned_image(64,48))
    card=select(client,root,{"left":.25,"top":.25,"right":.75,"bottom":1}).json()
    failed=client.post(root+"/regions/1/observe").json()
    assert failed["status"]=="failed" and failed["notes"] is None
    assert "MODEL_API_KEY" in failed["error"]
    assert client.get(card["thumbnail"]).headers["content-type"]=="image/png"
    assert client.get(root+"/regions").json()==[failed]


def test_retry_does_not_erase_example_provenance(client):
    from backend.detail_regions import connection
    root,info=register(client,patterned_image(80,60))
    select(client,root,{"left":0,"top":0,"right":.5,"bottom":.5})
    notes={"visible":"示范可见现象","uncertain":"示范边界","source":"conversation_example"}
    with connection() as db:
        db.execute("UPDATE detail_regions SET status='example',notes=? WHERE photo=?",(json.dumps(notes),info["photo_id"]))
    result=client.post(root+"/regions/1/observe").json()
    assert result["status"] == "example" and result["notes"] == notes
    assert "MODEL_API_KEY" in result["error"]


def test_card_visibility_isolated_idempotent_and_preserves_crop(client):
    a,_=register(client,patterned_image(90,70))
    b,_=register(client,patterned_image(95,75))
    box={'left':0.1,'top':0.1,'right':0.8,'bottom':0.8}
    ca=select(client,a,box).json();cb=select(client,b,box).json()
    original=client.get(ca['crop']).content
    payload={'numbers':[ca['number']],'hidden':True}
    for _ in range(2):assert client.put(a+'/region-visibility',json=payload).status_code==200
    assert client.get(a+'/regions').json()[0]['hidden']
    assert not client.get(b+'/regions').json()[0].get('hidden')
    assert client.get(ca['crop']).content==original
    assert client.put(a+'/region-visibility',json={'numbers':[1,999],'hidden':False}).status_code==404
    assert client.get(a+'/regions').json()[0]['hidden']
    assert client.put(a+'/region-visibility',json=payload|{'hidden':False}).status_code==200
    assert client.get(a+'/regions').json()==[ca]

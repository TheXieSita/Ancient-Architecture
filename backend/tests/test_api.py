import json
import pytest
from fastapi.testclient import TestClient
from backend import store
from backend.main import app

@pytest.fixture
def client(tmp_path,monkeypatch):
    monkeypatch.setattr(store,"DB",tmp_path/"api.db")
    return TestClient(app)

def test_complete_api_route_and_demo(client):
    s=client.post("/api/sessions").json()
    sid=s["id"]
    for i,aid in enumerate(["protect","survey","roof","timber_repair","wall"]):
        result=client.post(f"/api/sessions/{sid}/demo")
        assert result.status_code==200
        r=client.post(f"/api/sessions/{sid}/actions",json={"key":"request-"+str(i),"revision":i,"action_id":aid})
        assert r.status_code==200
    assert r.json()["state"]["acceptance"]["passed"]
    assert len(client.get(f"/api/sessions/{sid}/export").json()["consultations"])==5

def test_hidden_boundaries_and_parameters(client):
    sid=client.post("/api/sessions").json()["id"]
    r=client.get(f"/api/sessions/{sid}/workbench")
    payload=json.dumps(r.json(),ensure_ascii=False)
    assert "private_investigation" not in payload
    assert "2 件局部受损" not in payload
    assert "替换已确认受损的 2 件" not in payload
    assert "e-survey" not in payload
    assert client.post(f"/api/sessions/{sid}/preview",json={"action_ids":["bad"]}).status_code==409
    assert client.post(f"/api/sessions/{sid}/actions",json={"key":"invalid-1","revision":0,"action_id":"timber_repair"}).status_code==409
    assert client.post(f"/api/sessions/{sid}/constraint",json={"key":"invalid-2","revision":0,"reserve":1.5}).status_code==422

def test_uncovered_demo_fails_explicitly(client):
    sid=client.post("/api/sessions").json()["id"]
    client.post(f"/api/sessions/{sid}/actions",json={"key":"request-a","revision":0,"action_id":"survey"})
    result=client.post(f"/api/sessions/{sid}/demo")
    assert result.status_code==409 and "未覆盖" in result.json()["detail"]

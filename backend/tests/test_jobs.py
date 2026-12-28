import asyncio
import pytest
from backend import store, jobs
from backend.engine import initial

@pytest.fixture(autouse=True)
def db(tmp_path,monkeypatch):
    monkeypatch.setattr(store,"DB",tmp_path/"jobs.db")
    jobs.init_jobs()
    jobs.TASKS.clear()

def job_for(s):
    return {"id":"job-test","sid":s["id"],"revision":0,"record_index":0,"status":"running",
            "partial":{"opinions":[{"role":"勘察员","findings":["信息待确认"]}],"tools":[]}}

def test_restart_preserves_partial_and_no_duplicate():
    s=store.create();job=job_for(s);jobs.save_job(job)
    jobs.init_jobs();jobs.init_jobs()
    j=jobs.get_job(job["id"])
    assert j["status"]=="error" and "重启" in j["error"]
    saved=store.get(s["id"])["consultations"]
    assert len(saved)==1 and len(saved[0]["opinions"])==1
    assert saved[0]["record_index"]==0

def test_cancel_preserves_state_and_active_lookup(monkeypatch):
    class SlowCouncil:
        def __init__(self,*args,**kwargs):
            self.opinions=[];self.tools=[];self.calls=0;self.rounds=1
        async def run(self): await asyncio.sleep(5)
    monkeypatch.setattr(jobs,"Council",SlowCouncil)
    s=store.create();job=job_for(s);jobs.save_job(job)
    assert jobs.active_job(s["id"])["id"]==job["id"]
    async def check():
        task=asyncio.create_task(jobs.work(job,s["state"]))
        await asyncio.sleep(0)
        task.cancel()
        await task
    asyncio.run(check())
    assert jobs.get_job(job["id"])["status"]=="cancelled"
    assert jobs.active_job(s["id"]) is None
    assert store.get(s["id"])["state"]==initial()

def test_background_route_persists_actual_council(monkeypatch):
    import time
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from backend.agents import Council
    from backend.tests.test_agents import FakeModel
    monkeypatch.setattr(jobs,"HTTPModel",lambda:None)
    monkeypatch.setattr(jobs,"Council",lambda state,progress:Council(state,FakeModel,progress))
    app=FastAPI()
    jobs.register(app)
    s=store.create()
    with TestClient(app) as client:
        response=client.post("/api/sessions/"+s["id"]+"/consultations")
        assert response.status_code==200
        jid=response.json()["id"]
        for _ in range(100):
            job=client.get("/api/consultations/"+jid).json()
            if job["status"]=="done": break
            time.sleep(.01)
        assert job["status"]=="done"
        assert len(job["result"]["opinions"])==4
        assert len(store.get(s["id"])["consultations"])==1
        assert client.get("/api/sessions/"+s["id"]+"/consultations/active").json() is None

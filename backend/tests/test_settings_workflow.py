import asyncio
from backend import settings, store
from backend.repair_preview import archive
from backend.server import app
from fastapi.testclient import TestClient


def test_submitted_council_and_its_background_task_share_the_initial_config():
    async def simulate():
        proceed=asyncio.Event()
        async def other_role():
            await proceed.wait()
            return settings.settings()["MODEL_NAME"]
        async def endpoint(scope,receive,send):
            nonlocal task
            task=asyncio.create_task(other_role())
        task=None
        settings.ENV_FILE.write_text("MODEL_NAME=first\n",encoding="utf8")
        await settings.ModelTaskSettings(endpoint)({"type":"http","method":"POST","path":"/api/sessions/test/consultations"},None,None)
        settings.ENV_FILE.write_text("MODEL_NAME=second\n",encoding="utf8")
        proceed.set()
        assert await task=="first"
        assert settings.settings()["MODEL_NAME"]=="second"
    asyncio.run(simulate())


def test_mesh_key_rotation_waits_for_existing_job(tmp_path,monkeypatch):
    monkeypatch.setattr(store,"DB",tmp_path/"jobs.db")
    monkeypatch.delenv("MESHY_API_KEY",raising=False)
    settings.ENV_FILE.write_text("MESHY_API_KEY=unit-old\n",encoding="utf8")
    with archive() as db:
        db.execute("INSERT INTO repair_jobs (id,state) VALUES ('unit-task','处理中')")
    client=TestClient(app,base_url="http://localhost")
    params=dict(headers={"x-workbench-settings":"1"},json={"group":"三维生成","provider":"Meshy","key":"unit-new"})
    assert client.put("/api/provider-settings",**params).status_code==409
    assert settings.settings()["MESHY_API_KEY"]=="unit-old"
    with archive() as db:
        db.execute("UPDATE repair_jobs SET state='已完成'")
    assert client.put("/api/provider-settings",**params).is_success
    assert settings.settings()["MESHY_API_KEY"]=="unit-new"

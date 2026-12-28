"""Use disposable visitor stores and a synthetic council only."""
import asyncio
from threading import Event
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from backend import jobs, store
from backend.public_server import app, COOKIE
from backend.settings import visitor_file


@pytest.fixture
def tenants(monkeypatch, tmp_path):
    monkeypatch.setenv("GUJIAN_VISITOR_SETTINGS_DIR", str(tmp_path))
    monkeypatch.setenv("GUJIAN_VISITOR_SECRET", uuid4().hex)
    monkeypatch.setattr(store, "DB", tmp_path / "unused-local.db")
    monkeypatch.setattr(jobs, "TASKS", {})
    with TestClient(app, base_url="https://test.invalid") as alice, TestClient(app, base_url="https://test.invalid") as bob:
        yield alice, bob
    assert not store.DB.exists()
    assert not jobs.TASKS


def _seed(client, folder, jid, status):
    sid = client.post("/api/sessions", json={}).json()["id"]
    visitor = client.cookies[COOKIE].split(".")[0]
    token = visitor_file.set(folder / (visitor + ".env"))
    try:
        jobs.save_job(dict(id=jid, sid=sid, status=status, revision=0, record_index=0,
                           partial={"opinions": [{"role": "勘察员", "findings": ["待确认"]}]}))
    finally:
        visitor_file.reset(token)
    return sid


@pytest.mark.parametrize("lookup", ["active", "status", "cancel"])
def test_interrupted_job_recovered_per_visitor_once(tenants, tmp_path, lookup):
    alice, bob = tenants
    sid = _seed(alice, tmp_path, "same-id", "running")
    other = _seed(bob, tmp_path, "same-id", "queued")
    active = f"/api/sessions/{sid}/consultations/active"
    job = "/api/consultations/same-id"
    if lookup == "active":
        assert alice.get(active).json() is None
    elif lookup == "cancel":
        assert alice.post(job + "/cancel").json()["status"] == "error"
    else:
        assert alice.get(job).json()["status"] == "error"
    assert alice.get(active).json() is None
    assert "重启" in alice.get(job).json()["error"]
    history = alice.get(f"/api/sessions/{sid}/export").json()["consultations"]
    assert len(history) == 1 and history[0]["opinions"][0]["findings"] == ["待确认"]
    assert bob.get(f"/api/sessions/{other}/export").json()["consultations"] == []
    assert bob.get(job).json()["sid"] == other


def test_recovered_session_can_restart_without_disturbing_live_task(tenants, monkeypatch, tmp_path):
    alice, bob = tenants
    sid = _seed(alice, tmp_path, "old", "queued")
    ready = Event()

    class WaitingCouncil:
        def __init__(self, state, progress):
            self.opinions, self.tools = [], []
            self.calls, self.rounds = 0, 1
            self.progress = progress

        async def run(self):
            self.progress(progress="本地模拟等待")
            ready.set()
            await asyncio.Event().wait()

    monkeypatch.setattr(jobs, "HTTPModel", lambda: None)
    monkeypatch.setattr(jobs, "Council", WaitingCouncil)
    endpoint = f"/api/sessions/{sid}/consultations"
    current = alice.post(endpoint, json={}).json()
    assert current["id"] != "old" and ready.wait(3)
    status = "/api/consultations/" + current["id"]
    _seed(bob, tmp_path, current["id"], "queued")
    assert bob.post(status + "/cancel").json()["status"] == "error"
    assert alice.get(status).json()["status"] == "running"
    assert alice.get(endpoint + "/active").json()["id"] == current["id"]
    assert alice.post(endpoint, json={}).json()["id"] == current["id"]
    assert alice.post(status + "/cancel").json()["status"] == "cancelled"
    assert alice.get(endpoint + "/active").json() is None

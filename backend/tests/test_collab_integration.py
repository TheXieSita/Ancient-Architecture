"""The local web entry must preserve the archive and isolate project capabilities."""
from pathlib import Path

from fastapi.testclient import TestClient
import pytest

from backend import detail_regions, followup, settings, store
from backend.collab import evidence
from backend.collab.api import BASE
from backend.collab.ledger import Ledger
from backend.collab.server import archive_guard, create_app


def test_main_session_does_not_seed_or_replace_workbench(monkeypatch, tmp_path):
    db, env, root = tmp_path / "main.db", tmp_path / ".env", tmp_path / "center"
    monkeypatch.setattr(store, "DB", db)
    monkeypatch.setattr(settings, "ENV_FILE", env)
    with pytest.raises(ValueError, match="禁止"):
        create_app(root, integrated=True)
    app = create_app(root, 18636, seed=False, legacy=False, worker=False, integrated=True)
    assert store.DB == db and settings.ENV_FILE == env

    @app.get("/api/health")
    def health():
        return {"alive": True}

    with TestClient(app, base_url="http://127.0.0.1:18636", client=("127.0.0.1", 51000)) as client:
        assert client.get("/api/health").json()["alive"]
        assert client.get(BASE + "/instance").json()["integrated"]
        assert client.get(BASE + "/projects").status_code == 401
        assert client.get(BASE + "/instance", headers={"Host": "other.example"}).status_code == 403
        assert client.get(BASE + "/guide").status_code == 401
        assert not db.exists() and not (root / "archive.sqlite3").exists()
        code = (root / "pair.txt").read_text("ascii")
        paired = client.post(BASE + "/pair", json={"code": code}, headers={"X-Agent-UI": "1"})
        assert paired.status_code == 200 and "Path=/api/agent" in paired.headers["set-cookie"]
        guide = client.get(BASE + "/guide")
        assert guide.status_code == 200 and "AGENTS.md" in guide.headers["content-disposition"]
        assert guide.content.decode("utf-8") == (evidence.ROOT / "AGENTS.md").read_bytes().decode("utf-8-sig")
        assert client.get(BASE + "/projects").json() == []
        blob = (evidence.ROOT / "frontend/public/examples/qinian/near.jpg").read_bytes()
        pid = evidence.sha(blob)
        detail_regions.save_photo(pid, blob, "image/jpeg")
        assert [p["id"] for p in client.get(BASE + "/projects").json()] == [pid]
        grant = client.post(f"{BASE}/p/{pid}/grants", headers={"X-Agent-UI": "1"},
                            json=dict(label="scope", minutes=3, scopes=["read", "tasks", "models"])).json()
        headers = {"Authorization": "Bearer " + grant["token"]}
        assert client.get("/api/health", headers=headers).status_code == 403
        def unexpected(*args):
            pytest.fail("reading MCP context must not maintain other projects or load prompts")
        monkeypatch.setattr(followup, "expire", unexpected)
        monkeypatch.setattr(followup, "report_models", unexpected)
        def tool(name, **data):
            response = client.post(BASE + "/tool/" + name, headers=headers, json=data)
            assert response.status_code == 200, response.text
            return response.json()
        assert tool("project_context")["project"]["id"] == pid
        app.state.pool.db.approval = lambda draft: "private provider endpoint"
        task = tool("create_task", key="private-approval", draft={"title": "测试"}, run=True)
        assert task["status"] == "approval" and "private" not in task["approval"]
        assert "private" not in tool("get_task", task_id=task["id"])["approval"]
        assert "private" not in tool("list_tasks")["tasks"][0]["approval"]
        assert "private" in client.get(f"{BASE}/p/{pid}/state").json()["tasks"][0]["approval"]


def test_archive_lock_covers_other_ports_and_queue_roots(tmp_path):
    db = tmp_path / "archive.db"
    one, two = (Ledger(tmp_path / sub, lambda _: None) for sub in ("a", "b"))
    with archive_guard(one, db, True):
        with pytest.raises(OSError), archive_guard(two, db, True):
            pytest.fail("second server should be blocked before recovery")
    with archive_guard(two, db, True):
        pass


def test_cannot_reuse_grants_with_different_database_or_mode(tmp_path):
    ledger = Ledger(tmp_path / "center", lambda _: None)
    db = tmp_path / "a.db"
    with archive_guard(ledger, db, True):
        pass
    for database, integrated in ((tmp_path / "b.db", True), (db, False)):
        with pytest.raises(RuntimeError, match="绑定"), archive_guard(ledger, database, integrated):
            pytest.fail("must not reuse the previous project's ledger")
    with archive_guard(ledger, Path(db), True):
        pass


def test_paired_workbench_keeps_static_pages_public_and_protects_legacy_api(monkeypatch, tmp_path):
    monkeypatch.setattr(store, "DB", tmp_path / "preview.db")
    monkeypatch.setattr(settings, "ENV_FILE", tmp_path / "blank.env")
    root = tmp_path / "preview"
    app = create_app(root, 18637, seed=False, legacy=False, worker=False, integrated=True, pair_workbench=True)
    writes = []

    @app.get("/")
    def home():
        return {"public": True}

    @app.get("/api/archives")
    def archives():
        return {"local": True}

    @app.post("/api/observations")
    def observe():
        writes.append(True)
        return {"accepted": True}

    with TestClient(app, base_url="http://127.0.0.1:18637", client=("127.0.0.1", 51001)) as client:
        assert client.get("/").json() == {"public": True}
        info = client.get(BASE + "/instance").json()
        assert info["integrated"] and info["pair_workbench"] and info["workbench_locked"]
        assert client.get("/api/archives").status_code == 401
        assert client.post("/api/observations").status_code == 401
        ui = {"X-Agent-UI": "1"}
        code = (root / "pair.txt").read_text("ascii")
        paired = client.post(BASE + "/pair", json={"code": code}, headers=ui)
        assert paired.status_code == 200 and "Path=/api;" in paired.headers["set-cookie"]
        assert not client.get(BASE + "/instance").json()["workbench_locked"]
        assert client.post(BASE + "/pair", json={"code": code}, headers=ui).status_code == 401
        assert client.get("/api/archives").json() == {"local": True}
        assert client.get(BASE + "/projects").json() == []
        assert client.get("/api/archives", headers={"Authorization": "Bearer other"}).status_code == 403
        assert client.post("/api/observations", headers={"Origin": "http://127.0.0.1:1234"}).status_code == 403
        assert not writes
        assert client.post("/api/observations", headers={"Origin": "http://127.0.0.1:18637"}).status_code == 200
        assert writes == [True]
        client.cookies.clear()
        assert client.get(BASE + "/instance").json()["workbench_locked"]
        assert client.get("/api/archives").status_code == 401

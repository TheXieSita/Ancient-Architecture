"""Desktop window authentication and MCP grants must remain independent."""
import secrets

from fastapi.testclient import TestClient
import pytest

from backend import detail_regions, settings, store
from backend.collab import evidence
from backend.collab.api import BASE
from backend.collab.server import create_app
from clients.backend_entry import install_desktop_guard


@pytest.fixture
def desktop(monkeypatch, tmp_path):
    root = tmp_path / "agent-center"
    monkeypatch.setattr(store, "DB", tmp_path / "game.db")
    monkeypatch.setattr(settings, "ENV_FILE", tmp_path / ".env")
    app = create_app(root, 18448, seed=False, integrated=True, worker=False, legacy=False)
    token = secrets.token_urlsafe(32)
    install_desktop_guard(app, 18448, token)

    @app.get("/api/client-info")
    def info():
        return {"ok": True}

    with TestClient(app, base_url="http://127.0.0.1:18448", client=("127.0.0.1", 50600)) as session:
        yield root, session, {"X-Gujian-Local": token, "X-Agent-UI": "1"}


def test_service_token_confined_to_desktop_window(desktop):
    root, client, headers = desktop
    for path in ["/", "/api/client-info", BASE + "/projects", BASE + "/instance"]:
        assert client.get(path).status_code == 403
    assert client.get("/api/client-info", headers=headers).status_code == 200
    assert client.get("/api/client-info", headers={**headers, "Host": "127.0.0.1:8000"}).status_code == 403
    assert client.get("/api/client-info", headers={**headers, "Origin": "http://127.0.0.1:8000"}).status_code == 403
    assert client.get(BASE + "/projects", headers=headers).status_code == 401
    pair = {"code": (root / "pair.txt").read_text("ascii")}
    assert client.post(BASE + "/pair", json=pair).status_code == 403
    assert client.post(BASE + "/pair", json=pair, headers=headers).status_code == 200
    assert client.post(BASE + "/pair", json=pair, headers=headers).status_code == 401
    assert client.get(BASE + "/projects", headers=headers).json() == []
    assert client.get(BASE + "/projects").status_code == 403
    assert client.get(BASE + "/guide", headers=headers).status_code == 200


def test_desktop_external_grant_never_becomes_desktop_access(desktop):
    root, client, headers = desktop
    pair = {"code": (root / "pair.txt").read_text("ascii")}
    assert client.post(BASE + "/pair", json=pair, headers=headers).status_code == 200
    blob = (evidence.ROOT / "frontend/public/examples/qinian/near.jpg").read_bytes()
    pid = evidence.sha(blob)
    detail_regions.save_photo(pid, blob, "image/jpeg")
    endpoint = f"{BASE}/p/{pid}/grants"
    grant = client.post(endpoint, headers=headers, json={
        "label": "本机只读测试", "minutes": 5, "scopes": ["read"],
    }).json()
    project = {"Authorization": "Bearer " + grant["token"]}
    tool = BASE + "/tool/project_context"
    assert client.post(tool, json={}, headers=project).json()["project"]["id"] == pid
    assert client.post(tool, json={}, headers={**project, "Origin": "http://127.0.0.1:18448"}).status_code == 403
    assert client.post(BASE + "/tool/read_photo", json={}, headers=project).status_code == 403
    assert client.get("/api/client-info", headers=project).status_code == 403
    assert client.get(BASE + "/projects", headers=project).status_code == 403
    assert client.post(endpoint, json={}, headers=project).status_code == 403
    assert client.post(endpoint + "/" + grant["id"] + "/revoke", headers=headers).status_code == 200
    assert client.post(tool, json={}, headers=project).status_code == 401

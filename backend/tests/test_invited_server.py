"""只用临时目录、假密钥和进程内 ASGI 请求。"""
import base64
from collections import deque
import hashlib
import re

import pytest
from fastapi.testclient import TestClient

from backend import jobs, invited_server as invited, public_server, settings, store
from backend.model import HTTPModel

HOST = "192.0.2.13:8443"
ORIGIN = "https://" + HOST
CODE = "a0" * 32
SECRET = "fake-visitor-secret-" * 2
CONFIG = """MODEL_API_KEY=fake-invited-text-key
MODEL_BASE_URL=https://example.invalid/v1
MODEL_NAME=invited-model
VISION_MODEL_NAME=invited-vision
EDIT_API_KEY=fake-edit-key
EDIT_BASE_URL=https://edit.invalid/v1
MODEL3D_PROVIDER=Tripo
TRIPO_API_KEY=fake-tripo-key
GAME_DB=unused
GUJIAN_OTHER=hidden
"""
ENTER = "/invited/enter"
STATUS = "/api/provider-settings"
HEADERS = {"Origin": ORIGIN, "Content-Type": "text/plain"}


@pytest.fixture
def client(monkeypatch, tmp_path):
    model_path = tmp_path / "invited.env"
    model_path.write_text(CONFIG, encoding="utf-8")
    settings.ENV_FILE.write_text("VISION_API_KEY=fake-local-key\nMODEL_NAME=local", encoding="utf-8")
    monkeypatch.setenv("MODEL_API_KEY", "fake-process-key")
    monkeypatch.setenv("MESHY_API_KEY", "fake-process-meshy-key")
    monkeypatch.setenv("GUJIAN_INVITED_HOST", HOST)
    monkeypatch.setenv("GUJIAN_INVITED_ACCESS", CODE)
    monkeypatch.setenv("GUJIAN_INVITED_CONFIG", str(model_path))
    monkeypatch.setenv("GUJIAN_VISITOR_SECRET", SECRET)
    monkeypatch.setenv("GUJIAN_VISITOR_SETTINGS_DIR", str(tmp_path / "visitors"))
    monkeypatch.setattr(store, "DB", tmp_path / "must-stay-unused.db")
    monkeypatch.setattr(invited, "_ENTRIES", deque())
    monkeypatch.setattr(invited, "_ACTIONS", deque())
    monkeypatch.setattr(public_server, "starts", deque())
    with TestClient(invited.app, base_url=ORIGIN) as web:
        yield web
    invited._read_models.cache_clear()
    assert settings.invited_config.get() is None
    assert not store.DB.exists()


def enter(client, code=CODE):
    return client.post(ENTER, headers=HEADERS, content=code)


def test_fragment_entry_is_private_and_inert_until_authorized(client, tmp_path):
    for path in ["/", "/api/sessions", "/api/health", STATUS, "/index.html", "/invited?secret=wrong"]:
        reply = client.get(path)
        assert reply.status_code == 403 and "set-cookie" not in reply.headers
        assert "no-store" in reply.headers["cache-control"]
    assert client.get("http://" + HOST + "/invited").status_code == 403
    assert client.get("/invited", headers={"host": "other.invalid"}).status_code == 403
    page = client.get("/invited", headers={"sec-fetch-site": "cross-site", "sec-fetch-dest": "document"})
    assert page.status_code == 200 and CODE not in page.text
    script = re.search(r"<script>(.*?)</script>", page.text, re.S)[1]
    assert script.index("replaceState") < script.index("fetch(") < script.index("location.replace")
    digest = base64.b64encode(hashlib.sha256(script.encode()).digest()).decode()
    assert "'sha256-" + digest + "'" in page.headers["content-security-policy"]
    assert page.headers["referrer-policy"] == "no-referrer"
    assert "no-store" in page.headers["cache-control"] and "set-cookie" not in page.headers
    assert enter(client, "b" * 64).status_code == 403
    assert enter(client, "c" * 65).status_code == 413
    for updates in [{"Origin": "null"}, {"Origin": "https://else.invalid"},
                    {"Host": "else.invalid"}, {"Sec-Fetch-Site": "cross-site"},
                    {"Content-Type": "application/json"}]:
        assert client.post(ENTER, headers=HEADERS | updates, content=CODE).status_code == 403
    assert client.post(ENTER, headers={"Content-Type": "text/plain"}, content=CODE).status_code == 403
    assert not client.cookies and not (tmp_path / "visitors").exists()


def test_cookie_binding_expiry_and_rotation(client, monkeypatch):
    now = 1800000000
    monkeypatch.setattr(invited, "time", lambda: now)
    ok = enter(client)
    assert ok.status_code == 204 and not ok.content
    raw = ok.headers["set-cookie"]
    assert all(part in raw for part in ("__Host-", "Path=/", "Secure", "HttpOnly", "SameSite=lax", "Max-Age=604800"))
    assert CODE not in raw and SECRET not in raw and "Domain=" not in raw
    assert client.get("/api/health").json() == {"status": "正常"}
    for headers in [{"host": "else.invalid"}, {"origin": "https://else.invalid"},
                    {"sec-fetch-site": "cross-site"}, {"sec-fetch-dest": "iframe"}]:
        assert client.get(STATUS, headers=headers).status_code == 403
    cookie = client.cookies[invited.COOKIE]
    client.cookies.clear()
    client.cookies.set(invited.COOKIE, cookie[:-1] + ("0" if cookie[-1] != "0" else "1"))
    assert client.get(STATUS).status_code == 403
    client.cookies.clear()
    assert enter(client).status_code == 204
    now += invited.LIFETIME
    assert client.get(STATUS).status_code == 403
    assert enter(client).status_code == 204
    monkeypatch.setenv("GUJIAN_INVITED_ACCESS", "f" * 64)
    assert client.get(STATUS).status_code == 403
    assert enter(client).status_code == 403
    assert enter(client, "f" * 64).status_code == 204
    assert client.get(STATUS).status_code == 200


def test_models_read_only_no_process_fallback_or_public_inheritance(client, monkeypatch, tmp_path):
    assert enter(client).status_code == 204
    reply = client.get(STATUS)
    assert reply.status_code == 200 and "no-store" in reply.headers["cache-control"]
    assert "fake-" not in reply.text and "unused" not in reply.text
    assert reply.json()["文字会商"]["model"] == "invited-model"
    assert reply.json()["视觉复核"]["configured"] is False
    assert client.get("/api/repair/edit-service").json()["configured"]
    assert client.get("/api/repair/model-service").json() == {
        "service": "Tripo", "configured": {"Meshy": False, "Tripo": True}}
    headers = {"Origin": ORIGIN, "X-Workbench-Settings": "1"}
    for path in [STATUS, STATUS + "/", STATUS + "/probe", "/api/proxy", "/api/agent/tool",
                 "/api/sessions/x/consultations/local", "/api/repair/jobs/x/reconcile"]:
        reply = client.put(path, json={"base_url": "https://else.invalid", "key": "fake-new"}, headers=headers)
        assert reply.status_code == 403 and "fake-" not in reply.text
    for path in ["/api/repair/edit-service/probe", "/api/agent/instance", "/api/archives",
                 "/api/client-download/windows", "/api/repair/jobs/x/candidates", "/api/docs"]:
        assert client.get(path).status_code == 403
    assert (tmp_path / "invited.env").read_text("utf-8") == CONFIG
    assert not list((tmp_path / "visitors").glob("*.env"))
    assert client.post("/api/sessions").status_code == 403
    sid = client.post("/api/sessions", headers=headers).json()["id"]

    def fake_enqueue(session):
        model = HTTPModel(vision=True)
        assert model.name == "invited-vision" and model.key == "fake-invited-text-key"
        assert model.base == "https://example.invalid/v1"
        assert not {"GAME_DB", "GUJIAN_OTHER", "MESHY_API_KEY"} & settings.settings().keys()
        with pytest.raises(TypeError):
            settings.settings()["MODEL_NAME"] = "changed"
        return {"status": "accepted"}

    monkeypatch.setattr(jobs, "_enqueue", fake_enqueue)
    result = client.post(f"/api/sessions/{sid}/consultations", headers=headers)
    assert result.json() == {"status": "accepted"}
    with TestClient(public_server.app, base_url=ORIGIN) as other:
        assert not other.get(STATUS).json()["文字会商"]["configured"]
        assert not any(other.get("/api/repair/model-service").json()["configured"].values())
    assert settings.settings()["MODEL_NAME"] == "local"


def test_two_inviteds_get_independent_visitor_stores(client, tmp_path):
    with TestClient(invited.app, base_url=ORIGIN) as other:
        for web in (client, other):
            assert enter(web).status_code == 204
            assert web.get("/api/sessions").json() == []
        sid = client.post("/api/sessions", headers={"Origin": ORIGIN}).json()["id"]
        assert other.get("/api/sessions").json() == []
        assert other.get("/api/sessions/" + sid).status_code == 409
        assert client.get("/api/sessions").json()[0]["id"] == sid
        assert client.cookies[public_server.COOKIE] != other.cookies[public_server.COOKIE]
        assert len(list((tmp_path / "visitors").glob("*.sqlite3"))) == 2


@pytest.mark.parametrize("url", ["http://127.0.0.1", "https://name:secret@bad.invalid",
                                 "https://bad.invalid?v=1", "https://bad.invalid#part"])
def test_bad_config_fails_closed(client, tmp_path, url):
    (tmp_path / "invited.env").write_text("MODEL_BASE_URL=" + url, "utf-8")
    reply = enter(client)
    assert reply.status_code == 503 and url not in reply.text and not client.cookies


def test_no_default_config_or_shared_secret(client, monkeypatch):
    monkeypatch.setenv("GUJIAN_VISITOR_SECRET", CODE)
    assert enter(client).status_code == 503
    monkeypatch.setenv("GUJIAN_VISITOR_SECRET", SECRET)
    monkeypatch.setenv("GUJIAN_INVITED_CONFIG", str(settings.ENV_FILE))
    assert enter(client).status_code == 503
    monkeypatch.delenv("GUJIAN_INVITED_CONFIG")
    assert enter(client).status_code == 503
    assert not client.cookies


def test_admission_and_model_limits(client, monkeypatch):
    instant = 100
    monkeypatch.setattr(invited, "monotonic", lambda: instant)
    for _ in range(40):
        assert enter(client, "0" * 64).status_code == 403
    assert enter(client).status_code == 429
    instant += 60
    assert enter(client).status_code == 204
    for _ in range(12):
        assert client.post("/api/observations", headers={"Origin": ORIGIN}, json={}).status_code == 415
    assert client.post("/api/observations", headers={"Origin": ORIGIN}, json={}).status_code == 429
    assert client.get("/api/health").status_code == 200

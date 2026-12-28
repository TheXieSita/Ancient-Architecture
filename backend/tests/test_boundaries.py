"""Only synthetic local ASGI traffic, isolated settings and stores."""
from uuid import uuid4
import httpx
import pytest
from fastapi.testclient import TestClient

from backend import settings
from backend.public_server import app as public, COOKIE
from backend.server import app
from backend.tests.test_collab_center import center, ok, MODEL, order, UI
from backend.tests.test_collab_workbench import POLL, SID, poll

BASE = "http://127.0.0.1:18362"
PATH = "/api/provider-settings"
FORM = {"provider":"自定义兼容接口", "model":"test", "group":"文字会商", "key":"fake-key"}
HEAD = {"X-Workbench-Settings":"1"}


def test_no_expansion_or_untrusted_origin(monkeypatch):
    monkeypatch.setenv("GUJIAN_SAMPLE", "test-only")
    settings.ENV_FILE.write_text('MODEL_BASE_URL=https://example.invalid/$' + '{GUJIAN_SAMPLE}', encoding="utf-8")
    with TestClient(app, base_url=BASE, client=("127.0.0.1", 50100)) as c:
        r = c.get(PATH)
        assert "test-only" not in r.text
        assert r.headers["x-frame-options"] == "DENY"
        for char in ["$", "{", "}", "'", "\\", "\n", '"']:
            assert c.put(PATH, headers=HEAD, json={**FORM, "base_url":"https://example.invalid/a"+char+"b"}).status_code == 422
        for bad in ({"origin": BASE+"0"}, {"origin": "null"}, {"sec-fetch-site":"cross-site"}, {"host":"example.invalid"}):
            assert c.get(PATH, headers=bad).status_code == 403
    assert TestClient(app, base_url=BASE, client=("192.0.2.1", 1)).get(PATH).status_code == 403


def test_public_private_stores_and_presets(monkeypatch, tmp_path):
    monkeypatch.setenv("GUJIAN_VISITOR_SETTINGS_DIR", str(tmp_path))
    monkeypatch.setenv("GUJIAN_VISITOR_SECRET", uuid4().hex)
    assert TestClient(public).get(PATH).status_code == 403
    with TestClient(public, base_url="https://demo.invalid") as alice, TestClient(public, base_url="https://demo.invalid") as bob:
        r = alice.get(PATH)
        assert "Secure" in r.headers["set-cookie"]
        assert alice.get("/api/repair/edit-service/probe").status_code == 403
        assert alice.get("/api/docs").status_code == 403
        assert alice.put(PATH, headers=HEAD, json={**FORM, "provider":"本机视觉"}).status_code == 422
        assert alice.put(PATH, headers=HEAD, json={**FORM, "base_url":"https://example.invalid"}).status_code == 422
        assert alice.put(PATH, headers=HEAD, json={**FORM, "provider":"OpenAI"}).status_code == 200
        assert alice.post("/api/sessions").is_success
        bob.cookies.set(COOKIE, alice.cookies[COOKIE].split(".")[0] + "." + "0"*64)
        assert bob.get("/api/sessions").json() == []
        assert len(alice.get("/api/sessions").json()) == 1
        assert not bob.get(PATH).json()["文字会商"]["configured"]


def test_grant_controls_only_its_own_orders(center):
    one, two = center.grant(*MODEL), center.grant(*MODEL)
    body = order(run=False)
    task = ok(center.post("tasks", body))
    for op in ("run", "cancel"):
        assert center.tool(one, "control_task", task_id=task["id"], action=op).status_code == 403
    ids = [ok(center.tool(g, "create_task", **body))["id"] for g in [one, two, one]]
    assert ids[0] == ids[2] and len(set(ids + [task["id"]])) == 3


def test_logout_and_expired_page_close(center):
    center.grant("read", "workbench")
    poll(center)
    center.db.workbenches.clear()
    ok(center.post("workbench/close", {"session_id": SID}))
    assert center.post("workbench/poll", POLL).status_code == 403
    old = center.client.cookies
    headers = {"Cookie": "; ".join(f"{k}={v}" for k,v in old.items())}
    ok(center.client.post("/api/agent/logout", headers=UI))
    assert center.client.get("/api/agent/projects", headers=headers).status_code == 401


def test_large_import_checked_before_body(center):
    reply = center.client.post("/api/agent/tool/import_glb", content=b"{}", headers={"Content-Type":"application/json"})
    assert reply.status_code == 401


def test_bounded_json_and_external_glb():
    import asyncio
    asyncio.run(_check_responses())


async def _check_responses():
    import json, struct
    from backend.http_boundary import limited_request
    from backend.repair_preview import fetch_glb
    data = json.dumps({"images":[{"uri":"external.png"}]}).encode()
    content = struct.pack("<4sIII4s", b"glTF", 2, 20+len(data), len(data), b"JSON") + data
    async with httpx.AsyncClient(transport=httpx.MockTransport(lambda r: httpx.Response(200, content=content))) as client:
        with pytest.raises(ValueError, match="自包含"):
            await fetch_glb(client, "https://files.meshy.ai/model")
        with pytest.raises(httpx.DecodingError):
            await limited_request(client, "GET", "https://example.invalid", limit=4)



def test_visitor_expiry_and_closed_frames(monkeypatch, tmp_path):
    from backend import public_server
    secret = b"test" * 8
    now = 1800000000
    monkeypatch.setattr(public_server, "time", lambda: now)
    ident, signed = public_server.visitor("", secret)
    assert public_server.visitor(signed, secret) == (ident, None)
    now += public_server.LIFETIME
    assert public_server.visitor(signed, secret)[0] != ident
    monkeypatch.setenv("GUJIAN_VISITOR_SETTINGS_DIR", str(tmp_path))
    monkeypatch.setenv("GUJIAN_VISITOR_SECRET", uuid4().hex)
    with TestClient(public, base_url="https://demo.invalid") as web:
        r = web.get("/api/client-releases")
        assert r.headers["x-frame-options"] == "DENY"
        assert "SameSite=strict" in r.headers["set-cookie"]
        assert all(not row["ready"] and not row["url"] for row in r.json()["items"])
        assert web.get("/api/client-download/windows").status_code == 403
    monkeypatch.setenv("GUJIAN_MOBILE_EMBED", "1")
    with TestClient(public, base_url="https://demo.invalid") as mobile:
        r = mobile.get("/", headers={"sec-fetch-dest": "iframe"})
        assert "frame-ancestors https://gujian-native.invalid;" in r.headers["content-security-policy"]
        assert "Partitioned" in r.headers["set-cookie"] and "SameSite=none" in r.headers["set-cookie"]


def test_diagnostics_do_not_run_for_visitors(tmp_path, monkeypatch):
    from backend import repair_preview, settings
    monkeypatch.setattr(repair_preview, "endpoint_ip", lambda *a: pytest.fail("public DNS diagnostic"))
    tok = settings.visitor_file.set(tmp_path / "isolated.env")
    try:
        with pytest.raises(repair_preview.HTTPException) as err:
            repair_preview.edit_probe()
        assert err.value.status_code == 403
        assert "example" not in repair_preview.edit_failure(httpx.ConnectError("test"), {"EDIT_BASE_URL":"https://example.invalid"})
    finally:
        settings.visitor_file.reset(tok)


def test_unrelated_root_is_untouched(tmp_path, monkeypatch):
    from backend.collab.ledger import Ledger
    from backend.collab import private_files
    (tmp_path / "user.txt").write_text("preserve", encoding="utf-8")
    monkeypatch.setattr(private_files, "restrict", lambda p: pytest.fail("must not modify permissions"))
    with pytest.raises(ValueError, match="空目录"):
        Ledger(tmp_path, None)
    assert [f.name for f in tmp_path.iterdir()] == ["user.txt"]


def test_private_ledger_with_launcher_log(tmp_path):
    from backend.collab.ledger import Ledger
    (tmp_path / "server.log").touch()
    first = Ledger(tmp_path, None)
    assert first.root == Ledger(tmp_path, None).root

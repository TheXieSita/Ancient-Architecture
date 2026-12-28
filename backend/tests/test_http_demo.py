"""匿名 HTTP 入口。所有浏览器请求都在进程内执行，上游只用 MockTransport。"""
import base64
import hashlib
import io
import json
import os
from pathlib import Path
from time import sleep

import httpx
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from backend import http_demo as demo, jobs, public_server, settings, store
from backend.tests.test_agents import FakeModel
from backend.tests import test_invited_server as invited_tests
from backend.tests.test_invited_server import client as invited_client  # noqa: F401 — pytest fixture

HOST = "127.0.0.1:8765"
ORIGIN = "http://" + HOST
WRITE = {"Origin": ORIGIN}
PNG = {**WRITE, "Content-Type": "image/png"}
STATUS = "/api/provider-settings"
GROUPS = ("文字会商", "视觉复核", "图片编辑", "三维生成")
TEXT = "https://127.0.0.1:9101/v1"
VISION = "https://127.0.0.1:9102/v1"
QUESTION = {"scene": "听雨轩", "history": [{"role": "user", "content": "怎么看梁架？"}]}


def configure(monkeypatch, **values):
    for name, value in values.items():
        monkeypatch.setenv("GUJIAN_HTTP_" + name, value)


@pytest.fixture
def upstream(monkeypatch):
    original = httpx.AsyncClient

    def install(handler):
        monkeypatch.setattr(httpx, "AsyncClient", lambda **kwargs: original(
            transport=httpx.MockTransport(handler), trust_env=False, **kwargs))

    install(lambda _: pytest.fail("未声明的上游请求"))
    return install


@pytest.fixture
def client(monkeypatch, tmp_path, upstream):
    for name in tuple(os.environ):
        if name.startswith("GUJIAN_HTTP_"):
            monkeypatch.delenv(name)
    configure(monkeypatch, HOST=HOST, DATA_DIR=str(tmp_path), VISITOR_SECRET="!" * 32)
    monkeypatch.setattr(store, "DB", tmp_path / "unused.db")
    monkeypatch.setattr(jobs, "TASKS", {})
    monkeypatch.setattr(demo, "INDEX", Path(__file__).resolve().parents[2] / "frontend/index.html")
    # 每个用例独享限流窗口，同一用例中的浏览器共享同一入口。
    with TestClient(demo.HTTPDemo(), base_url=ORIGIN, follow_redirects=False) as web:
        yield web
    assert settings.http_demo_config.get() is None
    assert settings.visitor_file.get() is None
    assert not jobs.TASKS
    assert not store.DB.exists()
    assert not list(tmp_path.rglob("*.env"))


@pytest.fixture
def photo():
    buf = io.BytesIO()
    Image.new("RGB", (16, 12), "green").save(buf, "PNG")
    return buf.getvalue()


def test_status_matches_edit_policy_and_manual_3d_choice(client, monkeypatch):
    configure(monkeypatch, EDIT_API_KEY="mock", EDIT_MODEL_NAME="gpt-image-1",
              MODEL3D_PROVIDER="Meshy", TRIPO_API_KEY="mock")
    status = client.get(STATUS).json()
    assert status["图片编辑"] == {"configured": False}
    assert status["三维生成"] == {"configured": True}
    assert client.get("/api/repair/model-service").json()["service"] == "Meshy"


@pytest.mark.parametrize("entry", ["client", "invited_client"])
def test_edit_then_adopt_and_generate_3d(request, entry, upstream, monkeypatch):
    web = request.getfixturevalue(entry)
    if entry == "invited_client":
        assert invited_tests.enter(web).status_code == 204
        headers = {"Origin": invited_tests.ORIGIN}
    else:
        configure(monkeypatch, EDIT_API_KEY="mock", TRIPO_API_KEY="mock",
                  MODEL3D_PROVIDER="Tripo", EDIT_MODEL_NAME="mock-edit")
        headers = WRITE

    sample = Path(__file__).resolve().parents[2] / "frontend/public/examples/gray-house.glb"
    steps = []

    def provider(req):
        if req.url.path.endswith("/images/edits"):
            if entry == "client":
                assert b"mock-edit" in req.content
            buf = io.BytesIO()
            Image.new("RGB", (1024, 1024), "red").save(buf, "PNG")
            steps.append("edit")
            return httpx.Response(200, json={"data": [{"b64_json": base64.b64encode(buf.getvalue()).decode()}]})
        if req.url.path.endswith("/files"):
            steps.append("input")
            data = {"file_token": "mock-input"}
        elif "/generation/" in req.url.path:
            steps.append("create")
            data = {"task_id": "mock-id"}
        elif req.url.path.endswith("/tasks/mock-id"):
            steps.append("query")
            data = {"task_id": "mock-id", "status": "success",
                    "output": {"model_url": "https://cdn.tripo3d.ai/model.glb"}}
        elif req.url.path == "/model.glb":
            steps.append("glb")
            return httpx.Response(200, content=sample.read_bytes())
        else:
            pytest.fail("未声明的模拟请求")
        return httpx.Response(200, json={"code": 0, "data": data})

    upstream(provider)
    status = web.get(STATUS).json()
    assert all(status[name]["configured"] for name in ("图片编辑", "三维生成"))
    source = io.BytesIO()
    Image.new("RGB", (160, 96), "green").save(source, "PNG")
    photo = source.getvalue()
    pid = hashlib.sha256(photo).hexdigest()
    path = "/api/detail-photos/" + pid
    assert web.put(path, content=photo, headers={**headers, "Content-Type": "image/png"}).is_success
    box = dict(left=0, top=0, right=1, bottom=1)
    region = {"box": box, "name": "屋檐", "key": "12345678-1234-4123-8123-123456789abc"}
    assert web.post(path + "/regions", json=region, headers=headers).is_success
    quote = web.get("/api/repair/edit-service").json()["quote"]
    versions = "/api/repair/photos/" + pid + "/1/versions"
    created = web.post(versions, headers=headers, json={"box": box, "prompt": "模拟补瓦", "confirmed_quote": quote})
    assert created.is_success
    base = "/api/repair/versions/" + created.json()["id"]
    assert web.get(base + "/effect.png").is_success
    params = {"scope": "整栋外观", "service": "Tripo"}
    assert web.post(base + "/confirm", json=params, headers=headers).status_code == 409
    assert web.post(base + "/adopt", headers=headers).is_success
    assert web.post(base + "/input-preview", headers=headers, json=params).json()["configured"]
    job = web.post(base + "/confirm", headers=headers, json=params).json()
    root = "/api/repair/jobs/" + job["id"]
    assert web.post(root + "/sync", headers=headers).json()["state"] == "已完成"
    assert web.get(root + "/model.glb").content == sample.read_bytes()
    assert steps == ["edit", "input", "create", "query", "glb"]


def test_direct_entry_sets_only_anonymous_cookie(client):
    page = client.get("/", headers={"Sec-Fetch-Site": "cross-site", "Sec-Fetch-Dest": "document"})
    assert page.status_code == 200 and "location" not in page.headers
    assert page.text.count('name="gujian-http-demo" content="1"') == 1
    assert 'name="gujian-http-demo" content="0"' not in page.text
    assert "no-store" in page.headers["cache-control"]
    assert "frame-ancestors 'none'" in page.headers["content-security-policy"]
    assert page.headers["referrer-policy"] == "no-referrer"
    assert list(client.cookies) == [demo.COOKIE]
    cookie = page.headers["set-cookie"]
    assert all(part in cookie for part in ("Path=/", "HttpOnly", "SameSite=lax", "Max-Age="))
    assert all(part not in cookie for part in ("Domain=", "Secure"))
    assert client.get("/index.html").text == page.text
    assert client.get("/api/health").json() == {"status": "正常"}


@pytest.mark.parametrize("markers", [0, 2])
def test_old_or_ambiguous_build_fails_closed(client, tmp_path, monkeypatch, markers):
    index = tmp_path / "index.html"
    index.write_text("<html>" + '<meta name="gujian-http-demo" content="0"/>' * markers + "</html>", "utf-8")
    monkeypatch.setattr(demo, "INDEX", index)
    for path in ("/", "/index.html"):
        reply = client.get(path)
        assert reply.status_code == 503 and "<html>" not in reply.text
    assert not client.cookies


def test_host_origin_and_body_limits(client, monkeypatch):
    assert client.get("https://" + HOST + "/").status_code == 403
    for headers in ({"Host": "127.0.0.1:8766"}, [("Host", HOST)] * 2, {"Sec-Fetch-Dest": "iframe"}):
        assert client.get("/", headers=headers).status_code == 403
    for headers in ({"Origin": "null"}, {"Origin": "http://127.0.0.1:8766"},
                    {"Sec-Fetch-Site": "same-site"}, {"Sec-Fetch-Site": "cross-site"},
                    [("Origin", ORIGIN)] * 2, [("Sec-Fetch-Site", "same-origin")] * 2):
        assert client.get(STATUS, headers=headers).status_code == 403
        assert client.post("/api/sessions", headers=headers).status_code == 403
    assert client.post("/api/sessions").status_code == 403
    assert client.delete("/api/sessions", headers=WRITE).status_code == 403
    for headers in ({"Content-Length": str(demo.MAX_BODY + 1)}, {"Transfer-Encoding": "chunked"}):
        assert client.post("/api/sessions", headers=WRITE | headers).status_code == 413
    monkeypatch.delenv("GUJIAN_HTTP_HOST")
    assert client.get("/").status_code == 403
    assert not client.cookies


def test_restricted_routes_never_reach_workbench(client):
    for path in ("/index.html/", "/other.HTML/", "/invited", "/docs", "/redoc", "/openapi.json",
                 "/api/docs", "/api/archives",
                 "/api/admin", "/api/agent/instance", "/api/client-download/windows",
                 "/api/client-releases", "/api/proxy", "/api/repair/edit-service/probe",
                 "/api/repair/jobs/x/candidates", "/api/provider-settings/"):
        assert client.get(path).status_code == 403, path
    for path in ("/invited/enter", "/api/sessions/x/consultations/local", "/api/detail-photos/crop-read",
                 "/api/repair/jobs/x/reconcile", "/api/provider-settings/probe", "/api/agent/tool"):
        assert client.post(path, headers=WRITE, json={}).status_code == 403, path
    assert not client.cookies


def test_sessions_photos_and_regions_are_private_to_a_visitor(client, photo, tmp_path):
    path = "/api/detail-photos/" + hashlib.sha256(photo).hexdigest()
    sid = client.post("/api/sessions", headers=WRITE).json()["id"]
    assert client.put(path, content=photo, headers=PNG).status_code == 200
    selection = {"key": "00000000-0000-0000-0000-000000000001", "name": "选区",
                 "box": {"left": 0.1, "top": 0.1, "right": 0.9, "bottom": 0.9}}
    region = client.post(path + "/regions", headers=WRITE, json=selection).json()
    assert region["number"] == 1
    with TestClient(client.app, base_url=ORIGIN) as other:
        assert other.get("/api/sessions").json() == []
        assert other.get("/api/sessions/" + sid).status_code == 409
        assert other.get(path + "/original").status_code == 404
        assert other.get(region["crop"]).status_code == 404
        assert other.put(path, content=photo, headers=PNG).status_code == 200
        assert other.get(path + "/regions").json() == []
    assert client.get("/api/sessions").json()[0]["id"] == sid
    assert client.get(path + "/original").content == photo
    assert client.get(path + "/regions").json()[0]["name"] == "选区"
    assert len(list((tmp_path / "http-visitors").glob("*.sqlite3"))) == 2


@pytest.mark.parametrize("change", ["expired", "modified", "rotated"])
def test_invalid_cookie_starts_an_empty_visitor(client, monkeypatch, change):
    now = 1800000000
    monkeypatch.setattr(public_server, "time", lambda: now)
    sid = client.post("/api/sessions", headers=WRITE).json()["id"]
    assert client.get("/api/sessions/" + sid).status_code == 200
    if change == "expired":
        now += public_server.LIFETIME
    elif change == "modified":
        raw = client.cookies[demo.COOKIE]
        client.cookies.clear()
        client.cookies.set(demo.COOKIE, raw[:-1] + ("0" if raw[-1] != "0" else "1"),
                           domain="127.0.0.1", path="/")
    else:
        configure(monkeypatch, VISITOR_SECRET="?" * 32)
    fresh = client.get("/api/sessions")
    assert fresh.json() == [] and "set-cookie" in fresh.headers
    assert client.get("/api/sessions/" + sid).status_code == 409


def test_no_default_or_inherited_models(client, monkeypatch, photo):
    other = dict(MODEL_NAME="other", MODEL_API_KEY="unused", VISION_API_KEY="unused",
                 EDIT_API_KEY="unused", MESHY_API_KEY="unused")
    for name, value in other.items():
        monkeypatch.setenv(name, value)
    monkeypatch.setattr(settings, "dotenv_values", lambda *a, **kw: pytest.fail("演示入口读取了配置文件"))
    empty = {name: {"configured": False} for name in GROUPS}
    assert client.get(STATUS).json() == empty
    token = settings.invited_config.set(other)
    try:
        assert client.get(STATUS).json() == empty
        sid = client.post("/api/sessions", headers=WRITE).json()["id"]
        assert client.post(f"/api/sessions/{sid}/consultations", headers=WRITE).status_code == 409
        assert client.post("/api/observations", headers=PNG, content=photo).status_code == 503
    finally:
        settings.invited_config.reset(token)


def test_read_only_status_does_not_echo_model_configuration(client, monkeypatch):
    configure(monkeypatch, MODEL_NAME="internal-text", MODEL_BASE_URL=TEXT, MODEL_API_KEY="mock-text",
              EDIT_API_KEY="mock-edit", EDIT_BASE_URL=TEXT, EDIT_MODEL_NAME="internal-editor",
              MODEL3D_PROVIDER="Tripo", TRIPO_API_KEY="mock-3d")
    # 同一服务可沿用文字模型，切换地址后必须另配视觉服务。
    reply = client.get(STATUS)
    assert reply.status_code == 200 and "no-store" in reply.headers["cache-control"]
    assert reply.json() == {name: {"configured": True} for name in GROUPS}
    configure(monkeypatch, VISION_BASE_URL=VISION)
    assert client.get(STATUS).json()["视觉复核"] == {"configured": False}
    edit = client.get("/api/repair/edit-service")
    assert edit.json()["configured"] and edit.json()["quote"]
    assert all(value not in edit.text for value in ("127.0.0.1", "internal-editor", "mock-edit"))
    for path in (STATUS, STATUS + "/", STATUS + "/probe"):
        reply = client.put(path, json={"model": "overwritten"}, headers={**WRITE, "X-Workbench-Settings": "1"})
        assert reply.status_code == 403 and "overwritten" not in reply.text
    assert client.get(STATUS).json()["文字会商"] == {"configured": True}


def test_real_text_and_vision_clients_use_only_http_demo_models(client, photo, monkeypatch, upstream):
    configure(monkeypatch, MODEL_NAME="internal-text", MODEL_BASE_URL=TEXT, MODEL_API_KEY="mock-text",
              MODEL_API_STYLE="chat", VISION_MODEL_NAME="internal-vision", VISION_BASE_URL=VISION,
              VISION_API_KEY="mock-vision", VISION_API_STYLE="responses")
    observation = {"visible": "绿色", "details": "测试色块", "uncertain": "无实景判断"}
    calls = []

    def provider(request):
        calls.append(request.url.path)
        body = json.loads(request.content)
        assert request.method == "POST"
        if str(request.url) == TEXT + "/chat/completions":
            assert body["model"] == "internal-text" and body["stream"]
            assert body["messages"][-1] == QUESTION["history"][0]
            if request.headers["authorization"] != "Bearer mock-text":
                pytest.fail("文字请求使用了错误的配置")
            return httpx.Response(200, text='data: {"choices":[{"delta":{"content":"模拟回答"}}]}\n\ndata: [DONE]\n\n')
        assert str(request.url) == VISION + "/responses" and body["model"] == "internal-vision"
        if request.headers["authorization"] != "Bearer mock-vision":
            pytest.fail("看图请求使用了错误的配置")
        part = body["input"][0]["content"][1]
        assert part["image_url"] == "data:image/png;base64," + base64.b64encode(photo).decode()
        content = [{"type": "output_text", "text": json.dumps(observation)}]
        return httpx.Response(200, json={"output": [{"type": "message", "content": content}]})

    upstream(provider)
    reply = client.post("/api/lingling/chat", headers=WRITE, json=QUESTION)
    assert [json.loads(line) for line in reply.iter_lines()] == [{"text": "模拟回答"}, {"done": True}]
    assert client.post("/api/observations", headers=PNG, content=photo).json() == observation
    assert calls == ["/v1/chat/completions", "/v1/responses"]


def test_background_council_uses_isolated_model_and_store(client, monkeypatch, upstream):
    configure(monkeypatch, MODEL_NAME="internal-council", MODEL_BASE_URL=TEXT,
              MODEL_API_KEY="mock-council", MODEL_API_STYLE="responses")

    async def provider(request):
        # 只复用已有的四角色模拟回答，保留完整的 HTTPModel、会商调度和工具调用流程。
        body = json.loads(request.content)
        assert str(request.url) == TEXT + "/responses" and body["model"] == "internal-council"
        if request.headers["authorization"] != "Bearer mock-council":
            pytest.fail("后台会商使用了错误的配置")
        responder = FakeModel()
        responder.start(body["input"][0]["content"], body["input"][1]["content"])
        answer = await responder.complete(body["tools"], require_tool=body["tool_choice"] == "required")
        output = [{"type": "function_call", "call_id": call["id"], "name": call["name"],
                   "arguments": call["arguments"]} for call in answer["calls"]]
        if answer["content"]:
            output.append({"type": "message", "content": [{"type": "output_text", "text": answer["content"]}]})
        return httpx.Response(200, json={"output": output})

    upstream(provider)
    sid = client.post("/api/sessions", headers=WRITE).json()["id"]
    jid = client.post(f"/api/sessions/{sid}/consultations", headers=WRITE).json()["id"]
    path = "/api/consultations/" + jid
    for _ in range(100):
        job = client.get(path).json()
        if job["status"] not in ("running", "queued"):
            break
        sleep(0.02)
    assert job["status"] == "done" and job["result"]["model_calls"] == 5
    assert len(job["result"]["opinions"]) == 4
    with TestClient(client.app, base_url=ORIGIN) as other:
        assert other.get(path).status_code == 409


@pytest.mark.parametrize("url", ["http://127.0.0.1/v1", "https://127.0.0.1:0", "https://127.0.0.1?a=b",
                                 "https://127.0.0.1#test", "https://127.0.0.1/\n"])
def test_invalid_model_address_fails_closed(client, monkeypatch, url):
    configure(monkeypatch, MODEL_BASE_URL=url)
    reply = client.get(STATUS)
    assert reply.status_code == 503 and url not in reply.text and not client.cookies


def test_storage_requires_dedicated_configuration(client, monkeypatch, tmp_path):
    monkeypatch.setenv("GUJIAN_VISITOR_SECRET", "?" * 32)
    monkeypatch.setenv("GUJIAN_VISITOR_SETTINGS_DIR", str(tmp_path / "other"))
    monkeypatch.delenv("GUJIAN_HTTP_VISITOR_SECRET")
    assert client.get("/").status_code == 503
    configure(monkeypatch, VISITOR_SECRET="!" * 32, DATA_DIR="relative-directory")
    assert client.get("/api/sessions").status_code == 503
    assert not client.cookies and not (tmp_path / "other").exists()


def test_storage_capacity_and_active_limit(client, monkeypatch):
    monkeypatch.setattr(demo, "MAX_VISITORS", 1)
    assert client.post("/api/sessions", headers=WRITE).status_code == 200
    with TestClient(client.app, base_url=ORIGIN) as other:
        assert other.get("/api/sessions").status_code == 503
    assert len(client.get("/api/sessions").json()) == 1
    monkeypatch.setattr(demo, "MAX_ACTIVE", 0)
    assert client.get("/api/health").status_code == 429


def test_general_limit_excludes_home_and_resets_after_one_minute(client, monkeypatch):
    now = 100
    monkeypatch.setattr(demo, "monotonic", lambda: now)
    for _ in range(180):
        assert client.get(STATUS).status_code == 200
    assert client.get("/api/health").status_code == 429
    assert client.get("/").status_code == 200
    now += 60
    assert client.get("/api/health").status_code == 200


def test_model_limits_per_visitor_and_peer_do_not_block_local_reads(client, monkeypatch):
    now = 100
    monkeypatch.setattr(demo, "monotonic", lambda: now)

    def observe():
        return client.post("/api/observations", headers=WRITE, json={}).status_code

    for _ in range(2):
        for _ in range(12):
            assert observe() == 415
        assert client.post("/api/lingling/chat", headers=WRITE, json=QUESTION).status_code == 429
        assert client.post("/api/repair/jobs/x/sync", headers=WRITE).status_code == 429
        assert client.post("/api/photo-projects/x/sync", headers=WRITE).status_code == 404
        assert client.get("/api/health").status_code == 200
        client.cookies.clear()
    assert observe() == 429
    now += 60
    assert observe() == 415

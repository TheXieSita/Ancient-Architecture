"""编辑服务连接失败必须说清分层原因，且不能在已发出的请求上重复计费。"""
import hashlib
import io
import socket
from email import policy
from email.parser import BytesParser
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from backend import repair_preview as repair, store
from backend.server import app


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(store, "DB", tmp_path / "photo.db")
    monkeypatch.setenv("EDIT_API_KEY", "test-only")
    monkeypatch.setenv("EDIT_BASE_URL", "https://127.0.0.1:9/v1")
    monkeypatch.setenv("EDIT_MODEL_NAME", "gpt-image-2.6-pro")
    return TestClient(app, base_url="http://localhost")


def region(client):
    raw = repair.encode_image(Image.new("RGB", (160, 96), "gray"), "PNG")
    pid = hashlib.sha256(raw).hexdigest()
    assert client.put("/api/detail-photos/" + pid, content=raw, headers={"Content-Type": "image/png"}).is_success
    box = {"left": .5, "top": .25, "right": 1, "bottom": .75}
    assert client.post("/api/detail-photos/" + pid + "/regions",
                       json={"key": str(uuid4()), "box": box, "name": "右檐"}).is_success
    quote = client.get("/api/repair/edit-service").json()["quote"]
    return f"/api/repair/photos/{pid}/1/versions", {"confirmed_quote": quote, "box": box, "prompt": "补齐屋瓦"}, pid


def test_tls_reset_names_the_layer_and_never_reposts_a_sent_body(client, monkeypatch):
    path, body, pid = region(client)
    monkeypatch.setattr(repair, "EDIT_BACKOFF", (0, 0))
    attempts = []
    def boom(request):
        attempts.append(request)
        raise httpx.ConnectError("connect failed", request=request) from ConnectionResetError(10054, "reset by peer")
    real = httpx.AsyncClient
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kw: real(transport=httpx.MockTransport(boom), **kw))
    r = client.post(path, json=body)
    assert r.status_code == 502
    detail = r.json()["detail"]
    assert "127.0.0.1" in detail and "TLS 握手阶段被重置" in detail
    assert "不会计费" in detail and "与密钥、模型名无关" in detail
    assert len(attempts) == repair.EDIT_TRIES  # 连接阶段失败可重试，请求体没发出就不会计费
    assert client.get(f"/api/repair/photos/{pid}/1/versions").json() == []


def test_sent_request_timeout_warns_about_billing_instead_of_retrying(client, monkeypatch):
    path, body, _ = region(client)
    calls = []
    def slow(request):
        calls.append(request)
        multipart = BytesParser(policy=policy.default).parsebytes(
            ("Content-Type: " + request.headers["content-type"] + "\r\n\r\n").encode() + request.content)
        assert {"image", "mask"} <= {part.get_param("name", header="content-disposition") for part in multipart.iter_parts()}
        raise httpx.ReadTimeout("timed out", request=request)
    real = httpx.AsyncClient
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kw: real(transport=httpx.MockTransport(slow), **kw))
    r = client.post(path, json=body)
    assert r.status_code == 502 and "可能已受理并计费" in r.json()["detail"]
    assert len(calls) == 1  # 请求体已发出，绝不重发


def test_relay_error_payload_is_surfaced_instead_of_a_size_complaint(client, monkeypatch):
    path, body, _ = region(client)
    def refused(request):
        return httpx.Response(200, json={"error": "invalid model: gpt-image-2.6-pro"})
    real = httpx.AsyncClient
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kw: real(transport=httpx.MockTransport(refused), **kw))
    r = client.post(path, json=body)
    assert r.status_code == 502 and "invalid model: gpt-image-2.6-pro" in r.json()["detail"]


def test_probe_reports_the_failing_layer_without_leaking_the_key(client):
    r = client.get("/api/repair/edit-service/probe")
    assert r.status_code == 200
    data = r.json()
    assert data["host"] == "127.0.0.1" and data["port"] == 9
    assert data["layer"] == "tcp" and data["ok"] is False
    assert "TCP 连接失败" in data["detail"] and data["advice"]
    assert "test-only" not in r.text


def test_probe_uses_a_local_success_path_when_the_endpoint_answers(client, monkeypatch):
    listener = socket.socket()
    listener.bind(("127.0.0.1", 0))
    listener.listen(1)
    port = listener.getsockname()[1]
    monkeypatch.setenv("EDIT_BASE_URL", f"http://127.0.0.1:{port}/v1")

    def serve():
        # 体检会先做一次 TCP 探活，再发一次 HTTP 请求，因此要处理两次连接。
        try:
            for _ in range(2):
                conn, _ = listener.accept()
                try:
                    conn.settimeout(5)
                    if conn.recv(4096):
                        conn.sendall(b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}")
                finally:
                    conn.close()
        finally:
            listener.close()

    import threading
    thread = threading.Thread(target=serve, daemon=True)
    thread.start()
    data = client.get("/api/repair/edit-service/probe").json()
    thread.join(timeout=5)
    assert data["ok"] is True and data["http_status"] == 200 and data["layer"] == "http"

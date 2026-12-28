import json

import httpx
import pytest
from fastapi.testclient import TestClient

from backend import lingling
from backend.server import app


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setenv("MODEL_API_KEY", "test-private-key")
    monkeypatch.setenv("MODEL_NAME", "fake")
    monkeypatch.setenv("MODEL_BASE_URL", "https://example.invalid/v1")
    return TestClient(app)


question = {"scene": "听雨轩 · 斗拱", "history": [
    {"role": "user", "content": "我想看梁架"},
    {"role": "assistant", "content": "可以揭顶"},
    {"role": "user", "content": "怎么做？"},
]}


def post(client):
    r = client.post("/api/lingling/chat", json=question)
    assert r.status_code == 200
    assert "test-private-key" not in r.text
    return [json.loads(line) for line in r.iter_lines()]


@pytest.mark.parametrize("style", ["chat", "responses"])
def test_only_visible_text(client, monkeypatch, style):
    monkeypatch.setenv("MODEL_API_STYLE", style)

    def provider(request):
        payload = json.loads(request.content)
        assert request.headers["authorization"] == "Bearer test-private-key"
        messages = payload["messages" if style == "chat" else "input"]
        assert "听雨轩" in messages[0]["content"] and "灵灵" in messages[0]["content"]
        assert messages[-3:] == question["history"]
        assert payload["stream"] and "tools" not in payload
        events = (
            [{"choices": [{"delta": {"reasoning_content": "hidden"}}]},
             {"choices": [{"delta": {"content": "揭"}}]},
             {"choices": [{"delta": {"content": "顶"}}]}] if style == "chat" else
            [{"type": "response.reasoning_text.delta", "delta": "hidden"},
             {"type": "response.output_text.delta", "delta": "揭"},
             {"type": "response.output_text.delta", "delta": "顶"},
             {"type": "response.completed"}])
        return httpx.Response(200, text="".join("data: " + json.dumps(e) + "\n\n" for e in events) + "data: [DONE]\n\n")

    factory = httpx.AsyncClient
    monkeypatch.setattr(lingling.httpx, "AsyncClient", lambda **kw: factory(transport=httpx.MockTransport(provider)))
    assert post(client) == [{"text": "揭"}, {"text": "顶"}, {"done": True}]


def test_unconfigured_and_rejected_input(client, monkeypatch):
    monkeypatch.setenv("MODEL_API_KEY", "")
    assert "配置文字会商" in post(client)[0]["error"]
    for body in [
        dict(question, scene="长" * 901), dict(question, history=[]),
        dict(question, history=[{"role": "system", "content": "unexpected"}]),
        dict(question, photo="should never leave"), dict(question, history=question["history"]*4),
    ]:
        assert client.post("/api/lingling/chat", json=body).status_code == 422


@pytest.mark.parametrize("code", [401, 200])
def test_stream_failure_is_safe(client, monkeypatch, code):
    monkeypatch.setenv("MODEL_API_STYLE", "chat")
    factory = httpx.AsyncClient
    def failure(request):
        return httpx.Response(code, text='data: {"choices":[{"delta":{"content":"半句"}}]}\n\n')
    monkeypatch.setattr(lingling.httpx, "AsyncClient", lambda **kw: factory(transport=httpx.MockTransport(failure)))
    output = post(client)
    assert "error" in output[-1]
    assert len(output) == (2 if code == 200 else 1)

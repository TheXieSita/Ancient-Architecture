"""No network. Only labelled fixture traffic may reach the catalogue transport."""
from uuid import uuid4
import socket
import ssl

from fastapi.testclient import TestClient
import httpx
import pytest

from backend.server import app
from backend.public_server import app as public

PATH = "/api/provider-settings/probe"
HEAD = {"X-Workbench-Settings":"1"}
BASE = {"group":"文字会商"}


@pytest.fixture
def endpoint(monkeypatch):
    calls = []
    replies = []
    async def transport(self, request):
        calls.append(request)
        result = replies.pop(0)
        if isinstance(result, Exception):
            raise httpx.ConnectError("fixture", request=request) from result
        code, body = result
        return httpx.Response(code, json=body, headers={"location":"https://redirect.invalid/"}, request=request)
    monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", transport)
    return calls, replies


def test_probe_requires_saved_settings_local_page_and_no_body_overrides(endpoint, monkeypatch, tmp_path):
    with TestClient(app) as local:
        assert local.post(PATH, json=BASE).status_code == 403
        assert local.post(PATH, headers=HEAD, json=BASE | {"base_url":"https://other.invalid"}).status_code == 422
        assert local.post(PATH, headers=HEAD, json=BASE).json()["stage"] == "settings"
        monkeypatch.setenv("MODEL_API_KEY","fixture")
        monkeypatch.setenv("MODEL_NAME","letter")
        monkeypatch.setenv("MODEL_BASE_URL","http://example.invalid")
        assert local.post(PATH, headers=HEAD, json=BASE).json()["stage"] == "settings"
    monkeypatch.setenv("GUJIAN_VISITOR_SETTINGS_DIR", str(tmp_path))
    monkeypatch.setenv("GUJIAN_VISITOR_SECRET", uuid4().hex)
    with TestClient(public, base_url="https://demo.invalid") as visitor:
        assert visitor.post(PATH, headers=HEAD, json=BASE).status_code == 403
    assert not endpoint[0]


@pytest.mark.parametrize("group,prefix", [("文字会商","MODEL"), ("视觉复核","VISION")])
def test_catalogue_only_and_no_redirect_or_provider_text(group, prefix, endpoint, monkeypatch):
    calls, replies = endpoint
    monkeypatch.setenv(prefix+"_API_KEY","fixture-key")
    monkeypatch.setenv(prefix+"_BASE_URL","https://provider.invalid/v1")
    monkeypatch.setenv("MODEL_NAME" if prefix=="MODEL" else "VISION_MODEL_NAME","letter")
    with TestClient(app) as local:
        for fixture, stage in [
            ((302,"fixture-key"),"http"), ((401,"fixture-key"),"http"), ((403,"fixture-key"),"http"),
            ((200,{"message":"fixture-key"}),"protocol"), (socket.gaierror(),"dns"),
            (ssl.SSLError(),"tls"), ((200,{"data":[{"id":"letter"}]}),"catalogue")
        ]:
            replies.append(fixture)
            r = local.post(PATH, headers=HEAD, json={"group":group})
            assert r.status_code == 200 and r.json()["stage"] == stage
            assert "fixture-key" not in r.text
            request, = calls
            assert request.method == "GET" and str(request.url) == "https://provider.invalid/v1/models"
            assert request.headers["Authorization"] == "Bearer fixture-key" and not request.content
            calls.clear()
        assert r.json()["listed"] is True



def test_unconfigured_vision_probe_does_not_contact_text_service(endpoint, monkeypatch):
    monkeypatch.setenv("MODEL_BASE_URL","https://provider.invalid/v1")
    monkeypatch.setenv("MODEL_NAME","letter")
    monkeypatch.setenv("MODEL_API_KEY","fixture-key")
    with TestClient(app) as client:
        response = client.post(PATH, headers=HEAD, json={"group":"视觉复核"})
        assert response.json()["stage"] == "settings" and not endpoint[0]

"""The native capability probe must match the actual iframe restrictions."""
from uuid import uuid4

from fastapi.testclient import TestClient

from backend.public_server import app as public
from backend.server import app


def test_mobile_embed_requires_public_entry_and_explicit_opt_in(tmp_path, monkeypatch):
    monkeypatch.setenv("GUJIAN_VISITOR_SETTINGS_DIR", str(tmp_path))
    monkeypatch.setenv("GUJIAN_VISITOR_SECRET", uuid4().hex)
    local = TestClient(app)
    remote = TestClient(public, base_url="https://demo.invalid")
    for flag in ("0", "1"):
        monkeypatch.setenv("GUJIAN_MOBILE_EMBED", flag)
        for client in (local, remote):
            response = client.get("/api/client-info")
            supported = client is remote and flag == "1"
            assert response.status_code == 200
            assert response.json()["app"] == "gujian-workbench"
            assert response.json()["client_protocol"] == 1
            assert response.json()["mobile_embed"] is supported
            ancestor = "https://gujian-native.invalid" if supported else "'none'"
            assert f"frame-ancestors {ancestor};" in response.headers["content-security-policy"]
            assert ("x-frame-options" not in response.headers) is supported

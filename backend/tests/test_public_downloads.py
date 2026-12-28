"""只用小型模拟内容，测试真实的匿名入口和受邀入口。"""
import hashlib
import json

import pytest

from backend import invited_server, public_downloads
from backend.tests import test_invited_server as invited
from backend.tests.test_http_demo import client, upstream  # noqa: F401
from backend.tests.test_invited_server import client as invited_client  # noqa: F401

LIST = public_downloads.LIST
FILE = public_downloads.WINDOWS
BODY = b"mock windows installer for release tests"


@pytest.fixture
def release(tmp_path, monkeypatch):
    directory = tmp_path / "public-windows"
    directory.mkdir()
    exe = directory / "gujian-1.0.1-windows-x64.exe"
    exe.write_bytes(BODY)
    digest = hashlib.sha256(BODY).hexdigest()
    row = dict(platform="windows", version="1.0.1", file=exe.name, updated="2026-12-27",
               signing="未签名 · internal-note", sha256=digest, size=len(BODY), private="ignore-me")
    (directory / "manifest.json").write_text(json.dumps([row]), "utf-8")
    monkeypatch.setenv("GUJIAN_PUBLIC_RELEASE_DIR", str(directory))
    monkeypatch.setenv("GUJIAN_PUBLIC_WINDOWS_SHA256", digest)
    monkeypatch.setattr(invited_server, "_DOWNLOADS", public_downloads.PublicDownloads())
    return exe


@pytest.mark.parametrize("entry", ["client", "invited_client"])
def test_matching_installer_is_read_only_and_same_origin(request, entry, release):
    web = request.getfixturevalue(entry)
    if entry == "invited_client":
        assert web.get(LIST).status_code == web.get(FILE).status_code == 403
        assert invited.enter(web).status_code == 204
    listing = web.get(LIST)
    assert listing.status_code == 200 and "no-store" in listing.headers["cache-control"]
    assert "ignore-me" not in listing.text and "internal-note" not in listing.text
    item, android = listing.json()["items"]
    assert item["ready"] and not android["ready"] and item["version"] == "1.0.1"
    assert item["url"] == FILE and item["sha256"] == hashlib.sha256(BODY).hexdigest()
    assert bool(listing.json()["downloadPageUrl"]) == (entry == "client")
    response = web.get(item["url"])
    assert response.content == BODY
    assert "attachment" in response.headers["content-disposition"]
    assert release.name in response.headers["content-disposition"]
    assert "no-store" in response.headers["cache-control"]
    assert web.head(FILE).headers["content-length"] == str(len(BODY))
    part = web.get(FILE, headers={"Range": "bytes=0-3"})
    assert part.status_code == 206 and part.content == BODY[:4]
    assert web.get(FILE, headers={"Range": "bytes=0-1,4-5"}).status_code == 416
    for path in (LIST, FILE):
        assert web.get(path, headers={"Sec-Fetch-Site": "cross-site"}).status_code == 403
        assert web.get(path, headers={"Origin": "https://example.invalid"}).status_code == 403
        assert web.post(path, headers={"Origin": str(web.base_url).rstrip("/")}).status_code == 403
    for path in (FILE + "/", FILE + "?file=x", FILE + ".exe", "/api/client-download/android"):
        assert web.get(path).status_code == 403


@pytest.mark.parametrize("fault", ["contents", "wrong-pin", "history", "bad-json", "no-file",
                                   "wrong-name", "relative", "missing-dir", "missing-pin"])
def test_no_fallback_to_workspace_or_older_installers(client, release, monkeypatch, fault):
    manifest = release.with_name("manifest.json")
    rows = json.loads(manifest.read_text("utf-8"))
    monkeypatch.setenv("CLIENT_RELEASE_DIR", str(release.parent))
    assert client.get(LIST).json()["items"][0]["ready"]
    if fault == "contents":
        release.write_bytes(b"X" * len(BODY))
    elif fault == "wrong-pin":
        monkeypatch.setenv("GUJIAN_PUBLIC_WINDOWS_SHA256", "0" * 64)
    elif fault == "history":
        manifest.write_text(json.dumps([dict(rows[0], sha256="0" * 64), *rows]), "utf-8")
    elif fault == "bad-json":
        manifest.write_text("{", "utf-8")
    elif fault == "no-file":
        release.unlink()
    elif fault == "wrong-name":
        manifest.write_text(json.dumps([dict(rows[0], file="../" + release.name)]), "utf-8")
    elif fault == "relative":
        monkeypatch.setenv("GUJIAN_PUBLIC_RELEASE_DIR", "releases")
    else:
        monkeypatch.delenv("GUJIAN_PUBLIC_RELEASE_DIR" if fault == "missing-dir" else "GUJIAN_PUBLIC_WINDOWS_SHA256")
        assert client.get(FILE).status_code == client.get(LIST).status_code == 403
        return
    assert not client.get(LIST).json()["items"][0]["ready"]
    assert client.get(FILE).status_code == 404


def test_download_window_does_not_block_workbench(client, release, monkeypatch):
    now = 100
    monkeypatch.setattr(public_downloads, "monotonic", lambda: now)
    for _ in range(6):
        assert client.get(FILE).content == BODY
    assert client.get(FILE).status_code == 429
    assert client.get("/api/health").status_code == client.get(LIST).status_code == 200
    now += 61
    assert client.get(FILE).content == BODY

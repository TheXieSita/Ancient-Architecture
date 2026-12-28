"""Main and isolated launchers must never share a ledger or a pairing code."""
import json
from html import unescape
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import url2pathname
from scripts import browser_handoff
from unittest.mock import Mock

import pytest

from scripts import open_agent_center as launcher
from scripts import prepare_ui_examples, preview_agent_ui


def test_main_and_preview_roots_are_separate():
    assert launcher.PORT == 8000
    assert preview_agent_ui.PORT == prepare_ui_examples.PORT == 8256
    assert launcher.DATA == launcher.ROOT / "work/agent-center"
    assert preview_agent_ui.DATA == prepare_ui_examples.DATA == launcher.ROOT / "work/agent-preview"


@pytest.fixture
def checkout(monkeypatch, tmp_path):
    index = tmp_path / "frontend/dist/index.html"
    index.parent.mkdir(parents=True)
    index.write_text('<meta name="gujian-agent-ui">', encoding="utf-8")
    data = tmp_path / "work/agent-center"
    data.mkdir(parents=True)
    (data / "instance.txt").write_text("own-instance", encoding="ascii")
    monkeypatch.setattr(launcher, "ROOT", tmp_path)
    monkeypatch.setattr(launcher, "DATA", data)
    monkeypatch.setattr(launcher.subprocess, "Popen", Mock(side_effect=AssertionError("unexpected start")))
    def fake_open(uri, new):
        # Only the temporary local path may reach the browser command line.
        url = urlsplit(uri)
        assert new == 2 and url.scheme == "file" and not url.query and not url.fragment
        assert "test-only-code" not in uri
        browser.path = Path(url2pathname(url.path))
        browser.redirect = unescape(browser.path.read_text("utf-8"))
        (data / "pair.txt").write_text("rotated", encoding="ascii")
        return True
    browser = Mock(side_effect=fake_open)
    monkeypatch.setattr(browser_handoff.webbrowser, "open", browser)
    monkeypatch.setattr(browser_handoff.time, "sleep", lambda seconds: None)
    return data, browser


@pytest.mark.parametrize("args,route", [([], "?agents=1"), (["--home"], "?agents=1&home=1"),
                                         (["--start"], None), (["--check"], None)])
def test_open_local_service(checkout, monkeypatch, capsys, args, route):
    data, browser = checkout
    monkeypatch.setattr(launcher.sys, "argv", ["launcher", *args])
    monkeypatch.setattr(launcher, "running", lambda: True)
    if route:
        (data / "pair.txt").write_text("test-only-code", encoding="ascii")
    launcher.main()
    if route:
        browser.assert_called_once()
        assert f"http://127.0.0.1:8000/{route}#pair=test-only-code" in browser.redirect
        assert not browser.path.exists()
    else:
        browser.assert_not_called()
    assert "test-only-code" not in capsys.readouterr().out


def test_check_does_not_start_service(checkout, monkeypatch):
    _, browser = checkout
    monkeypatch.setattr(launcher.sys, "argv", ["launcher", "--check"])
    monkeypatch.setattr(launcher, "running", lambda: False)
    with pytest.raises(SystemExit, match="未启动"):
        launcher.main()
    browser.assert_not_called()


@pytest.mark.parametrize("reply", [
    b"unrelated service",
    json.dumps({"port": 8000, "integrated": True, "instance": "other-instance"}).encode(),
    json.dumps({"port": 8256, "integrated": True, "instance": "own-instance"}).encode(),
    json.dumps({"port": 8000, "integrated": False, "instance": "own-instance"}).encode(),
])
def test_wrong_service_never_gets_pairing_code(checkout, monkeypatch, reply):
    _, browser = checkout
    response = Mock(status=200)
    response.read.return_value = reply
    conn = Mock()
    conn.getresponse.return_value = response
    monkeypatch.setattr(launcher.http.client, "HTTPConnection", Mock(return_value=conn))
    monkeypatch.setattr(launcher.sys, "argv", ["launcher", "--home"])
    with pytest.raises(SystemExit, match="8000"):
        launcher.main()
    conn.close.assert_called_once()
    browser.assert_not_called()

"""An update may change the current download but must keep old installers intact."""
import json
from pathlib import Path
import runpy

import pytest

from backend import client_releases


def test_keep_previous_installers_and_reject_filename_conflicts(monkeypatch, tmp_path):
    script = Path(__file__).resolve().parents[2] / "scripts/package-client-release.py"
    register = runpy.run_path(str(script))["register"]
    directory = tmp_path / "releases"
    monkeypatch.setattr(client_releases, "directory", lambda: directory)
    first, second = tmp_path / "old.exe", tmp_path / "new.exe"
    first.write_bytes(b"installer-one")
    second.write_bytes(b"installer-two")
    old = register(directory, "windows", first, "1.0", "local")
    current = register(directory, "windows", second, "2.0", "local")
    register(directory, "windows", directory / second.name, "2.0", "local")
    assert client_releases.records() == [current, old]
    assert client_releases.releases()["items"][0]["version"] == "2.0"
    first.write_bytes(b"different")
    with pytest.raises(ValueError):
        register(directory, "windows", first, "2.1", "local")
    assert (directory / first.name).read_bytes() == b"installer-one"
    assert json.loads((directory / "manifest.json").read_text("utf-8")) == [current, old]
    assert not list(directory.glob("manifest-*.tmp"))

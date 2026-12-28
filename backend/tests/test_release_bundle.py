"""The private deployment bundle can be validated without systemd or a server."""
import hashlib
import io
from pathlib import Path
import tarfile

import pytest

from scripts.deploy.release_bundle import add_source, unpack


def test_bundle_includes_only_product_and_local_wheels(tmp_path):
    source = tmp_path / "repo"
    files = {"backend/server.py", "backend/data/scenario.json", "clients/deployment.json",
             "backend/capture_model.json", "backend/data/detail_guard.v1.json", "backend/data/hall_grid.v1.json",
             "frontend/dist/index.html", "frontend/dist/assets/test.js", "frontend/dist/assets/model.glb.br"}
    for name in files | {"backend/game.db", ".env", "work/agent/pair.txt", "backend/tests/test_cases.py",
                         "backend/private.json"}:
        path = source / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"fixture")
    wheels = tmp_path / "wheels"
    wheels.mkdir()
    wheel = "example-1.0-py3-none-any.whl"
    (wheels / wheel).write_bytes(b"test-wheel")
    archive = tmp_path / "app.tar.gz"
    digest = add_source(source, wheels, archive)
    target = tmp_path / "release"
    target.mkdir()
    with pytest.raises(ValueError, match="摘要"):
        unpack(archive, "0" * 64, target)
    assert not list(target.iterdir())
    unpack(archive, digest, target)
    assert {p.relative_to(target).as_posix() for p in target.rglob("*") if p.is_file()} == (
        files | {"wheels.lock", f"wheelhouse/{wheel}"})
    assert (target / "wheels.lock").read_text().strip() == (
        f"./wheelhouse/{wheel} --hash=sha256:" + hashlib.sha256(b"test-wheel").hexdigest())
    with pytest.raises(ValueError, match="空目录"):
        unpack(archive, digest, target)
    for name in ("backend/capture_model.json", "backend/data/detail_guard.v1.json", "backend/data/hall_grid.v1.json"):
        missing = source / name
        missing.unlink()
        with pytest.raises(ValueError, match="模型"):
            add_source(source, wheels, tmp_path / "incomplete.tar.gz")
        missing.write_bytes(b"fixture")


@pytest.mark.parametrize("path,kind", [
    ("backend/server.py", tarfile.SYMTYPE), ("backend/server.py", tarfile.LNKTYPE),
    ("frontend/dist/../other", tarfile.REGTYPE), ("frontend/dist/.env", tarfile.REGTYPE),
    ("backend/game.db", tarfile.REGTYPE), ("backend/other.txt", tarfile.REGTYPE),
    ("backend/private.json", tarfile.REGTYPE),
])
def test_unsupported_entries_never_written(tmp_path: Path, path, kind):
    archive = tmp_path / "test.tar.gz"
    target = tmp_path / "new"
    target.mkdir()
    with tarfile.open(archive, "w:gz") as archive_out:
        item = tarfile.TarInfo(path)
        item.type = kind
        archive_out.addfile(item, io.BytesIO())
    with pytest.raises(ValueError):
        unpack(archive, hashlib.sha256(archive.read_bytes()).hexdigest(), target)
    assert not list(target.iterdir())


def test_linux_installer_does_not_use_legacy_writable_inputs():
    path = Path(__file__).resolve().parents[2] / "scripts/deploy/install-linux.sh"
    source = path.read_text(encoding="utf-8")
    assert "/tmp/" not in source and 'cp "$old/' not in source
    assert "--require-hashes" in source and "as_builder .venv/bin/python" in source
    assert "GUJIAN_ENV_FILE=" in source and "ProtectSystem=strict" in source

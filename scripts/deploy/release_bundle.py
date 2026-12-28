"""Build a minimal offline workbench bundle or unpack it as a non-root user."""
from __future__ import annotations

import argparse
from hashlib import file_digest
from pathlib import Path, PurePosixPath
import re
from shutil import copyfileobj
import tarfile

MAX_FILES = 6000
MAX_BYTES = 1024 ** 3
REQUIRED = {"backend/server.py", "frontend/dist/index.html", "clients/deployment.json",
            "backend/capture_model.json", "backend/data/detail_guard.v1.json", "backend/data/hall_grid.v1.json"}


def check_name(name: str):
    parts = name.split("/")
    if (not name or len(name) > 400 or "\\" in name or ":" in name or
            any(not part or part.startswith(".") or part.strip() != part or
                any(ord(c) < 32 for c in part) for part in parts)):
        raise ValueError("不安全的文件名")
    if name == "clients/deployment.json" or name.startswith("frontend/dist/"):
        return
    if name == "backend/capture_model.json":
        return
    if parts[0] == "backend" and len(parts) == 2 and name.endswith(".py"):
        return
    if name.startswith(("backend/data/", "backend/collab/")):
        if name.endswith((".py", ".json")) and "__pycache__" not in parts:
            return
    if re.fullmatch(r"wheelhouse/[A-Za-z0-9_+.-]+\.whl", name):
        return
    raise ValueError("文件不在发布清单内")


def add_source(root: Path, wheels: Path, archive: Path):
    # Never traverse the archive DB, credentials, local work, or installers.
    paths = [(root / "clients/deployment.json", "clients/deployment.json")]
    for directory, pattern in (("backend", "*.py"), ("backend", "capture_model.json"), ("backend/collab", "*.py"),
                               ("backend/data", "*.json"), ("frontend/dist", "**/*")):
        for path in sorted((root / directory).glob(pattern)):
            if path.is_file():
                if path.resolve() != path.absolute() or not path.resolve().is_relative_to(root.resolve()):
                    raise ValueError("请移除构建产物中的链接")
                paths.append((path, path.relative_to(root).as_posix()))
    paths += [(w, "wheelhouse/" + w.name) for w in sorted(wheels.glob("*.whl"))]
    if not REQUIRED <= {n for _, n in paths} or not any(n.startswith("wheelhouse/") for _, n in paths):
        raise ValueError("缺少前端构建、后端入口、拍摄质量模型或目标平台的离线依赖")
    if len(paths) > MAX_FILES or sum(p.stat().st_size for p, _ in paths) > MAX_BYTES:
        raise ValueError("发布包过大")
    for path, name in paths:
        check_name(name)
        if path.is_symlink() or not path.is_file():
            raise ValueError("只允许普通文件")
    with tarfile.open(archive, "x:gz", dereference=True) as bundle:
        for path, name in paths:
            bundle.add(path, arcname=name, recursive=False)
    with archive.open("rb") as stream:
        return file_digest(stream, "sha256").hexdigest()


def unpack(archive: Path, digest: str, destination: Path):
    """Destination must be a new, private, empty directory. Ignore tar owner and mode."""
    if not re.fullmatch("[a-fA-F0-9]{64}", digest) or archive.is_symlink() or not archive.is_file():
        raise ValueError("需要可信的独立 SHA-256 与普通文件")
    if destination.is_symlink() or not destination.is_dir() or any(destination.iterdir()):
        raise ValueError("目标必须是新建空目录")
    files, size, lock = set(), 0, []
    with archive.open("rb") as stream:
        if file_digest(stream, "sha256").hexdigest() != digest.lower():
            raise ValueError("发布包摘要不匹配")
        stream.seek(0)
        with tarfile.open(fileobj=stream, mode="r|gz") as bundle:
            for entry in bundle:
                check_name(entry.name)
                if (entry.type not in (tarfile.REGTYPE, tarfile.AREGTYPE) or entry.sparse is not None
                        or entry.name in files or entry.size < 0):
                    raise ValueError("发布包只能包含不重复的普通文件")
                files.add(entry.name)
                size += entry.size
                if len(files) > MAX_FILES or size > MAX_BYTES:
                    raise ValueError("超出发布包容量限制")
                path = destination / PurePosixPath(entry.name)
                path.parent.mkdir(parents=True, exist_ok=True)
                with bundle.extractfile(entry) as src, path.open("xb") as dst:
                    copyfileobj(src, dst, 1024 * 256)
                if entry.name.startswith("wheelhouse/"):
                    with path.open("rb") as wheel:
                        sha = file_digest(wheel, "sha256").hexdigest()
                    lock.append(f"./{entry.name} --hash=sha256:{sha}")
    if not REQUIRED <= files or not lock:
        raise ValueError("缺少程序或离线依赖")
    # The approved hash of the whole bundle covers every wheel. Never run a bundled requirements file.
    with (destination / "wheels.lock").open("x", encoding="ascii", newline="\n") as output:
        output.write("\n".join(sorted(lock)) + "\n")


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cmds = cli.add_subparsers(dest="mode", required=True)
    build = cmds.add_parser("build")
    build.add_argument("wheelhouse", type=Path)
    build.add_argument("archive", type=Path)
    install = cmds.add_parser("unpack")
    install.add_argument("archive", type=Path)
    install.add_argument("digest")
    install.add_argument("destination", type=Path)
    args = cli.parse_args()
    if args.mode == "build":
        print(add_source(Path(__file__).resolve().parents[2], args.wheelhouse, args.archive))
    else:
        unpack(args.archive, args.digest, args.destination)


if __name__ == "__main__":
    main()

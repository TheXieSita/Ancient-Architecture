"""Register a verified local installer without overwriting a previous distribution."""
import argparse
import datetime
import hashlib
import json
from pathlib import Path
import shutil
import tempfile

RELEASES = Path(__file__).resolve().parents[1] / "releases"


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def register(root, platform, source, version, signing):
    source = source.resolve(strict=True)
    root.mkdir(exist_ok=True, parents=True)
    dest = root / source.name
    manifest = root / "manifest.json"
    rows = json.loads(manifest.read_text(encoding="utf-8")) if manifest.exists() else []
    sha = digest(source)
    for row in rows:
        if row.get("file") == dest.name and row.get("sha256") != sha:
            raise ValueError("此文件名已有其他内容，请使用新的版本号和文件名")
    if dest.is_symlink() or (dest.exists() and digest(dest) != sha):
        raise ValueError("现有安装包与新文件不同，已保留原文件")
    if not dest.exists():
        with source.open("rb") as src, dest.open("xb") as out:
            shutil.copyfileobj(src, out)
    if digest(dest) != sha:
        raise ValueError("安装文件复制校验失败，未更新清单")
    record = dict(platform=platform, file=dest.name, version=version, size=dest.stat().st_size,
                  sha256=sha, updated=datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8))).date().isoformat(),
                  signing=signing)
    # The download endpoint picks the first entry per platform. Older files stay registered.
    history = [r for r in rows if (r["platform"], r["file"]) != (platform, dest.name)]
    with tempfile.NamedTemporaryFile(dir=root, prefix="manifest-", suffix=".tmp", mode="w",
                                     encoding="utf-8", delete=False) as out:
        json.dump([record, *history], out, ensure_ascii=False, indent=2)
    Path(out.name).replace(manifest)
    return record


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("platform", choices=["windows", "android"])
    parser.add_argument("file", type=Path)
    parser.add_argument("--version", help="安装包版本，默认沿用客户端清单")
    parser.add_argument("--signing", required=True)
    args = parser.parse_args()
    version = args.version or json.loads(
        (Path(__file__).resolve().parents[1] / "clients/package.json").read_text("utf-8")
    )["version"]
    item = register(RELEASES, args.platform, args.file, version, args.signing)
    print(json.dumps(item, ensure_ascii=False))

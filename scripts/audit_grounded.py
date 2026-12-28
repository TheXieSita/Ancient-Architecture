"""在临时目录回放封存的第四版。旧表里的 current 始终指第四版。"""
from __future__ import annotations

import argparse
from hashlib import sha256
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
REPORT = "docs/handbook-grounded.json"
REPORT_SHA = "fe1bb8ccb9d165922e1f69fc5b9e3b34b8c74d829fd5a3a8eaf6a6a502789fe2"
ARCHIVE = {"backend/lingling.py": "scripts/history/handbook_v4/lingling.py",
           "scripts/audit_grounded.py": "scripts/history/handbook_v4/audit_grounded.py"}
RUNTIME = {"backend/__init__.py", "backend/model.py", "backend/engine.py", "backend/settings.py",
           "backend/http_boundary.py", "backend/data/evidence.json", "scripts/history/handbook_v2/audit_supported.py"}


def digest(name):
    return sha256((ROOT / name).read_text("utf8").encode()).hexdigest()


def sources():
    """先锁定整份历史报告，随后只使用其已核对的固定清单。"""
    raw = (ROOT / REPORT).read_text("utf8")
    if sha256(raw.encode()).hexdigest() != REPORT_SHA:
        raise ValueError("第四版封存报告已变化")
    source = json.loads(raw)["source"]
    for name, expected in source.items():
        if digest(ARCHIVE.get(name, name)) != expected:
            raise ValueError("第四版回放文件不匹配 " + name)
    return source


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dev", action="store_true", help="兼容旧命令，同样逐题核对，不保存文件")
    parser.parse_args()
    files = sources()
    with tempfile.TemporaryDirectory(prefix="gujian-v4-") as path:
        root = Path(path)
        for name in sorted({REPORT, *RUNTIME, *files}):
            dest = root / name
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(ROOT / ARCHIVE.get(name, name), dest)
        env = dict(os.environ, GAME_DB=str(root / "unused.db"), GUJIAN_ENV_FILE=str(root / "empty.env"),
                   GUJIAN_AGENT_ROOT=str(root / "agent"), CLIENT_RELEASE_DIR=str(root / "release"))
        env.pop("GUJIAN_LINGLING_VECTORS", None)
        env.pop("PYTHONPATH", None)
        print("回放第四版，current 指当时版本。第五版请运行 scripts/audit_semantic.py。", flush=True)
        subprocess.run([sys.executable, "-B", "-X", "utf8", "scripts/audit_grounded.py"],
                       cwd=root, env=env, check=True)


if __name__ == "__main__":
    if len(sys.argv) == 1:
        sys.path.insert(0, str(ROOT))
        from scripts.replay_handbook import replay
        replay(__file__)
    else:
        main()

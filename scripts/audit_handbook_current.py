"""Replay sealed first runs, then check today's endpoint without changing their scores."""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from scripts import replay_handbook as historic  # noqa: E402

REPORT = "docs/handbook-first-v15.json"
SHA = "02bdc286ba0d0687aa4836a57f43e6ee8de21653935ec2beff8704d22033a089"
ARCHIVE = ROOT / "scripts/history/handbook_v7"
CHANGED = {"backend/handbook_context.py", "scripts/audit_handbook_current.py"}


def v15():
    report = json.loads(historic.checked(ROOT / REPORT, SHA))
    with tempfile.TemporaryDirectory(prefix="gujian-first-v15-") as temp:
        folder = Path(temp)
        for name, expected in {**report["source"], REPORT: SHA}.items():
            path = folder / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(historic.checked((ARCHIVE if name in CHANGED else ROOT) / name, expected))
        env = {k: v for k, v in os.environ.items()
               if k.upper() in {"SYSTEMROOT", "PATH", "TEMP", "TMP", "TMPDIR", "WINDIR", "LANG"}}
        env.update(HOME=temp, USERPROFILE=temp, PYTHONUTF8="1", PYTHONDONTWRITEBYTECODE="1",
                   GUJIAN_ENV_FILE=str(folder / "empty.env"), GAME_DB=str(folder / "unused.db"),
                   GUJIAN_AGENT_ROOT=str(folder / "agent"), CLIENT_RELEASE_DIR=str(folder / "releases"))
        print("第十五组封存对照。以下 current 指当时的版本。", flush=True)
        subprocess.run([sys.executable, "-B", "-X", "utf8", "scripts/audit_handbook_current.py"],
                       cwd=folder, env=env, check=True)
    return report["first_v15"]["rows"]


def regression(rows):
    from scripts.audit_semantic import api, predict
    from backend import gallery_evidence, workbench_reference
    index = api.kb._index()
    if index.semantic or index.db is None:
        raise ValueError("复算要求内存 FTS5 和内置词向量")
    cards = {p.id: p for p in [*index.docs, api.lingling._SCOPE_NOTE, api.lingling._CONTROL_NOTE,
                               *workbench_reference.PASSAGES, *gallery_evidence.passages()]}
    predict(api.lingling, rows, "live", cards, {})
    before, after = ({i for i, row in enumerate(rows, 1) if api.passed(row, version)}
                     for version in ("current", "live"))
    print("当前接口按原题、原标注回归，新增资料不改答案集，不能当独立首测。")
    print(len(after), "/", len(rows), api.summary(rows, "live"))
    print("变化", sorted(after-before), "回退", sorted(before-after))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--v14", action="store_true", help="在临时目录复现第十四组首测")
    if parser.parse_args().v14:
        historic.replay(__file__)
    else:
        regression(v15())

"""Reproduce sealed handbook experiments without replacing the live V1.0 handbook.

The first V13 report pins the complete list of executable dependencies, including
the previous release's runners. We keep a copy only where a file has evolved.
All code is checked before launching the child process. No Git checkout needed.
"""
from __future__ import annotations

from contextlib import contextmanager
from hashlib import sha256
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
ARCHIVE = ROOT / "scripts/history/handbook_v5"
REPORT = "docs/handbook-first-v13.json"
REPORT_SHA = "6344a465888e94d805ecd0e0de87e8109906ae1b862fcecbc12144074e186c96"
ARCHIVED = {"backend/data/lingling.v1.json", "backend/lingling_vectors.py", "backend/lingling.py"}
RUNNERS = {"scripts/audit_" + name + ".py" for name in
           ("handbook", "answering", "supported", "grounded", "semantic")}
READER = "scripts/audit_support_reader.py"
READER_FILES = {
    READER: "0eb92fdb317bb693cff2bd04057d5a6ca3a113b6aed95a6d2af8ec0fd744329e",
    "docs/handbook-reader.json": "bc24e16c8e74da824e0a9223cfe90e818d52d4ae4ed23f8a5bd0d4ac347bb82a",
    "backend/crop_runtime.py": "cf5e323cdbc04d18a7ce007e5a7c9933e98ac5c5ad1d00b13b71e8a721beb34a",
    "backend/data/vision_runtime.v1.json": "8db9a304dfc816246634b57ae84cc745045a052ef16ae5304e4c04f8b15c6741",
}
V14_REPORT = "docs/handbook-first-v14.json"
V14_SHA = "87121100b4ef0f97040e05d31790b20b5f054d51f738559c2640752d460065b8"
V14_ARCHIVE = ROOT / "scripts/history/handbook_v6"
V14_CHANGED = {"backend/handbook_context.py", "scripts/audit_handbook_current.py"}
# Imported loaders and overlap checks. They don't participate in answer selection.
V14_DEPS = {
    "scripts/audit_answering.py": "ec73e29f8fd9a78bc2a096da37e12a7102aad011be479f96761e89f30ea629b9",
    "scripts/audit_handbook.py": "3017866b07e8366082af694c947862ee8a27252700eae8e97e43427496349c93",
    "scripts/audit_grounded.py": "41359110271518152e119c6d105c496f6b698b7c3e2448759e54d68a787c3dd7",
    "scripts/evaluate-lingling.py": "9447c65c482d7c87ecc6008c370047c223fb28f05feb938e680f0f1ec152615b",
    "scripts/lingling_diagnostic.json": "388b562d2abd38cca3be7251ee5ae96543d85ccc26d7451355be1a7ffd314c7e",
    "scripts/lingling_holdout.json": "ec035a500569838bb28a8e9b6a4aa31ba0dc5025865820f0dac52e8e94f454d4",
}
# Earlier retrieval studies predate V13. Their reports and initial ranks are also read-only.
EARLIER = {
    "docs/handbook-eval.json": "e4cb14bf4d6e40fe252d34b9fe29ef333a34012dcedbc4908ff699216ffb0f05",
    "docs/lingling-blind-v7.json": "2402bfc74cebe02dc4a2d04ab4716b59e05e6b31707e03ed5a07ab48b01f1c42",
    "docs/lingling-eval.json": "6988e72999660e6236e3a1246a69c4e945441d6709ed220d77777137066096d7",
    "scripts/lingling_baseline_a471d4a.json": "25ace757ae7d80972ec598f440359f72030838b6bcf00caff263a2ef4f56cbce",
    "scripts/lingling_v3_first.json": "c81ff49cfa344b0c7758126579db0bdb98c7c07bc6817a07f7b842a0048c0bad",
    "scripts/lingling_v4_first.json": "7559253ccc5c173f3188b0eb6ad82784f9146f6d1d564a91382b2e8acaa4884c",
    "scripts/lingling_v5_first.json": "5fe517b32cfb6316fa7ddc7296c4a6953943d58940883255c4902b9f151bc8ba",
    "scripts/lingling_v6_first.json": "321e0926d89c74662b36fdc2c4fc5c17dfd59ae191550e684e43d2da1c24540a",
}


def checked(path: Path, digest: str) -> bytes:
    data = path.read_text(encoding="utf-8").encode()
    if sha256(data).hexdigest() != digest:
        raise ValueError(f"历史复算文件已变动，停止回放 {path.relative_to(ROOT)}")
    return data


@contextmanager
def historical_tree(*, reader: bool = False, v14: bool = False):
    if v14:
        locked = json.loads(checked(ROOT / V14_REPORT, V14_SHA))["source"]
        files = {**V14_DEPS, **locked, V14_REPORT: V14_SHA}
        archive, changed = V14_ARCHIVE, V14_CHANGED
    else:
        locked = json.loads(checked(ROOT / REPORT, REPORT_SHA))["source"]
        if not (RUNNERS | ARCHIVED).issubset(locked):
            raise ValueError("封存报告缺少复算文件")
        if reader:
            locked.update(READER_FILES)
        files = {**EARLIER, **locked, REPORT: REPORT_SHA}
        archive, changed = ARCHIVE, RUNNERS | ARCHIVED | {READER}
    with tempfile.TemporaryDirectory(prefix="gujian-handbook-history-") as folder:
        root = Path(folder)
        for name, digest in files.items():
            source = archive if name in changed else ROOT
            path = root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(checked(source / name, digest))
        env = {k: v for k, v in os.environ.items()
               if k.upper() in {"SYSTEMROOT", "PATH", "TEMP", "TMP", "TMPDIR", "WINDIR", "LANG"}}
        env.update(HOME=folder, USERPROFILE=folder, PYTHONUTF8="1", PYTHONDONTWRITEBYTECODE="1",
                   GUJIAN_ENV_FILE=str(root / "empty.env"), GAME_DB=str(root / "unused.db"),
                   GUJIAN_AGENT_ROOT=str(root / "agent"), CLIENT_RELEASE_DIR=str(root / "releases"))
        yield root, env


def replay(entry: str) -> None:
    name = "scripts/" + Path(entry).name
    v14 = name == "scripts/audit_handbook_current.py"
    if name not in RUNNERS and name != READER and not v14:
        raise ValueError("未知的历史入口")
    with historical_tree(reader=name == READER, v14=v14) as (root, env):
        print("复算历史问答，使用当时的资料、排序权重与接口。结果不代表当前版本。", flush=True)
        subprocess.run([sys.executable, "-B", "-X", "utf8", name], cwd=root, env=env, check=True)

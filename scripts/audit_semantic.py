"""用两版真实本地知识路由复算第十三组。默认只读，--init 仅可创建一次。"""
from __future__ import annotations

import argparse
import importlib.util
import json
import os
from pathlib import Path
import sys
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
os.environ.pop("GUJIAN_LINGLING_VECTORS", None)
from scripts import audit_grounded as archive, audit_supported as api  # noqa: E402

TEST = "scripts/lingling_blind_v13.json"
REPORT = ROOT / "docs/handbook-first-v13.json"
LOCK = {
    TEST: "4e42d8da3398de87b1a90a992c7e970d57cff43b44a8360f711d2023df55140b",
    "backend/lingling.py": "a6bf4219ac9a9907a499ae837978467416eb21dca5875d06543889b07cbd9b7f",
    "backend/semantic_support.py": "d86bb613dca05d05fa93c962d3e11c3f53a4debfd1ae542f920cfe15a8f2d325",
}


def inputs(index):
    for path, expected in LOCK.items():
        if archive.digest(path) != expected:
            raise ValueError("封存输入有变化 " + path)
    shared = archive.sources()
    paths = {archive.ARCHIVE.get(k, k) for k in shared}
    paths.update({archive.REPORT, *LOCK, *archive.RUNTIME, "scripts/audit_grounded.py", "scripts/audit_semantic.py"})
    known = [r for _, group in api.batches(index) for r in group]
    known.extend(dict(query=q) for _, q in api.data.stress_cases())
    for n in (10, 11, 12, 13):
        content = json.loads((ROOT / f"scripts/lingling_blind_v{n}.json").read_text("utf-8-sig"))
        batch = list(api.data.validate(content, index, known))
        known.extend(batch)
    if len(batch) != 120:
        raise ValueError("题量与独立交付清单不符")
    return {f: archive.digest(f) for f in sorted(paths)}, batch


def fourth():
    path = ROOT / archive.ARCHIVE["backend/lingling.py"]
    spec = importlib.util.spec_from_file_location("backend._handbook_v4", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def predict(module, rows, key, library, citations):
    app = FastAPI()
    app.include_router(module.router)
    with TestClient(app) as client, patch.object(module, "HTTPModel", side_effect=RuntimeError("禁止联网")):
        for row in rows:
            history = [dict(role="user", content=q) for q in (row["previous"], row["query"]) if q]
            response = client.post(api.PATH, json=dict(history=history, knowledge=True, scene=""))
            if response.status_code != 200 or response.headers.get("cache-control") != "no-store":
                raise RuntimeError("本地知识入口异常")
            row[key] = api.check_source(response.json(), library, citations)


def run():
    index = api.kb._index()
    if index.semantic or index.db is None or len(index.docs) != 122:
        raise ValueError("需要原有 122 张公开卡、内存 FTS5，禁用外载词向量")
    source, batch = inputs(index)
    library = {p.id: p for p in [*index.docs, api.lingling._SCOPE_NOTE, api.lingling._CONTROL_NOTE]}
    rows, citations = [r.copy() for r in batch], {}
    versions = {"v4": fourth(), "v5": api.lingling}
    for name, module in versions.items():
        predict(module, rows, name, library, citations)
    turns = [r for r in rows if r["previous"]]
    errors = {v: [i for i, r in enumerate(rows, 1) if not api.passed(r, v)] for v in versions}
    group = dict(size=len(rows), file_sha256_utf8_lf=source[TEST], questions_sha256=api.digest(batch),
                 scores={v: api.summary(rows, v) for v in versions},
                 with_history={v: api.summary(turns, v) for v in versions},
                 gains=sorted(set(errors["v4"]) - set(errors["v5"])),
                 regressions=sorted(set(errors["v5"]) - set(errors["v4"])), failures=errors, rows=rows)
    return dict(source=source, endpoint=api.PATH, public_cards=len(index.docs), first={"v13": "v5"},
                items={"v13": group}, citations=citations)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--init", action="store_true", help="仅在报告不存在时留存首测")
    args = parser.parse_args()
    if args.init and REPORT.exists():
        parser.error("不得改写第十三组首测")
    data = run()
    if args.init:
        with REPORT.open("x", encoding="utf8", newline="\n") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
            f.write("\n")
    elif api.files.read(REPORT) != data:
        raise ValueError("源码、题目、首卡或引文与封存记录不符")
    group = data["items"]["v13"]
    for name, score in group["scores"].items():
        print(name, "总计", score, "含上文", group["with_history"][name])
    print("改善", len(group["gains"]), "回退", len(group["regressions"]),
          "已保存首次记录" if args.init else "逐题预测、引文与来源指纹均一致")


if __name__ == "__main__":
    if len(sys.argv) == 1:
        from scripts.replay_handbook import replay
        replay(__file__)
    else:
        main()

"""同一份 V1.0 知识库，两版本地接口。核对新题、旧题及每条引文。"""
from __future__ import annotations

import argparse
import importlib.util
import json
from pathlib import Path
import sys
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from scripts import replay_handbook as historic  # noqa: E402
from scripts.audit_semantic import api, archive, predict  # noqa: E402
from backend.workbench_reference import PASSAGES  # noqa: E402

REPORT = ROOT / "docs/handbook-first-v15.json"
TEST = "scripts/lingling_blind_v15.json"
BASE = "scripts/history/handbook_v5/backend/lingling.py"
QUESTIONS_SHA = "b7d479d5f16adc28205a10a41db2359d12d9092a3cfe93563c4fb3cf349c3a27"
FROZEN_SHA = "343acd2a1ea3c620c0c8f782eefb1f74923405050a48ed53f5b0e033b9ccbd5f"


def sources():
    names = ("lingling handbook_context handbook_evidence workbench_reference lingling_knowledge lingling_phrase "
             "lingling_vectors answer_basis answer_support fact_requirements handbook_focus "
             "handbook_support handbook semantic_support grounded_answer").split()
    data = "lingling.v1 subject_facts.v1 intent_examples.v1 scenario.v1 knowledge evidence".split()
    files = {BASE, *(f"backend/{n}.py" for n in names), *(f"backend/data/{n}.json" for n in data)}
    if api.digest({n: archive.digest(n) for n in files}) != FROZEN_SHA or archive.digest(TEST) != QUESTIONS_SHA:
        raise ValueError("首测冻结的本地回答代码、资料或题集有变化")
    files.update({TEST, "scripts/audit_handbook_current.py", "scripts/audit_semantic.py",
                  "scripts/audit_supported.py", "scripts/lingling_transfer.py",
                  *archive.RUNTIME, *historic.V14_DEPS, "scripts/replay_handbook.py",
                  *(f"scripts/lingling_blind_v{i}.json" for i in range(2, 15))})
    return {n: archive.digest(n) for n in sorted(files)}


def original():
    # V1.0 ea9f6ea reused the V5 endpoint code. Import only the old endpoint,
    # keeping V1.0 cards, vectors and retrieval dependencies for BOTH routes.
    spec = importlib.util.spec_from_file_location("backend._handbook_initial", ROOT / BASE)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def evaluate(batch, versions, library, citations, original_cards, *, keep_rows):
    rows = [r.copy() for r in batch]
    for name, module in versions.items():
        predict(module, rows, name, library, citations)

    def summary(subset):
        return {name: api.summary(subset, name) for name in versions}

    errors = {name: [i for i, row in enumerate(rows, 1) if not api.passed(row, name)]
              for name in versions}
    old, new = set(errors["initial"]), set(errors["current"])
    core = [r for r in rows if not r["ids"] or original_cards.intersection(r["ids"])]
    result = dict(size=len(rows), questions_sha256=api.digest(batch), scores=summary(rows),
                  with_history=summary([r for r in rows if r["previous"]]),
                  original_coverage=summary(core),
                  new_cards_only=summary([r for r in rows if r["ids"] and not original_cards.intersection(r["ids"])]),
                  gains=sorted(old - new), regressions=sorted(new - old), failures=errors)
    if keep_rows:
        result["rows"] = rows
    else:
        result["predictions_sha256"] = api.digest(rows)
    return result


def run():
    source = sources()
    index = api.kb._index()
    if index.semantic or index.db is None or len(index.docs) != 122:
        raise ValueError("需要 V1.0 的 122 张公开卡与内存 FTS5，禁用外载词向量")
    library = {p.id: p for p in [*index.docs, api.lingling._SCOPE_NOTE, api.lingling._CONTROL_NOTE]}
    original_cards = set(library)
    library.update({p.id: p for p in PASSAGES})
    if len(library) != 135:
        raise ValueError("操作卡数量或标识异常")
    known = [r for _, group in api.batches(index) for r in group]
    known.extend(dict(query=q) for _, q in api.data.stress_cases())
    for n in range(10, 14):
        batch = list(api.data.validate(api.files.read(ROOT / f"scripts/lingling_blind_v{n}.json"), index, known))
        known.extend(batch)
    full = SimpleNamespace(docs=list(library.values()))
    prior = list(api.data.validate(api.files.read(ROOT / "scripts/lingling_blind_v14.json"), full, known))
    known.extend(prior)
    fresh = list(api.data.validate(api.files.read(ROOT / TEST), full, known))
    if (len(fresh), sum(bool(r["ids"]) for r in fresh), sum(bool(r["previous"]) for r in fresh)) != (120, 80, 40):
        raise ValueError("交付题目分布发生变化")
    versions = dict(initial=original(), current=api.lingling)
    citations = {}
    first = evaluate(fresh, versions, library, citations, original_cards, keep_rows=True)
    regression = evaluate(batch, versions, library, citations, original_cards, keep_rows=False)
    development = evaluate(prior, versions, library, citations, original_cards, keep_rows=False)
    return dict(source=source, endpoint=api.PATH, baseline="ea9f6ea",
                old_cards=len(original_cards), current_cards=len(library),
                first_v15=first, development_v14=development, regression_v13=regression, citations=citations)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--v14", action="store_true", help="在临时目录复现改进前的第十四组首测")
    mode.add_argument("--init", action="store_true", help="仅首次留档，禁止覆盖")
    args = parser.parse_args()
    if args.v14:
        historic.replay(__file__)
        return
    if args.init and REPORT.exists():
        parser.error("第十五组已封存")
    data = run()
    if args.init:
        with REPORT.open("x", encoding="utf8", newline="\n") as stream:
            json.dump(data, stream, ensure_ascii=False, indent=2)
            stream.write("\n")
    elif api.files.read(REPORT) != data:
        raise ValueError("逐题答案、引文或来源与封存记录不符")
    for name in ("first_v15", "development_v14", "regression_v13"):
        group = data[name]
        print(name, "改善", len(group["gains"]), "回退", len(group["regressions"]))
        for key, score in group["scores"].items():
            print(key, score["top1"] + score["refused"], score, "追问", group["with_history"][key],
                  "仅新卡覆盖", group["new_cards_only"][key]["top1"])


if __name__ == "__main__":
    main()

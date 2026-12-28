"""离线复算本地手册。三组首测不可改写，当前接口走真实 FastAPI 路由。"""
from __future__ import annotations

import argparse
from contextlib import nullcontext
import importlib.util
import json
from pathlib import Path
import sys
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from scripts import audit_supported as api  # noqa: E402

REPORT = ROOT / "docs/handbook-grounded.json"
FIRST = {
    "docs/handbook-supported.json": "9453cc13e8e708d81aef915ddaeb1630af3e0e778736bf03f71d0fde4635743d",
    "docs/handbook-first-v12.json": "7f3772f5caf41e91243b955feff95ea12f7394ea6605b72503eb80606f86a471",
    "backend/handbook_focus.py": "f03ad5f18fba2b8718ec950a34aa9308b552d4eee770ca2c050610fcc48ab522",
    "backend/fact_requirements.py": "4b1b418cc6faee71f99713a4af8d6997629cb30484431e16ae32d7c2366c061c",
    "docs/handbook-first-v11.json": "45ea234a9ad29e447cc081e7b7bc64c4d856b27cd988966cac0790f469cf39df",
    "backend/grounded_answer.py": "7cbfc68c3373584a5263c3aedf35847a304bda204d96001ad2ba1babc0be6808",
    "backend/data/subject_facts.v1.json": "99669712d6c80455ab2afe82ac0d774bd19c950c25146d74caa493d96b188a9b",
}
QUIZZES = {f"v{n}": f"scripts/lingling_blind_v{n}.json" for n in (10, 11, 12)}
ARCHIVE = {"v2": "scripts/history/handbook_v2/lingling.py", "v3": "scripts/history/handbook_v3/lingling.py"}
SOURCES = {*api.SOURCES, *FIRST, *QUIZZES.values(), *ARCHIVE.values(),
           "scripts/audit_grounded.py"}


def archived(version, original):
    """只替换知识路由内的选段函数。先检查固定源码和输入，禁止从报告加载代码路径。"""
    name = ARCHIVE[version]
    expected = original["source"]["backend/lingling.py"]
    if api.files.sha(ROOT / name) != expected:
        raise ValueError("历史方法源码与当次报告不符 " + name)
    spec = importlib.util.spec_from_file_location("backend._archive_" + version, ROOT / name)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return patch.object(api.lingling, "_supported_passages", module._supported_passages)


def validate():
    for path, value in FIRST.items():
        if api.files.sha(ROOT / path) != value:
            raise ValueError("首测材料发生变化 " + path)
    old = api.files.read(api.REPORT)
    first = api.files.read(ROOT / "docs/handbook-first-v11.json")
    for version, recorded in (("v2", old), ("v3", first)):
        if set(recorded["source"]) != set(api.SOURCES):
            raise ValueError("历史材料清单不符 " + version)
        for name in api.SOURCES:
            if name == "backend/lingling.py":
                continue  # checked separately in archived()
            path = "scripts/history/handbook_v2/audit_supported.py" if (
                name == "scripts/audit_supported.py" and version == "v2") else name
            if api.files.sha(ROOT / path) != recorded["source"][name]:
                raise ValueError("回放依赖已变化 " + path)
    index = api.kb._index()
    known = [r for _, rows in api.batches(index) for r in rows]
    known.extend(dict(query=q) for _, q in api.data.stress_cases())
    for name in QUIZZES.values():
        known.extend(list(api.data.validate(api.files.read(ROOT / name), index, known)))
    latest = api.files.read(ROOT / "docs/handbook-first-v12.json")
    if latest["source"] != {s: api.files.sha(ROOT / s) for s in api.SOURCES}:
        raise ValueError("本次输入与第十二组初测不符")
    return old, first, latest


def compare(results):
    initial = next(iter(results.values()))
    for result in results.values():
        if any(result[k] != initial[k] for k in ("file_sha256", "questions_sha256", "size")):
            raise ValueError("不可在不同题目或标签之间比较")
    rows = []
    for i, row in enumerate(initial["rows"]):
        item = {k: v for k, v in row.items() if k not in api.STAGES}
        for version, result in results.items():
            item[version] = result["rows"][i]["api"]
        rows.append(item)
    errors = {v: [i for i, r in enumerate(rows, 1) if not api.passed(r, v)] for v in results}
    turns = [r for r in rows if r["previous"]]
    return dict(questions_sha256=initial["questions_sha256"], rows=rows, failures=errors,
                scores={v: api.summary(rows, v) for v in results},
                with_history={v: api.summary(turns, v) for v in results})


def replay():
    old, first, latest = validate()
    cases = {tag: {} for tag in QUIZZES}
    citations = {}
    for version, archived_report in (("v2", old), ("v3", first), ("current", None)):
        context = archived(version, archived_report) if archived_report else nullcontext()
        with context:
            for tag, path in QUIZZES.items():
                report = api.run(fresh=ROOT / path, only_fresh=True)
                batch = report["items"]["fresh"]
                if (tag, version) in {("v10", "v2"), ("v11", "v3")}:
                    if archived_report["items"]["fresh"] != batch:
                        raise ValueError("未能逐题重现首测 " + tag)
                if tag == "v12" and version == "current" and report != latest:
                    raise ValueError("第十二组预测、引用或标签发生变化")
                cases[tag][version] = batch
                citations.update(report["citations"])
    development = api.run()
    checks = {k: g["scores"]["api"] for k, g in development["items"].items()}
    return dict(endpoint=api.PATH, source={s: api.files.sha(ROOT / s) for s in sorted(SOURCES)},
                first={"v10": "v2", "v11": "v3", "v12": "current"}, items={t: compare(g) for t, g in cases.items()},
                citations=citations, development=checks, stress=development["stress"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--init", action="store_true", help="在不存在报告时生成")
    mode.add_argument("--dev", action="store_true", help="开发复测，绝不覆盖报告")
    args = parser.parse_args()
    if args.init and REPORT.exists():
        parser.error("报告已存在，禁止覆盖")
    data = replay()
    for tag, group in data["items"].items():
        for name, score in group["scores"].items():
            print(f"{tag} {name:<8} 首卡 {score['top1']}/{score['positive']}，误拒 {score['missing']}，"
                  f"正确弃答 {score['refused']}/{score['negative']}，返回原文 {score['verified_citations']}")
    print("压力模板", data["stress"]["counts"], "未通过数", len(data["stress"]["failures"]["api"]))
    if data["stress"]["failures"]["api"]:
        raise ValueError("有压力模板未通过")
    if args.init:
        with REPORT.open("x", encoding="utf8", newline="\n") as out:
            json.dump(data, out, ensure_ascii=False, indent=2)
            out.write("\n")
    elif not args.dev:
        if api.files.read(REPORT) != data:
            raise ValueError("本机答复或实现已与报告不同，请核对版本和原始记录")
        print("三组首测、逐题复测、引文及来源文件全部一致。")


if __name__ == "__main__":
    main()

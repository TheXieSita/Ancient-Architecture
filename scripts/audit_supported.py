"""离线复核灵灵的 V1 回放、仅核查正文与现行本地知识接口。"""
from __future__ import annotations

import argparse
from collections import Counter
from hashlib import sha256
import json
import os
from pathlib import Path
import sys
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
os.environ["GUJIAN_ENV_FILE"] = str(ROOT / "work/round3/empty.env")
os.environ.pop("GUJIAN_LINGLING_VECTORS", None)
from backend import handbook_support, lingling, lingling_knowledge as kb, lingling_phrase  # noqa: E402
from scripts import audit_answering as old, audit_handbook as files, lingling_transfer as data  # noqa: E402

REPORT = ROOT / "docs/handbook-supported.json"
SOURCES = sorted({*old.FILES, *data.files(), *(f"scripts/lingling_blind_v{i}.json" for i in (7, 8, 9)),
                  "backend/answer_support.py", "backend/handbook_support.py",
                  "scripts/audit_answering.py", "scripts/audit_handbook.py", "scripts/audit_supported.py",
                  "docs/handbook-service.json"})
STAGES = ("v1", "veto_only", "api")
PATH = "/api/lingling/knowledge"


def digest(rows):
    """对正常化后的题目和标签留摘要，文件字节另算。"""
    payload = json.dumps(rows, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return sha256(payload.encode()).hexdigest()


def batches(index):
    examples, outside = lingling_phrase.load_examples()
    practice = [dict(query=q, previous="", ids=[key], category="intent")
                for key, examples_for_card in examples.items() for q in examples_for_card]
    practice += [dict(query=q, previous="", ids=[], category="background") for q in outside]
    if len(practice) != 655 or len(outside) != 45 or set(examples) != {d.id for d in index.docs}:
        raise ValueError("预期随包 610 条训练问法及 45 条范围外示例")
    yield "examples", practice
    known = list(data.historical(index))
    yield "historical", known.copy()
    for version in (7, 8, 9):
        path = ROOT / f"scripts/lingling_blind_v{version}.json"
        batch = list(data.validate(files.read(path), index, known))
        yield f"v{version}", batch
        known.extend(batch)


def check_source(result, library, cited):
    """逐字核对响应。即使卡号正确，缺引文、伪造来源或夹带输入仍会中断审计。"""
    if result == {"answer": "", "sources": []}:
        return None
    if not isinstance(result, dict) or set(result) != {"answer", "sources"} or len(result["sources"]) != 1:
        raise ValueError("只允许空回答或一条有据回答")
    source = result["sources"][0]
    card = library.get(source["id"])
    if (not card or result["answer"] != card.text or
            source != dict(id=card.id, title=card.title, source=card.source, evidence=card.text[:220])):
        raise ValueError("返回正文或引文与公开卡不一致")
    cited[card.id] = dict(**source, answer_sha256=sha256(card.text.encode()).hexdigest())
    return card.id


def observe(client, sample, library, cited):
    q, prior = sample["query"], sample.get("previous", "")
    history = [{"role": "user", "content": value} for value in (prior, q) if value]
    body = dict(knowledge=True, scene="", history=history)
    cards = lingling._passages(lingling.Question(**body))
    v1 = check_source(lingling._local(cards), library, cited)
    retained = not cards or v1.startswith("policy.") or handbook_support.allow(q, prior, cards[0])
    response = client.post(PATH, json=body)
    if response.status_code != 200 or response.headers.get("cache-control") != "no-store":
        raise RuntimeError("知识接口未能正常返回禁止缓存的答复")
    api = check_source(response.json(), library, cited)
    return dict(v1=v1, veto_only=v1 if retained else None, api=api)


def passed(row, stage):
    return row[stage] in row["ids"] if row["ids"] else row[stage] is None


def summary(rows, stage):
    positives = [r for r in rows if r["ids"]]
    negatives = [r for r in rows if not r["ids"]]
    correct = sum(passed(r, stage) for r in positives)
    missing = sum(r[stage] is None for r in positives)
    refused = sum(passed(r, stage) for r in negatives)
    return dict(positive=len(positives), top1=correct, missing=missing, wrong_card=len(positives)-correct-missing,
                negative=len(negatives), refused=refused, false_answer=len(negatives)-refused,
                verified_citations=sum(r[stage] is not None for r in rows))


def grade(samples, client, library, cited, reference=None):
    rows = [{**s, **observe(client, s, library, cited)} for s in samples]
    if reference:
        for row, expected in zip(rows, reference["rows"], strict=True):
            if (any(row[k] != expected[k] for k in ("query", "previous", "ids")) or
                    ([row["v1"]] if row["v1"] else []) != expected["local_api"]):
                raise ValueError("V1 题目、标签或旧接口首卡与封存记录不符")
    turns = [r for r in rows if r.get("previous")]
    return dict(questions_sha256=digest(samples), size=len(rows),
                scores={s: summary(rows, s) for s in STAGES},
                with_history={s: summary(turns, s) for s in STAGES},
                gains=sum(passed(r, "api") and not passed(r, "v1") for r in rows),
                regressions=sum(not passed(r, "api") and passed(r, "v1") for r in rows),
                failures=[i for i, r in enumerate(rows, 1) if not passed(r, "api")], rows=rows)


def stress(client, library, cited):
    counts = Counter()
    failures = {s: [] for s in STAGES}
    for kind, q in data.stress_cases():
        counts[kind] += 1
        result = observe(client, {"query": q}, library, cited)
        for stage in STAGES:
            key = result[stage]
            if (kind == "no_consent" and key in data.OPEN or kind == "site_limit" and key != "desk.scope"
                    or kind == "outside" and key):
                failures[stage].append(dict(category=kind, query=q, answer=key))
    if counts != {"no_consent": 200, "site_limit": 32, "outside": 32}:
        raise ValueError("压力模板数量变化")
    return dict(counts=dict(counts), failures=failures)


def run(*, fresh=None, replay=None, only_fresh=False):
    index = kb._index()
    if index.semantic or index.db is None:
        raise ValueError("审计需要 SQLite FTS5 和随包资料，不得启用外载词向量")
    historical = files.read(old.REPORT)
    if historical["source"] != old.v1_source():
        raise ValueError("V1 基线与封存文件不一致")
    library = {d.id: d for d in [*index.docs, lingling._CONTROL_NOTE, lingling._SCOPE_NOTE]}
    items = dict(batches(index))
    extra = None
    if fresh or replay:
        known = [r for batch in items.values() for r in batch]
        known.extend(dict(query=q) for _, q in data.stress_cases())
        if fresh:
            raw = fresh.read_bytes()
            entries = json.loads(raw.decode("utf-8-sig"))
        else:
            entries = [{k: v for k, v in r.items() if k not in STAGES} for r in replay["rows"]]
        extra = list(data.validate(entries, index, known))
        if replay and digest(extra) != replay["questions_sha256"]:
            raise ValueError("附加题与标签摘要不一致")
    report = dict(v1_source=historical["source"], source={s: files.sha(ROOT / s) for s in SOURCES},
                  endpoint=PATH, public_cards=len(index.docs), citations={}, items={})
    # 仅安装真实知识路由，无业务数据库、外部模型或前端状态。任何文字模型构造都立即报错。
    app = FastAPI()
    app.include_router(lingling.router)
    with TestClient(app) as client, patch.object(lingling, "HTTPModel", side_effect=RuntimeError("禁止外部服务")):
        cited = report["citations"]
        if not only_fresh:
            for tag, rows in items.items():
                group = grade(rows, client, library, cited, historical["items"].get(tag))
                group["use"] = "训练与范围外开发示例" if tag == "examples" else "开发回归，已看过"
                if tag == "examples":
                    group["positive_target_retained"] = sum(
                        handbook_support.allow(r["query"], "", library[r["ids"][0]]) for r in rows if r["ids"])
                report["items"][tag] = group
            report["stress"] = stress(client, library, cited)
        if extra:
            group = grade(extra, client, library, cited)
            group["use"] = "附加题，独立性需根据来源另核"
            group["file_sha256"] = sha256(raw).hexdigest() if fresh else replay["file_sha256"]
            report["items"]["fresh"] = group
    return report


def replay_v2():
    """Run the unmodified archived program in its own temporary source tree.

    The shipped endpoint has since changed. Both displaced files and every
    original fingerprint are checked before importing any historical code.
    No file paths come from a supplied question set or the report.
    """
    import shutil
    import subprocess
    import tempfile

    stored = files.read(REPORT)
    originals = {"backend/lingling.py", "scripts/audit_supported.py"}
    # These entry points have no photos, user settings or service state.
    required = {"backend/__init__.py", "backend/model.py", "backend/http_boundary.py",
                "backend/settings.py", "backend/engine.py", "backend/data/evidence.json",
                "docs/handbook-supported.json"}
    if set(stored["source"]) != set(SOURCES):
        raise ValueError("旧报告来源清单不匹配")
    with tempfile.TemporaryDirectory(prefix="gujian-handbook-") as temp:
        root = Path(temp)
        for name in sorted(required | set(SOURCES)):
            source = ROOT / name
            if name in originals:
                source = ROOT / "scripts/history/handbook_v2" / source.name
            if name in stored["source"] and files.sha(source) != stored["source"][name]:
                raise ValueError("归档文件已变化 " + name)
            dest = root / name
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source, dest)
        print("在独立临时目录复算第二版接口，当前版本请运行 scripts/audit_grounded.py。", flush=True)
        subprocess.run([sys.executable, "-B", "-X", "utf8", "scripts/audit_supported.py"],
                       check=True, cwd=root)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--fresh", type=Path, help="V9 格式的公开新题，默认仅在内存中评估")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--dev", action="store_true", help="开发模式，不写文件")
    mode.add_argument("--init", action="store_true", help="只创建一次新报告，可附 --fresh")
    mode.add_argument("--output", type=Path, help="另存至新文件，永不覆盖已有文件")
    args = parser.parse_args()
    dest = REPORT if args.init else args.output
    if dest and dest.exists():
        parser.error("目标已存在，不能覆盖初次结果")
    verify = not (args.dev or dest or args.fresh)
    if verify:
        return replay_v2()
    report = run(fresh=args.fresh, only_fresh=bool(args.fresh and not args.init))
    for key, group in report["items"].items():
        print(key, group["use"])
        for stage, count in group["scores"].items():
            print(f"  {stage:10} 首卡 {count['top1']}/{count['positive']}，误拒 {count['missing']}，"
                  f"范围外弃答 {count['refused']}/{count['negative']}，原文核对 {count['verified_citations']} 条")
        print("  相较 V1 改善", group["gains"], "回退", group["regressions"], "错误序号", group["failures"])
    if "stress" in report:
        print("开发压力模板", report["stress"]["counts"], "失败", {k: len(v) for k, v in report["stress"]["failures"].items()})
    if dest:
        with dest.open("x", encoding="utf8", newline="\n") as output:
            json.dump(report, output, ensure_ascii=False, indent=2)
            output.write("\n")



if __name__ == "__main__":
    if len(sys.argv) == 1:
        from scripts.replay_handbook import replay
        replay(__file__)
    else:
        main()

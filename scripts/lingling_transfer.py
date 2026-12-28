"""Reproduce the local ranker, test historical regressions, or grade a frozen question file.

No provider, user profile, optional vector file or persistent database is opened.
External questions are scored with the shipped weights and never used for fitting.
"""
import argparse
import json
import math
import runpy
import sys
from hashlib import sha256
from itertools import product
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from backend import lingling_knowledge as kb, lingling_vectors as vec  # noqa: E402

STAGES = ("baseline", "guarded", "expanded", "full")
TRAIN = ("dev", "diagnostic", "holdout", "blind_v2", "blind_v3", "blind_v4", "blind_v5")
REVIEW = "blind_v6"
OPEN = {"manual.grant", "manual.takeover"}
CLOSE = {"manual.stop", "manual.revoke"}


def files():
    return [
        "backend/lingling_knowledge.py", "backend/lingling_vectors.py",
        "backend/data/lingling.v1.json", "backend/data/knowledge.json", "backend/data/scenario.v1.json",
        "scripts/evaluate-lingling.py", "scripts/lingling_transfer.py",
        *(f"scripts/lingling_{tag}.json" for tag in (*TRAIN[1:], REVIEW)),
    ]


def fingerprint():
    """Normalise text line endings so a Windows checkout can be compared with the source zip."""
    return {p: sha256((ROOT / p).read_text("utf-8").encode()).hexdigest() for p in files()}


def historical(index):
    old = runpy.run_path(str(ROOT / "scripts/evaluate-lingling.py"))
    for query, facts, *prev in old["CASES"] + old["PARAPHRASES"]:
        ids = [
            d.id for d in index.docs
            if facts and all(f in d.text.replace(" ", "").replace("200000元", "20万元") for f in facts)
        ]
        if facts and not ids:
            raise ValueError("公开资料已变化，旧题的目标事实缺失")
        yield {"query": query, "previous": prev[0] if prev else "", "ids": ids, "category": "dev"}
    for tag in (*TRAIN[1:], REVIEW):
        for row in json.loads((ROOT / f"scripts/lingling_{tag}.json").read_text("utf-8")):
            yield {"query": row["query"], "previous": row.get("previous", ""),
                   "ids": [row["card"]], "category": tag}


def comparisons(index, questions, *, excluded=frozenset()):
    """Each query contributes one unit, split across all competing candidates."""
    for item in questions:
        if item["category"] not in TRAIN or len(item["ids"]) != 1 or item["ids"][0] in excluded:
            continue
        trace = {}
        kb._rank(index, item["query"], item["previous"], hybrid=True, stage="expanded", trace=trace)
        card = item["ids"][0]
        for ignored in excluded:
            trace.pop(ignored, None)
        pos = trace.pop(card, None)
        if not pos or not trace:
            continue
        differences = [
            ((pos["base"] - alt["base"]) / vec.EVIDENCE_SCALE,
             tuple(p - n for p, n in zip(pos["features"], alt["features"], strict=True)))
            for alt in trace.values()
        ]
        yield card, differences


def fit(examples, *, steps=160, penalty=0.04, rate=0.5):
    """Residual pairwise logistic regression with a fixed lexical offset and L2 penalty."""
    if not examples:
        raise ValueError("缺少可对照的历史候选对")
    variables = [(margin, values, 1 / len(pairs) / len(examples))
                 for _, pairs in examples for margin, values in pairs]
    w = [0.] * len(vec.EVIDENCE_FEATURES)
    for _ in range(steps):
        gradient = [penalty * x for x in w]
        for margin, values, mass in variables:
            correction = mass / (1 + math.exp(margin + vec.evidence_score(values, w)))
            for j, x in enumerate(values):
                gradient[j] -= correction * x
        w = [x - rate * delta for x, delta in zip(w, gradient, strict=True)]
    return tuple(round(x, 7) for x in w)


def cross_check(index, questions, examples):
    """Exclude the held-out target cards on both sides of each training pair."""
    cards = sorted({card for card, _ in examples})
    scores = {"fixed": [], "refit": []}
    for fold in range(5):
        held = frozenset(cards[fold::5])
        w = fit(list(comparisons(index, questions, excluded=held)))
        for card, pairs in examples:
            if card not in held:
                continue
            for name, weights in (("fixed", (0.,) * len(w)), ("refit", w)):
                margins = [gap + vec.evidence_score(x, weights) for gap, x in pairs]
                loss = sum(math.log1p(math.exp(-m)) for m in margins) / len(margins)
                scores[name].append((loss, min(margins) > 0))
    return {
        name: {"questions": len(rows), "strict_first": sum(hit for _, hit in rows),
               "mean_pair_loss": round(sum(loss for loss, _ in rows) / len(rows), 7)}
        for name, rows in scores.items()
    }


def train(index, questions):
    if index.db is None:
        raise RuntimeError("复算训练需要支持 SQLite FTS5 的 Python")
    examples = list(comparisons(index, questions))
    fitted = fit(examples)
    if fitted != vec.EVIDENCE_WEIGHTS:
        raise RuntimeError(f"当前资料重算的权重与冻结版不符，请核查来源。得到 {fitted}")
    return {
        "five_folds_by_card": cross_check(index, questions, examples),
        "sets": TRAIN, "excludes": REVIEW, "queries": len(examples),
        "target_cards": len({card for card, _ in examples}),
        "candidate_pairs": sum(len(pairs) for _, pairs in examples), "matches_shipped_weights": True,
    }


def validate(items, index, known=()):
    """Use exactly the supplied targets. Never repair labels after predictions."""
    if not isinstance(items, list) or not 1 <= len(items) <= 5000:
        raise ValueError("题集应为 1 至 5000 条 JSON 数组")
    cards = {d.id for d in index.docs}
    seen = {(kb._normalize(r["query"]), kb._normalize(r.get("previous") or "")) for r in known}
    for n, row in enumerate(items, 1):
        if not isinstance(row, dict):
            raise ValueError(f"第 {n} 条不是对象")
        query, ids = row.get("query"), row.get("ids")
        previous = row.get("previous")
        previous = "" if previous is None else previous
        if not (isinstance(query, str) and 1 <= len(query.strip()) <= 2000
                and isinstance(previous, str) and len(previous) <= 2000):
            raise ValueError(f"第 {n} 条的问题或上文不合法")
        if not isinstance(ids, list) or not all(isinstance(t, str) and t in cards for t in ids):
            raise ValueError(f"第 {n} 条 ids 必须为现有资料编号数组，空数组表示不应召回")
        for key in ("category", "criteria"):
            if key in row and not isinstance(row[key], str):
                raise ValueError(f"第 {n} 条 {key} 必须为文字")
        key = kb._normalize(query), kb._normalize(previous)
        if key in seen:
            raise ValueError(f"第 {n} 条与本次或历史题重复")
        seen.add(key)
        yield {"query": query, "previous": previous, "ids": ids, "category": row.get("category") or "new",
               "criteria": row.get("criteria", "")}


def answer_route(query, previous, actual):
    """Mirror the two fixed local notices. The retrieval metric always uses raw card IDs."""
    if kb.separate_control(query):
        return "policy.page_control"
    if kb.needs_scope_note(query, previous) and (not actual or actual[0] in OPEN | {"manual.revoke"}):
        return "policy.project_scope"
    return actual[0] if actual else None


def grade_one(index, item, stage, *, explain=False):
    query, previous, ids = item["query"], item["previous"], item["ids"]
    trace = {} if explain else None
    actual = [d.id for d in kb._rank(index, query, previous, hybrid=True, stage=stage, trace=trace)]
    hit = next((p for p, card in enumerate(actual, 1) if card in ids), None)
    route = answer_route(query, previous, actual)
    contrary = bool(set(ids) & CLOSE and not set(ids) & OPEN and route in OPEN)
    details = {"retrieved": actual, "rank": hit, "answer_route": route, "opposite_opening": contrary}
    if explain:
        details["candidates"] = {
            card: {"base": round(row["base"], 5),
                   "factors": dict(zip(vec.EVIDENCE_FEATURES, (round(x, 6) for x in row["features"]))),
                   "delta": round(vec.EVIDENCE_SCALE * vec.evidence_score(row["features"]), 5)}
            for card, row in trace.items()
        }
    return details


def count(rows, stage):
    pos = [r[stage] for r in rows if r["ids"]]
    neg = [r[stage] for r in rows if not r["ids"]]
    return {
        "positive": len(pos), "top1": sum(row["rank"] == 1 for row in pos),
        "top3": sum(row["rank"] is not None for row in pos),
        "missing": sum(not row["retrieved"] for row in pos),
        "negative": len(neg), "no_card": sum(not row["retrieved"] for row in neg),
        "false_recall": sum(bool(row["retrieved"]) for row in neg),
        "opening_instead_of_stop": sum(row["opposite_opening"] for row in pos),
        "opening_on_negative": sum(row["answer_route"] in OPEN for row in neg),
    }


def evaluate(index, items):
    rows = [{**item, **{s: grade_one(index, item, s) for s in STAGES}} for item in items]
    groups = sorted({r["category"] for r in rows})
    return {
        "total": {s: count(rows, s) for s in STAGES},
        "categories": {k: {s: count([r for r in rows if r["category"] == k], s) for s in STAGES} for k in groups},
        "rows": rows,
    }


def stress_cases():
    """Developer-written grammar checks. Repeated templates do not count as independent questions."""
    for prefix, who, action in product(
        ("没同意", "没有允许", "未授权", "未经我同意", "并没有批准", "不允许", "没让", "并未同意"),
        ("外部助手", "Agent", "智能体", "机器人", "客户端"),
        ("接管本页", "控制工作台", "读取照片", "查阅档案", "访问项目"),
    ):
        yield "no_consent", f"{prefix}{who}{action}，我该怎么办"
    for site, request in product(
        ("旧屋面", "屋顶", "墙体", "木柱", "斗栱", "台基", "檐口", "屋脊"),
        ("受损，能否直接施工", "歪了一点，结构安全吗", "变形了，能不能上去看", "开裂，可以自行加固吗"),
    ):
        yield "site_limit", site + request
    for subject, request in product(
        ("头像", "证件照", "病历", "微博", "网盘", "小说", "招聘", "医院"),
        ("可以上传照片吗", "背景选什么", "怎么导出档案", "权限怎么给"),
    ):
        yield "outside", subject + request


def stress(index):
    groups = {}
    for category, query in stress_cases():
        stats = groups.setdefault(category, {"templates": 0, "baseline_fail": 0, "full_fail": 0})
        stats["templates"] += 1
        for stage in ("baseline", "full"):
            ids = [d.id for d in kb._rank(index, query, hybrid=True, stage=stage)]
            if category == "no_consent":
                failed = bool(OPEN.intersection(ids))
            elif category == "site_limit":
                failed = ids[:1] != ["desk.scope"]
            else:
                failed = bool(ids)
            stats[stage + "_fail"] += int(failed)
    return groups


def main():
    args = argparse.ArgumentParser(description=__doc__)
    mode = args.add_mutually_exclusive_group()
    mode.add_argument("--verify", action="store_true", help="核对随包的回归记录和文件摘要")
    mode.add_argument("--questions", type=Path, help="新的 JSON 题集，不能与历史题重复")
    mode.add_argument("--explain", help="显示一条公开演示问题的检索依据，不存入手册")
    args.add_argument("--previous", default="", help="仅用于 --explain，传入上一条问题")
    args.add_argument("--output", type=Path, help="只写入尚不存在的新文件")
    command = args.parse_args()
    index = kb._Index()
    report = {
        "fts5": index.db is not None, "word_vectors": False, "cards": len(index.docs),
        "source_sha256_utf8_lf": fingerprint(),
        "weights": dict(zip(vec.EVIDENCE_FEATURES, vec.EVIDENCE_WEIGHTS)),
        "scale": vec.EVIDENCE_SCALE,
    }
    if command.explain is not None:
        item = {"query": command.explain, "previous": command.previous, "ids": []}
        report["explanation"] = grade_one(index, item, "full", explain=True)
    else:
        old = list(historical(index))
        if command.questions:
            raw = command.questions.read_bytes()
            report["questions_sha256"] = sha256(raw).hexdigest()
            report["mode"] = "external_frozen"
            items = list(validate(json.loads(raw.decode("utf-8-sig")), index, old))
        else:
            report["mode"] = "development_and_regression"
            report["training"] = train(index, old)
            report["generated_controls"] = stress(index)
            items = old
        report.update(evaluate(index, items))
    if command.verify:
        expected = json.loads((ROOT / "docs/lingling-transfer.json").read_text("utf-8"))
        if json.loads(json.dumps(report)) != expected:
            raise RuntimeError("复算与归档版本不符。请核对代码、语料、SQLite FTS5 与 Python 环境")
        print("公开题、模型、消融结果与源码摘要均匹配")
        return
    if command.output:
        with command.output.open("x", encoding="utf-8", newline="\n") as f:
            json.dump(report, f, ensure_ascii=False, indent=2)
            f.write("\n")
        report.pop("rows", None)
        report.pop("source_sha256_utf8_lf", None)
        report.pop("categories", None)
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()

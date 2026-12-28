"""Replay fixed teaching cases locally, or explicitly rerun the pinned offline model."""
from __future__ import annotations

import argparse
import asyncio
from collections import Counter
from copy import deepcopy
from hashlib import sha256
import json
import math
import os
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
QA = ROOT / "work/round3/adapter-qa"
OUTPUT = ROOT / "docs/council-adapter.json"
_env = os.environ.get("GUJIAN_ENV_FILE")
os.environ.setdefault("GUJIAN_ENV_FILE", str(ROOT / "work/round3/empty.env"))
from backend import agents, engine, plan_search
from backend.council_adapter import CouncilAdapter, advantages
from scripts import measure_council as base
# measure_council isolates its settings path at import. Preserve the caller's environment.
if _env is None:
    os.environ.pop("GUJIAN_ENV_FILE", None)
else:
    os.environ["GUJIAN_ENV_FILE"] = _env


def _state(actions, reserve):
    state = engine.initial()
    state["reserve"] = reserve
    for key in actions:
        state, _ = engine.execute(state, key)
    return state


def _hash_source(path):
    return sha256((ROOT / path).read_text("utf8").encode()).hexdigest()


def _validate_calls(calls):
    for turn in calls:
        seconds = turn.get("seconds")
        if (type(seconds) not in (float, int) or not math.isfinite(seconds) or seconds < 0
                or not isinstance(turn.get("raw"), str)):
            raise ValueError("原答或耗时无效")


async def baseline():
    before = base.read(base.OUTPUT)
    if before["config"] != json.loads(json.dumps(base.config())):
        raise ValueError("旧实验的环境、规则或固定输入已变化")
    for (actions, reserve, guide), row in zip(base.rows(), before["results"], strict=True):
        _validate_calls(row["calls"])
        if row != await base.Experiment(guide, row["calls"]).trial(actions, reserve):
            raise ValueError("旧实验原答、意见或工具结果不符")
    if before["metrics"] != base.metrics(before["results"]):
        raise ValueError("旧实验统计与原答不符")
    return before


def diagnose(rows):
    """Replay *rejected* coordinator attempts separately. Do not count them as accepted plans."""
    reasons, attempts = Counter(), Counter()
    for row in rows:
        state = _state(row["actions"], row["reserve"])
        for call in row["calls"]:
            if call["role"] != agents.ROLES[-1]:
                continue
            obj = json.loads(re.sub(r"\s*\[end of text\]\s*$", "", call["raw"]))
            try:
                agents.validate_opinion(obj, call["role"], state, row["opinions"], row["tools"])
            except ValueError as exc:
                reasons[str(exc)] += 1
                for p in obj["plans"]:
                    attempts[plan_search.compare_plan(state, p["action_ids"])["result"]] += 1
    return {"rejected": dict(reasons), "unaccepted_plan_checks": dict(attempts)}


async def trial(actions, reserve, guide, *, original=None, stamp=None):
    if original is not None:
        _validate_calls(original)
    exp = base.Experiment(guide, original, stamp)
    state = _state(actions, reserve)
    before = deepcopy(state)
    council = agents.Council(state, model_factory=lambda: CouncilAdapter(exp.invoke, guidance=guide))
    result, error = None, ""
    try:
        result = await council.run()
    except (engine.RuleError, ValueError, KeyError, TypeError, RuntimeError) as exc:
        error = str(exc) if isinstance(exc, engine.RuleError) else type(exc).__name__
    if before != state or before != council.state:
        raise AssertionError("局面意外变化")
    if original is not None and original != exp.log:
        raise AssertionError("原始调用数与回放不一致")
    return dict(actions=actions, reserve=reserve, guidance=guide, calls=exp.log,
                error=error, opinions=council.opinions, tools=council.tools,
                plans=result["plans"] if result else [])


_CUES = {
    "retained": r"保留原|原材|原木|原有木|原构件|原有构件",
    "available": r"余款|结余|资金|预算|成本|费用|开支|支出",
    "day": r"完工|工期|工时|施工进度|耗时",
    "rain_damage": r"雨损|降雨|防雨|淋雨|渗漏|渗水",
}


def question_checks(row, space):
    """Literal cue counts, never a claim of semantic correctness or independent decision making."""
    if not (row["guidance"] and row["plans"] and len(space.get("options", [])) >= 2):
        return []
    result = []
    for op in row["opinions"]:
        if op["role"] != agents.ROLES[-1]:
            continue
        chosen = {i: item for i, item in enumerate(space["options"])
                  if any(p["action_ids"] == item["actions"] for p in op["plans"])}
        points = advantages(chosen)
        mentioned = {k for k, rx in _CUES.items() if re.search(rx, " ".join(op["questions"]))}
        unrelated = mentioned - set().union(*points.values())
        result.append({"both": len(points) == 2 and all(mentioned.intersection(p) for p in points.values()),
                       "unchanged_mentioned": bool(unrelated)})
    return result


def metrics(rows, *, adapted=True):
    combined = base.metrics(rows)
    for name, guide in (("plain", False), ("search", True)):
        group = [row for row in rows if row["guidance"] == guide]
        spaces = [plan_search.routes(_state(row["actions"], row["reserve"])) for row in group]
        plans = [p for row in group for p in row["plans"]]
        tools = [t for row in group for t in row["tools"] if t["role"] == agents.ROLES[2]]
        questions = [[q.strip() for op in r["opinions"] for q in op["questions"]] for r in group]
        cues = [q for r, s in zip(group, spaces, strict=True) for q in question_checks(r, s)]
        result = combined[name]
        result.update(
            feasible_cases=sum(s["status"] == "ready" for s in spaces),
            blocked_cases=sum(s["status"] == "blocked" for s in spaces),
            budget_calls=len(tools), budget_legal=sum(bool(t["result"].get("legal")) for t in tools),
            budget_passed=sum(bool((t["result"].get("acceptance") or {}).get("passed")) for t in tools),
            questions=sum(len(q) for q in questions),
            repeated_questions=sum(len(q) - len(set(q)) for q in questions),
            pair_questions=len(cues),
            pair_cues_both=sum(q["both"] for q in cues),
            pair_cues_unchanged=sum(q["unchanged_mentioned"] for q in cues),
            final_checks=dict(Counter(p["constraint_check"]["result"] for p in plans)),
            engine_supplied_pairs=sum(adapted and guide and len(s.get("options", [])) >= 2 and bool(r["plans"])
                                      for s, r in zip(spaces, group, strict=True)),
            model_written_sequences=sum(len(r["plans"]) if not adapted or not guide or not s.get("options")
                                       else int(len(s["options"]) == 1 and bool(r["plans"]))
                                       for s, r in zip(spaces, group, strict=True)),
            seconds_per_case=round(result["seconds"] / len(group), 4),
            seconds_per_eligible=round(result["seconds"] / result["eligible"], 4)
            if result["eligible"] else None)
    return combined


async def verify(rows):
    for (actions, reserve, guide), row in zip(base.rows(), rows, strict=True):
        fresh = await trial(actions, reserve, guide, original=row["calls"])
        if fresh != row:
            raise ValueError("原答、角色、核算结果、方案或排列不匹配")


def pilot_calls():
    """Keep all exploratory replies separate from the pre-existing and final eight-case comparisons."""
    raw = {}
    for name in ("v1", "v2", "v3", "v4"):
        path = QA / (name + ".jsonl")
        if path.resolve() != path or not path.is_file():
            raise ValueError("试跑记录缺失或路径有重定向")
        raw[name] = []
        for line in path.read_text("utf8").splitlines():
            row = json.loads(line)
            if "i" in row:
                actions, reserve = base.ORDER[row["i"]]
                trial_data = dict(actions=actions, reserve=reserve, guidance=row["guide"], calls=row["log"])
            else:
                trial_data = {k: row[k] for k in ("actions", "reserve", "guidance", "calls")}
            raw[name].append(trial_data)
    return raw


def _costs(rows):
    calls = [call for row in rows for call in row["calls"]]
    _validate_calls(calls)
    return {"trials": len(rows), "calls": len(calls), "seconds": round(sum(c["seconds"] for c in calls), 3)}


def report(before, rows, pilots=None):
    pilots = pilots or {}
    exploratory = [row for batch in pilots.values() for row in batch]
    manifest = {"baseline": base.sha(before), "baseline_config": before["config"], "trace": base.sha(rows),
                "pilot_trace": base.sha(pilots),
                "sources": {name: _hash_source(name) for name in (
                    "backend/council_adapter.py", "scripts/measure_adapter.py", "scripts/measure_council.py")}}
    costs = {"baseline": _costs(before["results"]), "paired": _costs(rows), "pilots": _costs(exploratory),
             "new_inference": _costs(exploratory + rows)}
    return {"config": manifest, "baseline_diagnostics": diagnose(before["results"]),
            "baseline_metrics": metrics(before["results"], adapted=False), "metrics": metrics(rows), "costs": costs,
            "results": rows, "pilot_calls": pilots}


def show_example(row):
    space = plan_search.routes(_state(row["actions"], row["reserve"]))
    actions = " → ".join(engine.ACTIONS[key]["name"] for key in row["actions"])
    print("只读教学回放 ·", "提供搜索结果" if row["guidance"] else "未提供搜索结果")
    print("已做", actions, "应急预留", row["reserve"], "元")
    if space["status"] == "blocked":
        print("引擎判定当前无可验收路线，以下仅作受阻对照。")
        if space.get("gap"):
            print("最低预算缺口", space["gap"], "元。未改变预留。")
    seen = set()
    stated = set()
    for opinion in row["opinions"]:
        fresh = [q.strip() for q in opinion["questions"] if q.strip() not in seen]
        if not fresh and opinion["short_rationale"] in stated:
            continue
        print(opinion["role"], *opinion["evidence_ids"], opinion["short_rationale"])
        stated.add(opinion["short_rationale"])
        if opinion["role"] == agents.ROLES[2]:
            for tool in row["tools"]:
                if tool["role"] == agents.ROLES[2]:
                    print("  送核序列", " → ".join(engine.ACTIONS[k]["name"] for k in tool["arguments"]["action_ids"]))
        for q in fresh:
            print("  模型追问（待复核）", q)
            seen.add(q)
    labels = {"frontier": "可供比较", "alternative": "有更优替代", "invalid": "不可执行",
              "incomplete": "未完成", "pending": "待确认", "finished": "已验收"}
    for plan in row["plans"]:
        p = plan["preview"]
        check = plan["constraint_check"]
        print(plan["title"], "·", labels[check["result"]])
        if p["legal"] and not p["unknowns"]:
            print("  后续支出", p["cost"], "元，耗时", p["days"], "天，余款扣除应急金后",
                  p["remaining"] - row["reserve"], "元，保留原木构件", p["acceptance"]["retained"], "件。")
        else:
            print(" ", *p["errors"], *p["unknowns"])
        if check["result"] == "alternative":
            print("  可对照", " → ".join(engine.ACTIONS[k]["name"] for k in check["actions"]))
    if row["error"]:
        print(row["error"])


async def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group()
    for name in ("infer", "resume", "seal", "replay"):
        modes.add_argument("--" + name, metavar="NAME.jsonl", help="仅限 work/round3/adapter-qa 内文件名")
    modes.add_argument("--example", type=int, choices=range(1, len(base.ORDER) + 1), help="复算并展示指定场景")
    parser.add_argument("--plain", action="store_true", help="展示无搜索提示的一组")
    parser.add_argument("--include-pilots", action="store_true", help="首份报告同时保留本地四轮调试原答")
    args = parser.parse_args()
    if args.plain and not args.example:
        parser.error("--plain 仅用于 --example")
    if args.include_pilots and not args.seal:
        parser.error("--include-pilots 仅用于 --seal")
    before = await baseline()
    name = args.infer or args.resume or args.seal or args.replay
    if name:
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}\.jsonl", name):
            parser.error("仅接受实验目录内的简单 .jsonl 文件名")
        path = QA / name
        if path.resolve() != path or path.exists() != bool(args.resume or args.seal or args.replay):
            parser.error("新建文件不能覆盖旧记录，继续或封存须使用原始记录")
        rows = [json.loads(line) for line in path.read_text("utf8").splitlines()] if path.exists() else []
        if args.infer or args.resume:
            QA.mkdir(parents=True, exist_ok=True)
            stamp = base.rt.verify_installation()
            if len(rows) > len(list(base.rows())):
                raise ValueError("记录过多")
            with path.open("x" if args.infer else "a", encoding="utf8", newline="\n") as journal:
                for i, (a, b, guide) in enumerate(base.rows()):
                    if i < len(rows):
                        if rows[i] != await trial(a, b, guide, original=rows[i]["calls"]):
                            raise ValueError("已有实验记录与现有输入不符")
                        continue
                    print(i, a, b, guide, flush=True)
                    row = await trial(a, b, guide, stamp=stamp)
                    journal.write(json.dumps(row, ensure_ascii=False) + "\n")
                    journal.flush()
                    print(row["error"], [p["constraint_check"]["result"] for p in row["plans"]], flush=True)
            return
    else:
        reference = base.read(OUTPUT)
        rows = reference["results"]
    await verify(rows)
    pilots = reference["pilot_calls"] if not name else (pilot_calls() if args.include_pilots else {})
    data = report(before, rows, pilots)
    if args.seal:
        with OUTPUT.open("x", encoding="utf8", newline="\n") as out:
            json.dump(data, out, ensure_ascii=False, indent=2)
            out.write("\n")
    elif not args.replay and data != reference:
        raise ValueError("冻结记录、运行配置或统计结果有差异")
    if args.example:
        actions, reserve = base.ORDER[args.example - 1]
        show_example(next(row for row in rows if row["actions"] == actions and row["reserve"] == reserve
                          and row["guidance"] != args.plain))
    else:
        print(json.dumps(data["metrics"], ensure_ascii=False, indent=2))
        print(json.dumps(data["costs"], ensure_ascii=False, indent=2))


if __name__ == "__main__":
    asyncio.run(main())

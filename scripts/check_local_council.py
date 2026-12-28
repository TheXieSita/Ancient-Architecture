"""Verify the workbench receipt without a model, or exercise an isolated local deployment."""
from __future__ import annotations

import argparse
import asyncio
import json
import math
from pathlib import Path
import re
import shutil
import socket
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from backend import agents, engine, plan_search
from backend.council_adapter import CouncilAdapter
from backend.local_council import MODEL
from scripts import check_local_ui as ui

REPORT = ROOT / "docs/local-council-live.json"


def _require(condition, message):
    if not condition:
        raise ValueError(message)


async def _replay(state, result, options):
    """Recreate each request from accepted choices. No original prompt/output bytes are stored."""
    calls = iter(result["local_receipt"]["turns"])
    opinions = iter(result["opinions"])
    routes = {tuple(o["actions"]): "R" + str(i) for i, o in enumerate(options, 1)}

    async def restore(meta, _system, _prompt, _schema):
        turn = next(calls)
        _require(all(turn[key] == value for key, value in meta.items()), "输入摘要与角色上下文不符")
        if meta["tool"]:
            budget = result["tools"][0]
            vote = {"name": budget["name"], "route": routes[tuple(budget["arguments"]["action_ids"])]}
        else:
            row = next(opinions)
            vote = {"question": row["questions"][0]}
            if row["evidence_ids"]:
                vote["source"] = row["evidence_ids"][0]
            if row["plans"]:
                vote["pair"] = "/".join(routes[tuple(p["action_ids"])] for p in row["plans"])
            if row["replies"]:
                vote["replies"] = {
                    r["opinion_id"]: {"stance": r["stance"], "focus": r["comment"].removeprefix("需核对").removesuffix("。")}
                    for r in row["replies"]
                }
        return json.dumps(vote, ensure_ascii=False)

    fresh = await agents.Council(state, model_factory=lambda: CouncilAdapter(restore)).run()
    for field in ("opinions", "tools", "model_calls", "rounds", "status"):
        _require(fresh[field] == result[field], f"复算的 {field} 与记录不符")
    for saved, replayed in zip(result["plans"], fresh["plans"], strict=True):
        _require({k: v for k, v in saved.items() if k not in {"origin", "route"}} == replayed, "对照方案发生变化")
    print("已按通过校验的引用、工具和角色选择重新生成七次输入，逐项核对输入摘要。")


def verify(record):
    """Validate published, normalized opinions, tool outputs and budgets, not model semantics."""
    _require(record["scenario"] == engine.SCENARIO["version"]
             and record["actions"] == ["survey", "protect"]
             and record["reserves"] == [55001, 12750], "局面或版本已变化")
    state = engine.initial()
    for action in record["actions"]:
        state, _ = engine.execute(state, action)
    state["reserve"] = record["reserves"][0]
    state["revision"] += 1
    _require(plan_search.routes(state)["gap"] == 1, "受阻条件不符")
    state["reserve"] = record["reserves"][1]
    state["revision"] += 1
    options = plan_search.routes(state)["options"]
    result = record["result"]
    _require(result["revision"] == result["record_index"] == state["revision"] and
             result["status"] == "等待用户选择" and result["mode"] == "local" and result["rounds"] == 2,
             "会商模式或版本不符")
    receipt = result["local_receipt"]
    turns = receipt["turns"]
    _require(receipt["model"] == MODEL and 7 <= len(turns) == result["model_calls"] <= agents.MAX_CALLS,
             "模型回执不符")
    for turn in turns:
        duration = turn["seconds"]
        _require(turn["completed"] and turn["role"] in agents.ROLES and
                 math.isfinite(duration) and duration >= 0 and
                 all(re.fullmatch("[a-f0-9]{64}", turn[key]) for key in ("input", "output")), "调用回执不完整")
    tools = result["tools"]
    _require(len(tools) == 3 and tools[0]["role"] == agents.ROLES[2] and
             tools[0]["name"] in ("calculate_plan", "preview_plan"), "预算工具未调用")
    for index, entry in enumerate(tools, 1):
        _require(entry["id"] == "t-" + str(index)
                 and entry["result"] == agents.call_tool(state, entry["name"], entry["arguments"]),
                 "工具返回与场景不符")
    prior = []
    roles = [*agents.ROLES, agents.ROLES[1], agents.ROLES[3]]
    for index, (role, row) in enumerate(zip(roles, result["opinions"], strict=True), 1):
        content = {k: v for k, v in row.items() if k != "id"}
        checked = agents.validate_opinion(content, role, state, prior, tools[:1] if index >= 3 else [])
        _require(row["id"] == "op-" + str(index) and checked == content, "角色或引用不符")
        prior.append(row)
    proposals = prior[-1]["plans"]
    _require({p["route"] for p in result["plans"]} == {"R1", "R2"}, "需同时保留两条候选")
    for p, proposal, tool in zip(result["plans"], proposals, tools[1:], strict=True):
        actions = options[int(p["route"][1:]) - 1]["actions"]
        _require(p["origin"] == "engine" and proposal["action_ids"] == actions and
                 p["preview"] == tool["result"] == engine.preview(state, actions)
                 and p["constraint_check"] == plan_search.compare_plan(state, actions), "候选与规则预演不符")
    if len(turns) == 7:
        asyncio.run(_replay(state, result, options))
    else:
        print("此次包含修复回合。未保存未通过校验的原答，跳过逐次输入复算。")
    print(f"已核对两次预留、{len(turns)} 条调用回执、{len(prior)} 份意见和两案预演。")


def infer():
    node = shutil.which("node")
    if not node or not (ui.DIST / "index.html").is_file():
        raise RuntimeError("需要 Node、本机浏览器与已构建的工作台。")
    base = ROOT / "work/round3/live-council"
    base.mkdir(parents=True, exist_ok=True)
    folder = Path(tempfile.mkdtemp(prefix="session-", dir=base))
    print("隔离验收目录", folder, flush=True)
    with socket.socket() as sink, socket.socket() as candidate:
        sink.bind((ui.LOOPBACK, 0))
        candidate.bind((ui.LOOPBACK, 0))
        port = candidate.getsockname()[1]
        env = ui.environment(folder, port, sink.getsockname()[1])
        env["GUJIAN_TEST_LOCAL_COUNCIL"] = "1"
        output = Path(env["GUJIAN_TEST_OUTPUT"])
        output.mkdir()
        candidate.close()
        with ui.server(folder, env, port):
            subprocess.run([node, Path(__file__).with_suffix(".cjs")], cwd=ROOT, env=env,
                           check=True, timeout=220, stdin=subprocess.DEVNULL)
    return output / "record.json"


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--infer", action="store_true", help="Use the locally installed model in an isolated workbench")
    path = infer() if parser.parse_args().infer else REPORT
    verify(json.loads(path.read_text("utf-8")))

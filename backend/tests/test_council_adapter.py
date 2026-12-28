"""The transport is a stub. No model files, account, project or active server are needed."""
import asyncio
from copy import deepcopy
import json

import pytest

from backend import agents, engine, plan_search
from backend.council_adapter import CouncilAdapter, advantages


def state_after(*actions, reserve=0):
    state = engine.initial()
    state["reserve"] = reserve
    for key in actions:
        state, _ = engine.execute(state, key)
    return state


def sample(shape):
    if shape["type"] == "object":
        return {key: sample(field) for key, field in shape["properties"].items()}
    if shape["type"] == "array":
        return [sample(shape["items"]) for _ in range(shape["minItems"])]
    return shape.get("enum", ["是否还需进一步核对？"])[-1]


class Local:
    def __init__(self, state, guide=True, mutate=None):
        self.calls = []
        self.mutate = mutate
        self.council = agents.Council(state, model_factory=lambda: CouncilAdapter(self.invoke, guidance=guide))

    async def invoke(self, meta, system, user, shape):
        self.calls.append((meta, system, user, shape))
        obj = sample(shape)
        if self.mutate:
            obj = self.mutate(meta, obj)
        if isinstance(obj, str):
            return obj
        return json.dumps(obj, ensure_ascii=False) + " [end of text]"

    def run(self):
        return asyncio.run(self.council.run())


def test_pair_order_and_tools_follow_model_and_use_real_checks():
    state = state_after("roof", "survey", reserve=35_000)
    original = deepcopy(state)
    llm = Local(state)
    result = llm.run()
    assert state == original == llm.council.state
    assert len(llm.calls) == result["model_calls"] == 7
    assert result["rounds"] == 2
    last = result["opinions"][-1]
    assert {r["opinion_id"] for r in last["replies"]} == {"op-1", "op-5", "op-3"}
    assert {r["opinion_id"] for r in result["opinions"][3]["replies"]} == {"op-1", "op-2", "op-3"}
    assert all(p["constraint_check"]["result"] == "frontier" for p in result["plans"])
    # The stub chooses the last possible permutation. No silent sorting or replacement.
    routes = plan_search.routes(state)["options"]
    assert [p["preview"]["action_ids"] for p in result["plans"]] == [r["actions"] for r in reversed(routes)]
    assert "R1 保留原材较多" in last["short_rationale"]
    assert "R2 机动资金较多" in last["short_rationale"]
    assert result["tools"][0]["arguments"]["action_ids"] == routes[-1]["actions"]
    assert all(t["result"] == engine.preview(state, t["arguments"]["action_ids"]) for t in result["tools"])
    assert all(("可验收候选" in prompt) == (meta["role"] in agents.ROLES[2:])
               for meta, _, prompt, _ in llm.calls)


def test_plain_preserves_failed_proposals_and_omits_search():
    state = state_after("survey")
    llm = Local(state, guide=False)
    result = llm.run()
    for _, _, prompt, schema in llm.calls:
        assert "可验收候选" not in prompt
        assert "R1" not in json.dumps(schema)
        assert '"survey"' not in json.dumps(schema)
    assert not result["tools"][0]["result"]["legal"]
    assert [p["preview"]["action_ids"] for p in result["plans"]] == [["wall"], ["wall"]]
    assert all(p["constraint_check"]["result"] == "invalid" for p in result["plans"])


def test_present_actions_in_real_order_and_reject_inconsistent_evidence():
    llm = Local(state_after("roof", "survey"))
    llm.run()
    parsed = json.loads(llm.calls[0][2].splitlines()[0])
    assert parsed["已完成"] == ["屋面处理", "局部调查"]
    broken = state_after("survey")
    broken["evidence_ids"].remove("e-survey")
    with pytest.raises(engine.RuleError, match="不一致"):
        Local(broken).run()


def test_comparison_omits_ties_and_never_assumes_which_route_is_better():
    one = {"retained": 3, "available": 14, "day": 9, "rain_damage": False}
    two = {**one, "retained": 5, "available": 12}
    data = advantages({"x": one, "y": two})
    assert set(data["x"]) == {"available"}
    assert set(data["y"]) == {"retained"}
    assert advantages({"x": one, "y": one}) == {"x": {}, "y": {}}
    two.update(day=8, rain_damage=True)
    swapped = advantages({"x": two, "y": one})
    assert set(swapped["x"]) == {"day", "retained"}
    assert set(swapped["y"]) == {"rain_damage", "available"}


def test_unsurveyed_state_never_discloses_private_findings():
    llm = Local(engine.initial())
    llm.run()
    for _, system, prompt, schema in llm.calls:
        text = system + prompt + json.dumps(schema, ensure_ascii=False)
        assert "e-survey" not in text and "两处节点" not in text
        assert "private_investigation" not in text and "可验收候选" not in text


def test_single_option_never_promotes_an_invalid_comparison():
    state = state_after("survey", reserve=55_000)
    llm = Local(state)
    result = llm.run()
    assert [p["constraint_check"]["result"] for p in result["plans"]] == ["frontier", "invalid"]
    assert result["plans"][0]["preview"]["action_ids"] == plan_search.routes(state)["options"][0]["actions"]
    assert result["plans"][1]["preview"]["action_ids"] == ["wall"]


def test_blocked_state_not_presented_as_ready_and_accepted_state_stops():
    s = state_after("survey", "roof", reserve=55_000)
    result = Local(s).run()
    assert "无可验收路线" in result["opinions"][-1]["short_rationale"]
    assert all(p["title"].startswith("受阻对照") for p in result["plans"])
    assert not any(p["constraint_check"]["result"] == "frontier" for p in result["plans"])
    finished = Local(state_after("roof", "survey", "timber_repair", "wall"))
    with pytest.raises(engine.RuleError, match="已验收"):
        finished.run()
    assert finished.calls == []


@pytest.mark.parametrize("broken", [
    '{"source":"e-roof","source":"e-wall","question":"重复键？"}',
    '{"source":"e-roof","question":"合规吗？","bad":true}',
    '{"source":"e-survey","question":"伪造引用？"}',
    '{"source":"e-roof","question":"是否需要十二天？"}',
    '{"source":"e-roof","question":"   "}',
    '{"source":"e-roof","question":"金额是一百元吗？"}',
    '{"source":"e-roof","question":"以 verified_routes 为准吗？"}',
    '{"source":"e-roof","question":"问一句？再问一句？"}',
    "not JSON",
])
def test_bad_turns_get_original_single_repair_only(broken):
    llm = Local(engine.initial(), mutate=lambda *_: broken)
    with pytest.raises(engine.RuleError, match="修复一次"):
        llm.run()
    assert len(llm.calls) == 2 and "需纠正" in llm.calls[1][2]
    assert llm.council.opinions == [] and llm.council.tools == []


def test_missing_reply_and_unknown_pair_cannot_get_filled_in():
    def remove_reply(meta, obj):
        if meta["role"] == agents.ROLES[-1]:
            obj["replies"].pop("op-2")
        return obj

    def unknown_pair(meta, obj):
        if meta["role"] == agents.ROLES[-1]:
            obj["pair"] = "R1/R3"
        return obj

    for mutate in (remove_reply, unknown_pair):
        llm = Local(state_after("survey"), mutate=mutate)
        with pytest.raises(engine.RuleError, match="修复一次"):
            llm.run()
        assert len(llm.calls) == 6 and len(llm.council.opinions) == 3


def test_bad_tool_does_not_run_or_get_replaced():
    def unknown_tool(meta, obj):
        if meta["tool"]:
            obj["name"] = "run"
        return obj

    llm = Local(state_after("survey"), mutate=unknown_tool)
    with pytest.raises(engine.RuleError, match="工具选择无效"):
        llm.run()
    assert len(llm.calls) == 3 and llm.council.tools == []


def test_original_call_limit_is_still_enforced(monkeypatch):
    monkeypatch.setattr(agents, "MAX_CALLS", 2)
    llm = Local(state_after("survey"))
    with pytest.raises(engine.RuleError, match="调用上限"):
        llm.run()
    assert len(llm.calls) == 2


def test_replay_checks_input_hash_counts_and_receipts_without_loading_a_model(monkeypatch):
    from scripts import measure_adapter as measure

    def forbidden(*_):
        raise AssertionError("复算不能调用本地或外部模型")

    monkeypatch.setattr(measure.base.rt, "verify_installation", forbidden)
    monkeypatch.setattr(agents, "HTTPModel", forbidden)
    monkeypatch.setattr(measure.base, "generate",
                        lambda system, user, schema, stamp: json.dumps(sample(schema), ensure_ascii=False))
    rows = [asyncio.run(measure.trial(a, b, g)) for a, b, g in measure.base.rows()]
    monkeypatch.setattr(measure.base, "generate", forbidden)
    asyncio.run(measure.verify(rows))
    assert measure.metrics(rows)["search"]["engine_supplied_pairs"] == 3
    assert measure.metrics(rows)["plain"]["model_written_sequences"] == 8
    assert measure._costs(rows)["calls"] == 56
    for field, wrong in (("input", "bad"), ("seconds", -1)):
        broken = deepcopy(rows)
        broken[0]["calls"][0][field] = wrong
        with pytest.raises((ValueError, AssertionError)):
            asyncio.run(measure.verify(broken))
    changed = deepcopy(rows)
    changed[0]["tools"][0]["result"]["cost"] += 1
    with pytest.raises(ValueError, match="不匹配"):
        asyncio.run(measure.verify(changed))
    with pytest.raises(ValueError):
        asyncio.run(measure.verify(rows[:-1]))


def test_every_zero_reserve_history_is_read_only_and_stops_after_acceptance():
    def walk(state):
        yield state
        for key in engine.ACTIONS:
            if not engine.reasons(state, key):
                yield from walk(engine.execute(state, key)[0])

    histories = list(walk(engine.initial()))
    assert len(histories) == 72
    for state in histories:
        original = deepcopy(state)
        llm = Local(state)
        if engine.acceptance(state)["passed"]:
            with pytest.raises(engine.RuleError, match="已验收"):
                llm.run()
            assert not llm.calls
        else:
            result = llm.run()
            assert all(not set(p["preview"]["action_ids"]).intersection(state["done"])
                       for p in result["plans"])
            if state["surveyed"]:
                assert any(p["constraint_check"]["result"] == "frontier" for p in result["plans"])
            else:
                assert all("e-survey" not in prompt for _, _, prompt, _ in llm.calls)
        assert state == original == llm.council.state


def test_frozen_replay_does_not_need_a_local_runtime_or_external_service(monkeypatch, capsys):
    from scripts import measure_adapter as measure
    from backend import model

    def forbidden(*_args, **_kwargs):
        raise AssertionError("回放不能启动本机推理或访问远端服务")

    monkeypatch.setattr(measure.base.rt, "verify_installation", forbidden)
    monkeypatch.setattr(measure.base, "generate", forbidden)
    monkeypatch.setattr(model.HTTPModel, "__init__", forbidden)
    before = asyncio.run(measure.baseline())
    sealed = measure.base.read(measure.OUTPUT)
    rows = sealed["results"]
    asyncio.run(measure.verify(rows))
    assert measure.report(before, rows, sealed["pilot_calls"]) == sealed
    assert sealed["metrics"]["plain"]["eligible"] == 2
    assert sealed["metrics"]["search"]["eligible"] == 3
    assert sealed["metrics"]["search"]["pair_cues_unchanged"] == 0
    assert sealed["costs"]["new_inference"]["calls"] == 154
    for row in rows:
        measure.show_example(row)
        out = capsys.readouterr().out
        if row["actions"] == ["survey", "roof"]:
            assert "最低预算缺口 5000 元" in out
            assert "后续支出" not in out and "可供比较" not in out
        elif row["guidance"]:
            assert out.count("可供比较") == 2
            assert out.count("您更看重保留原材较多还是机动资金较多？") == 1

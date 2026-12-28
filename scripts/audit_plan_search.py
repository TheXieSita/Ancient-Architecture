"""Offline differential test of the six-action teaching scenario.

Run with -B. By default nothing is saved. Use --write to refresh the two
reports, --check to compare deterministic results or --bench to time routes.
Only the two pure modules are imported, without running any package setup.
"""
from __future__ import annotations

import argparse
import itertools
import json
import platform
import sys
from collections import Counter, defaultdict
from copy import deepcopy
from importlib.util import module_from_spec, spec_from_file_location
from math import ceil
from pathlib import Path
from statistics import median
from time import perf_counter_ns
from types import ModuleType
from typing import NamedTuple

ROOT = Path(__file__).resolve().parents[1]
REPORT = ROOT / "docs" / "plan-search"


def load_modules():
    package = ModuleType("_plan_search_audit")
    package.__path__ = []
    sys.modules[package.__name__] = package
    for name in ("engine", "plan_search"):
        spec = spec_from_file_location(
            f"{package.__name__}.{name}", ROOT / "backend" / f"{name}.py"
        )
        module = module_from_spec(spec)
        setattr(package, name, module)
        sys.modules[spec.name] = module
        spec.loader.exec_module(module)
    return package.engine, package.plan_search


engine, search = load_modules()

# An independently encoded v1.0.0 reference. Never ask the production engine
# which permutations are reachable, what an event costs or which plans win.
CAP = 200_000
PRICE = {
    "protect": (10_000, 1), "survey": (15_000, 3), "roof": (55_000, 6),
    "timber_repair": (65_000, 10), "timber_replace": (40_000, 5),
    "wall": (25_000, 4),
}
TIMBER = {"timber_repair", "timber_replace"}
PRESETS = ("retain", "efficient")


class Score(NamedTuple):
    spent: int
    day: int
    retained: int
    rain_damage: bool


def evaluate(history):
    """Evaluate a permutation from scratch using completion times, not DFS."""
    ends = {}
    day = spent = 0
    for action in history:
        if action in TIMBER and (
            "survey" not in ends or not ({"roof", "protect"} & ends.keys())
            or TIMBER & ends.keys()
        ):
            return None
        if action == "wall" and ("roof" not in ends or not TIMBER & ends.keys()):
            return None
        cost, days = PRICE[action]
        spent += cost
        day += days
        ends[action] = day
    # Wall always follows the roof and timber, so rain has already resolved
    # before it starts. A cover completed exactly on day 8 is too late.
    rain = day >= 8 and min(ends.get("roof", 99), ends.get("protect", 99)) >= 8
    if rain and "wall" in ends:
        spent += 15_000
        day += 2
    if spent > CAP or day > 30:
        return None
    return Score(spent, day, 8 if "timber_replace" in ends else 10, rain)


def enumerate_histories():
    histories = {}
    for size in range(len(PRICE) + 1):
        for history in itertools.permutations(PRICE, size):
            score = evaluate(history)
            if score is not None:
                histories[history] = score
    return histories


def better(a, b):
    return (a != b and a.spent <= b.spent and a.day <= b.day
            and a.retained >= b.retained and (not a.rain_damage or b.rain_damage))


def require(ok, *context):
    if not ok:
        raise AssertionError(context)


def production_states(histories):
    """Replay and verify every transition, including omitted and extra edges."""
    require(set(engine.ACTIONS) == set(PRICE) and engine.SCENARIO["budget"] == CAP
            and engine.SCENARIO["deadline"] == 30
            and engine.SCENARIO["version"] == "1.0.0", "update the v1.0.0 oracle")
    states = {(): engine.initial()}
    for prefix, score in histories.items():
        if prefix:
            states[prefix], _ = engine.execute(states[prefix[:-1]], prefix[-1])
        state = states[prefix]
        wanted = {
            "day": score.day, "spent": score.spent, "reserve": 0,
            "revision": len(prefix), "protected": "protect" in prefix,
            "surveyed": "survey" in prefix, "roof_fixed": "roof" in prefix,
            "timber_fixed": bool(TIMBER.intersection(prefix)), "wall_fixed": "wall" in prefix,
            "rain_damage": score.rain_damage, "replaced": 10 - score.retained,
            "done": list(prefix), "events": ["rain-8"] if score.day >= 8 else [],
            "evidence_ids": ["e-roof", "e-timber", "e-wall", "e-weather"]
                            + (["e-survey"] if "survey" in prefix else []),
        }
        require(state == wanted, prefix, state, wanted)
        require(engine.acceptance(state)["passed"] == ("wall" in prefix), prefix)
        for action in PRICE:
            legal = not engine.reasons(state, action)
            require(legal == (prefix + (action,) in histories), prefix, action, legal)
    return states


def verify_routes(space, completions, reserve):
    groups = defaultdict(list)
    for path, score in completions.items():
        if score.spent + reserve <= CAP:
            groups[score].append(path)
    if not groups:
        need = min(s.spent for s in completions.values()) + reserve - CAP
        require(space == {"status": "blocked", "gap": need, "feasible": 0,
                          "outcomes": 0, "options": []}, space, need)
        return set()
    front = {s for s in groups if not any(better(other, s) for other in groups)}
    require(space["status"] == "ready" and space["outcomes"] == len(groups)
            and space["feasible"] == sum(map(len, groups.values())), space, groups)
    found = []
    for item in space["options"]:
        result = Score(*(item[key] for key in Score._fields))
        require(result in front and tuple(item["actions"]) in groups[result]
                and item["count"] == len(groups[result])
                and item["available"] == CAP - result.spent - reserve, item, groups)
        found.append(result)
    require(found == sorted(front, key=lambda s: (-s.retained, s.spent, s.day)), found, front)
    return front


def verify_comparisons(state, space, suffixes, front, counts):
    """Check every suffix, including every alternate ordering with equal results."""
    for path, score in suffixes.items():
        ids = list(path)
        verdict = search.compare_plan(state, ids, space)
        require(ids == list(path), "compare_plan changed ids")
        if score.spent + state["reserve"] > CAP:
            expected = "invalid"
            require(verdict.get("problems"), verdict)
        elif "wall" not in path:
            expected = "incomplete"
            require(verdict.get("missing"), verdict)
        elif score in front:
            expected = "frontier"
        else:
            expected = "alternative"
            alt = suffixes.get(tuple(verdict.get("actions", [])))
            require(alt in front and better(alt, score)
                    and verdict["savings"] == score.spent - alt.spent
                    and verdict["days"] == score.day - alt.day
                    and verdict["extra"] == alt.retained - score.retained, path, verdict)
        require(verdict["result"] == expected, path, score, verdict, expected)
        counts[expected] += 1


def summarize_case(state, space, suffixes, front, witnesses):
    """Compare sets of attainable outcomes, with no invented user preference."""
    ready = bool(front)
    presented = [suffixes[tuple(o["actions"])] for o in space["options"]]
    stats = Counter(cases=1, ready=int(ready), blocked=int(not ready),
                    dynamic_paths=space["feasible"], dynamic_outcomes=space["outcomes"],
                    dynamic_front=len(presented), dynamic_dominated=sum(s not in front for s in presented),
                    dynamic_front_paths=sum(o["count"] for o in space["options"]))
    presets = engine.plans(state)
    require(tuple(p["id"] for p in presets) == PRESETS, presets)
    covered = set()
    legal_scores = []
    for preset in presets:
        label = preset["id"]
        for field in ("legal", "invalid", "invalid_but_ready", "front", "dominated",
                      "saved_yuan", "saved_days", "avoided_rain"):
            stats[label + "_" + field] = 0
        preview = preset["preview"]
        path = tuple(preview["action_ids"])
        score = suffixes.get(path)
        legal = score is not None and score.spent + state["reserve"] <= CAP
        require(legal == preview["legal"] and "wall" in path, preset)
        if not legal:
            stats[label + "_invalid"] += 1
            stats[label + "_invalid_but_ready"] += int(ready)
            continue
        require(preview["acceptance"]["passed"] and preview["end_day"] == score.day
                and CAP - preview["remaining"] == score.spent
                and preview["acceptance"]["retained"] == score.retained, preset, score)
        legal_scores.append(score)
        stats[label + "_legal"] += 1
        if score in front:
            covered.add(score)
            stats[label + "_front"] += 1
            continue
        stats[label + "_dominated"] += 1
        alts = [s for s in front if better(s, score)]
        # Every dominated preset has a unique strictly better outcome in v1.
        require(len(alts) == 1, label, path, alts)
        alt = alts[0]
        stats[label + "_saved_yuan"] += score.spent - alt.spent
        stats[label + "_saved_days"] += score.day - alt.day
        stats[label + "_avoided_rain"] += int(score.rain_damage and not alt.rain_damage)
        if state["reserve"] == 0:
            chosen = next(p for p in space["options"] if tuple(p["actions"]) in suffixes
                          and suffixes[tuple(p["actions"])] == alt)
            witnesses.append({
                "history": state["done"], "preset": label, "actions": list(path),
                "score": score._asdict(), "max_reserve": CAP - score.spent,
                "alternative": chosen["actions"], "alternative_score": alt._asdict(),
                "alternative_max_reserve": CAP - alt.spent,
            })
    stats.update(
        preset_front=len(covered), missed_front=len(front - covered),
        missed_cases=int(bool(front - covered)), ready_no_preset=int(ready and not legal_scores),
        ready_no_front_preset=int(ready and not covered),
        beats_both=int(len(legal_scores) == 2 and any(
            all(better(s, p) for p in legal_scores) for s in front
        )),
    )
    return stats


def audit():
    histories = enumerate_histories()
    states = production_states(histories)
    # A nonnegative reserve only filters paths. All prefix costs are included,
    # so a threshold also captures every change to an incomplete plan's legality.
    cuts = sorted({CAP - s.spent for s in histories.values()})
    weights = {hi: hi - lo for lo, hi in zip([-1] + cuts[:-1], cuts, strict=True)}
    probes = sorted({0} | {b + d for b in cuts for d in (-1, 0, 1) if 0 <= b + d <= CAP})
    statuses, comparisons, witnesses = Counter(), Counter(), []
    zero, sampled, integer, unique = Counter(), Counter(), Counter(), Counter()
    decision_states = {}
    for history, initial in states.items():
        suffixes = {h[len(history):]: s for h, s in histories.items() if h[:len(history)] == history}
        # Only the FIRST accepted endpoint is a route. Some raw engine calls
        # can apply optional protection after acceptance. Check these separately.
        completions = {p: s for p, s in suffixes.items() if p and p[-1] == "wall"}
        for reserve in probes:
            if initial["spent"] + reserve > CAP:
                break
            state = deepcopy(initial)
            state["reserve"] = reserve
            original = deepcopy(state)
            try:
                space = search.routes(state)
                statuses[space["status"]] += 1
                if "survey" not in history:
                    require(space == {"status": "pending"}, space)
                    require(search.compare_plan(state, []) == {"result": "pending"}, history)
                elif "wall" in history:
                    require(space == {"status": "finished"}, space)
                    for ids in ([], ["protect"]):
                        require(search.compare_plan(state, ids) == {"result": "finished"}, ids)
                else:
                    front = verify_routes(space, completions, reserve)
                    original_space = deepcopy(space)
                    verify_comparisons(state, space, suffixes, front, comparisons)
                    require(space == original_space, "compare_plan changed route results")
                    case = summarize_case(state, space, suffixes, front, witnesses)
                    sampled.update(case)
                    key = (frozenset(history), histories[history], reserve)
                    if key in decision_states:
                        require(decision_states[key] == (space, case), "order-sensitive results", key)
                    else:
                        decision_states[key] = (space, case)
                        if reserve == 0:
                            unique.update(case)
                    if reserve == 0:
                        zero.update(case)
                    if reserve in weights:
                        integer.update({k: v * weights[reserve] for k, v in case.items()})
                require(original == state, "input changed")
            except Exception as exc:
                raise AssertionError((history, reserve, str(exc))) from exc
    expected = sum(CAP + 1 - s.spent for h, s in histories.items() if "survey" in h and "wall" not in h)
    require(integer["cases"] == expected, "incomplete budget partition", integer, expected)
    first = sum(h[-1:] == ("wall",) for h in histories)
    pending = sum("survey" not in h for h in histories)
    return {
        "scenario": {"id": engine.SCENARIO["id"], "version": engine.SCENARIO["version"],
                     "budget_yuan": CAP, "deadline_days": 30},
        "histories": {"total": len(histories), "pending": pending, "open": zero["cases"],
                      "first_accepted": first, "after_accepted": len(histories) - pending - zero["cases"] - first},
        "reserve_breakpoints": cuts, "reserve_probes": probes,
        "checked_routes": dict(statuses), "checked_suffixes": dict(comparisons),
        "zero_reserve": dict(zero), "zero_reserve_unique": dict(unique),
        "probe_cases": dict(sampled),
        "integer_reserve_partition": dict(integer), "witnesses": witnesses,
    }


def benchmark(rounds=50):
    """Time warm in-process calls. Do not impose machine-dependent pass criteria."""
    states = production_states(enumerate_histories())
    cases = [s for h, s in states.items() if "survey" in h and "wall" not in h]
    durations = []
    for state in cases:
        search.routes(state)
    for _ in range(rounds):
        for state in cases:
            start = perf_counter_ns()
            search.routes(state)
            durations.append(perf_counter_ns() - start)
    durations.sort()
    return {
        "python": platform.python_version(), "platform": sys.platform,
        "rounds": rounds, "calls": len(durations),
        "median_ms": round(median(durations) / 1e6, 4),
        "p95_ms": round(durations[ceil(0.95 * len(durations)) - 1] / 1e6, 4),
        "max_ms": round(durations[-1] / 1e6, 4),
    }


def markdown(data, timing):
    z = data["zero_reserve"]
    u = data["zero_reserve_unique"]
    p = data["probe_cases"]
    w = data["integer_reserve_partition"]
    routes = data["checked_routes"]
    suffixes = data["checked_suffixes"]

    def row(title, cases):
        return (f"| {title} | {cases['cases']:,} | {cases['ready']:,} | {cases['blocked']:,} "
                f"| {cases['preset_front']:,} | {cases['dynamic_front']:,} "
                f"| {cases['ready_no_preset']:,} |")

    return rf"""# 听雨书院 · 方案搜索验收

**搜索的收益是补齐选择。** 零预留下，调查后尚未验收的 {z['cases']} 条行动历史共有 {z['dynamic_front']} 个非劣结果，两条预设合计覆盖 {z['preset_front']} 个，搜索补出 {z['missed_front']} 个。没有一个局面能用同一方案同时严格胜过两条可行预设。

非劣表示找不到另一条达标路线能在支出、完工日、保留件数和雨损四项上都不差，且至少一项更好。不同取舍并列展示。同一局面内，四项相同的不同顺序只算一个结果。

## 在书院试算一元的差别

新建教学档案，先完成「局部调查」。打开灵灵，问「如果预留 55,001 元够吗？」再问「那再少留一元呢？」。当前局面最低总支出 145,000 元，预算上限 200,000 元，预留上限为 55,000 元。第一次差一元，第二次刚好够。读数附带档案版本，在「比较方案」里检查实际约束，它仍是原值。

预留只改变可用预算。若已有可验收路线，最低总支出必然存在于非劣结果中。若搜索只返回缺口，可用当前预留减去缺口反推上限。未完成调查、已经验收或零预留下也没有可用路线时，分别说明原因。输入框尚未应用的金额不参与试算。新问题跨档案或版本时不继承前次试算。

运行 `python -B scripts/check_reserve_trials.py`。脚本将实际 TypeScript 试算与独立排列枚举逐项比较。覆盖调查前 225 组、有解 546 组、预算或其他条件受阻 516 组、验收后 342 组，合计 1,629 组与 4,815 次生成提问。它核查金额、限制与状态不变性。自由口语另见[单元测试](../frontend/unit/liveFacts.test.ts)和[浏览器回归](../frontend/tests/lingling.spec.ts)。

## 哪些局面有收益

| 统计口径 | 局面数 | 有解 | 无解 | 预设合计覆盖的非劣结果 | 搜索覆盖的非劣结果 | 两预设均不可行但有解 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
{row("零预留，按历史", z)}
{row("零预留，合并等价局面", u)}
{row("实测预算边界，按历史", p)}
{row("整数预留区间推算，按历史", w)}

| 比较对象 | 零预留下可严格改进 / 可行 | 实测预算边界下可严格改进 / 可行 | 每次改进 |
| --- | ---: | ---: | --- |
| 保留优先 | {z['retain_dominated']} / {z['retain_legal']} | {p['retain_dominated']} / {p['retain_legal']} | 省 10,000 元、1 天，保留量与雨损相同 |
| 节用优先 | {z['efficient_dominated']} / {z['efficient_legal']} | {p['efficient_dominated']} / {p['efficient_legal']} | 省 5,000 元、1 天，保留量相同且免新增雨损 |
| 搜索给出的各个非劣结果 | {z['dynamic_dominated']} / {z['dynamic_front']} | {p['dynamic_dominated']} / {p['dynamic_front']} | 按四项指标逐一复核 |

只比较仍可行的预设。七条零预留改进记录中，四条发生在木构件处理后，另一预设也能给出同样的非劣结果。因此两条预设合看只遗漏三个结果。每条记录的具体行动和预留上限见 [原始统计](plan-search.json) 中的 `witnesses`。同一局可能依次经过多个待决局面，节省额不能累加成一次工程收益。

### 先调查，后处理屋面

第 3 天刚完成调查。节用预设直接处理屋面，第 9 天才完工，跨过第 8 天的雨，墙体加价 15,000 元并多用 2 天。先花 10,000 元、1 天防护，再处理屋面、局部替换、处理墙体，总支出从 150,000 元降至 145,000 元，完工从第 20 天提前到第 19 天，两者都保留 8 件。

应急预留在 **50,001 至 55,000 元** 时，两条预设均超预算，上述路线可达标。预留 55,000 元时刚好用尽可动用预算，55,001 元时返回缺口 1 元，此时没有可推荐路线。

### 屋面和调查均已完成

若屋面先完工，再调查，删去保留预设中的临时防护后仍保留 10 件，支出从 170,000 元降至 160,000 元，完工从第 24 天提前到第 23 天。若先调查再做屋面，既有雨损无法逆转，删去事后防护仍可将 185,000 元、第 26 天改为 175,000 元、第 25 天。

## 核验方法与边界

- 只测听雨书院 1.0.0，预算 20 万元，工期 30 天。用独立写出的价格、前置条件、完工时刻和雨损公式逐个检查六个动作的所有不重复排列，包括空序列。再用实际规则引擎重放全部合法前缀、检查每条可选边，用 `engine.plans` 的真实预设对比。
- 合法历史共 72 条，调查前 5 条，调查后未验收 39 条，首次验收 24 条，验收后仍能补防护 4 条。搜索到首次验收即停。零预留下，将已完成动作集合、工期、支出、保留量与雨损都相同的历史合并，得到 {u['cases']} 种待决局面，结果相同才合并。
- 从所有合法前缀的剩余预算取 {len(data['reserve_breakpoints'])} 个断点，加上相邻 1 元和零预留，在 0 至 200,000 元内共 {len(data['reserve_probes'])} 个值。只测试当前历史仍能抵达的组合。共实测 {sum(routes.values()):,} 组，含 {routes['pending']} 组调查前与 {routes['finished']} 组已验收。表中仅计调查后未验收组。
- 预留只影响是否超预算，费用均非负。相邻断点之间，合法序列和四项指标不变。用各区间上端点的结果乘以区间内整数金额数，得出整数预留统计。区间首段从零起，之后均左开右闭。未逐元调用搜索，金额范围也未假定为界面允许的输入范围。
- 实测 {p['dynamic_paths']} 条首次达标续行路线，合并同分后有 {p['dynamic_outcomes']} 个结果，其中 {p['dynamic_front']} 个非劣结果对应 {p['dynamic_front_paths']} 条路线。对零预留下可达的每条后缀逐个施加预算边界，核对共 {sum(suffixes.values()):,} 次，其中同属非劣 {suffixes['frontier']} 次、有更好替代 {suffixes['alternative']} 次、未完成 {suffixes['incomplete']:,} 次、违反预算 {suffixes['invalid']:,} 次。后缀允许检查验收后补防护，故与首次达标数口径不同。
- 初次核验发现验收后补防护会被标为非劣，修正后返回 `finished`。回归测试另覆盖调查信息隔离、输入不变、畸形参数、互斥行动、无法通过减预留解决的合成局面和公开预检冲突。合成局面不计入表格。
- 本机 {timing['platform']}、Python {timing['python']}，每条零预留待决历史先预热一次，再各测 {timing['rounds']} 次。共 {timing['calls']:,} 次进程内 `routes` 调用，中位数 {timing['median_ms']} 毫秒，95% 的调用不超过 {timing['p95_ms']} 毫秒。计时排除模块加载、页面、模型和网络。

此处只衡量固定教学规则内的路线覆盖。没有接触用户、数据库或外部模型，无法由这些计数推断真实使用频率、模型能力、历史真实性或施工效果。场景规模很小，未验证扩展到更多行动的性能。

## 本机复算

```powershell
.\.venv\Scripts\python.exe -B backend/tests/test_plan_search.py
.\.venv\Scripts\python.exe -B scripts/audit_plan_search.py --check
.\.venv\Scripts\python.exe -B scripts/audit_plan_search.py --bench
```

脚本默认只复算。加 `--check` 对照现有两份报告，保留原计时样本，加 `--bench` 单独重新计时。仅 `--write` 重写报告。
"""


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true", help="verify saved results without writing")
    mode.add_argument("--write", action="store_true", help="refresh JSON and Markdown including timing")
    parser.add_argument("--bench", action="store_true", help="also time in-process calls")
    args = parser.parse_args()
    data = audit()
    json_path, md_path = REPORT.with_suffix(".json"), REPORT.with_suffix(".md")
    if args.check:
        saved = json.loads(json_path.read_text(encoding="utf-8"))
        timing = saved.pop("benchmark")
        require(saved == data, "saved audit differs", str(json_path))
        require(md_path.read_text(encoding="utf-8") == markdown(data, timing),
                "saved narrative differs", str(md_path))
    if args.bench or args.write:
        timing = benchmark()
        print("benchmark", json.dumps(timing))
    if args.write:
        report = json.dumps({**data, "benchmark": timing}, ensure_ascii=False, indent=2)
        json_path.write_text(report + "\n", encoding="utf-8", newline="\n")
        md_path.write_text(markdown(data, timing), encoding="utf-8", newline="\n")
    print("routes", data["checked_routes"])
    print("suffixes", data["checked_suffixes"])
    for key in ("zero_reserve", "zero_reserve_unique", "probe_cases", "integer_reserve_partition"):
        case = data[key]
        print(key, "cases", case["cases"], "preset/front", case["preset_front"],
              "/", case["dynamic_front"], "ready without presets", case["ready_no_preset"])
    print("OK")


if __name__ == "__main__":
    main()

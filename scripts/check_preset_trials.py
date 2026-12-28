"""Offline differential check of the two displayed presets. Run with python -B."""
from __future__ import annotations

from collections import Counter
from copy import deepcopy
import json
from pathlib import Path
import subprocess
import sys
from typing import NamedTuple

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from backend.plan_explanation import workbench_plans
from scripts import audit_plan_search as oracle


# Keep the reference order independent of both engine.plans and the search.
PRESETS = {
    "A": ("retain", "保留优先", ("protect", "survey", "roof", "timber_repair", "wall")),
    "B": ("efficient", "节用优先", ("roof", "survey", "timber_replace", "wall")),
}
CHECK = """
import {buildSync} from 'esbuild';
import {readFileSync} from 'node:fs';
const [js]=buildSync({entryPoints:['src/features/tingyu/liveFacts.ts'], bundle:true,
  platform:'node', format:'esm', write:false, logLevel:'error'}).outputFiles;
const {readAccount}=await import('data:text/javascript;base64,'+Buffer.from(js.contents).toString('base64'));
function freeze(value) {
  if(value && typeof value==='object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}
const rows=JSON.parse(readFileSync(0,'utf8'));
const output=rows.map(row=>{
  const {state,routes,plans,questions}=freeze(row);
  let last;
  return questions.map(([q,follow])=>{
    last=freeze(readAccount(q,state,routes,follow?last:undefined,plans));
    return last;
  });
});
process.stdout.write(JSON.stringify(output));
"""


class Query(NamedTuple):
    text: str
    card: str
    reserve: int
    follow: bool = False


def check_plans(prefix, histories, plans, reserve):
    limits = {}
    done = set(prefix)
    if done & oracle.TIMBER:
        done.update(oracle.TIMBER)  # Either timber decision rules out the other.
    for (card, (pid, title, order)), plan in zip(PRESETS.items(), plans, strict=True):
        todo = tuple(a for a in order if a not in done)
        preview = plan["preview"]
        oracle.require((plan["id"], plan["title"], tuple(preview["action_ids"])) == (pid, title, todo),
                       prefix, card, plan)
        if "survey" not in prefix or "wall" in prefix:
            if "survey" not in prefix:
                oracle.require("budget_gap" not in plan, prefix, card, plan)
            continue
        score = histories[prefix + todo]
        limit = limits[card] = oracle.CAP - score.spent
        if reserve > limit:
            gap = dict(needed=reserve - limit, total_spent=score.spent, total_days=score.day, max_reserve=limit)
            oracle.require(not preview["legal"] and plan.get("budget_gap") == gap, prefix, card, gap, plan)
        else:
            oracle.require(preview["legal"] and preview["acceptance"]["passed"]
                           and preview["cost"] == score.spent - histories[prefix].spent
                           and preview["remaining"] == limit and preview["end_day"] == score.day
                           and "budget_gap" not in plan, prefix, card, score, plan)
    if limits:
        # Only the unqualified question may use the cheapest accepted permutation.
        limits["global"] = oracle.CAP - min(s.spent for path, s in histories.items()
                                            if path[-1:] == ("wall",) and path[:len(prefix)] == prefix)
    return limits


def questions(limits, reserve):
    for card, (_, title, _) in PRESETS.items():
        yield Query(f"方案{card}现在预算够吗？", card, reserve)
        yield Query(f"{title}最多能留多少应急款？", card, reserve)
        if limits:
            limit = limits[card]
            yield Query(f"按{title}预留{limit - 1}元够吗？", card, limit - 1)
            yield Query("那再多留一元呢？", card, limit, True)
            yield Query("那再多留一元呢？", card, limit + 1, True)
    if limits:
        amount = limits["global"]
        yield Query(f"如果预留{amount}元够吗？", "global", amount)
        yield Query("那方案 A 呢？", "A", amount, True)
        yield Query("那方案 B 呢？", "B", amount, True)
        yield Query("全局最多能预留多少？", "global", amount, True)


def cases():
    histories = oracle.enumerate_histories()
    cuts = {oracle.CAP - score.spent for score in histories.values()}
    probes = sorted({0} | {cut + d for cut in cuts for d in (-1, 0, 1)})
    for prefix, initial in oracle.production_states(histories).items():
        for reserve in probes:
            if reserve > oracle.CAP - histories[prefix].spent:
                break
            state = deepcopy(initial)
            state["reserve"] = reserve
            plans, routes = workbench_plans(state), oracle.search.routes(state)
            oracle.require(state == dict(initial, reserve=reserve), "state changed", prefix, reserve)
            limits = check_plans(prefix, histories, plans, reserve)
            status = ("pending" if "survey" not in prefix else "finished" if "wall" in prefix else
                      "ready" if reserve <= limits["global"] else "blocked")
            oracle.require(routes["status"] == status, prefix, reserve, routes)
            queries = list(questions(limits, reserve))
            row = dict(state=oracle.engine.visible(state), plans=plans, routes=routes,
                       questions=[(q.text, q.follow) for q in queries])
            yield row, limits, queries


def verify(state, limits, q, reply):
    context = (state["done"], state["reserve"], q, limits, reply)
    oracle.require(reply and reply["trial"], *context)
    text = reply["text"]
    label = [f'第 {state["revision"]} 版', f'只读试算，实际预留 ¥{state["reserve"]:,} 未改动']
    pid = None
    if q.card in PRESETS:
        pid, title, _ = PRESETS[q.card]
        label.append(f"方案 {q.card}「{title}」")
    oracle.require(all(s in text for s in label), *context)
    if not limits:
        message = "已通过验收" if state["surveyed"] else "先完成局部调查"
        oracle.require(message in text and text.count("¥") == 1 and reply.get("reserve") is None
                       and "最多可预留" not in text and "刚好够验收" not in text, *context)
        return
    limit = limits[q.card]
    basis = "该方案全程总支出" if pid else "满足验收的最低总支出"
    oracle.require(reply.get("planId") == pid and reply.get("reserve") == q.reserve
                   and f"总预算 ¥{oracle.CAP:,}，{basis} ¥{oracle.CAP - limit:,}，最多可预留 ¥{limit:,}。" in text
                   and text.count("总支出") == 1, *context)
    if not q.text.startswith("全局最多"):
        margin = limit - q.reserve
        result = (f"还差 ¥{-margin:,}。" if margin < 0 else f"还余 ¥{margin:,}。" if margin else "刚好够验收。")
        oracle.require(result in text and f"¥{q.reserve:,}，" in text
                       and sum(text.count(s) for s in ("还差", "还余", "刚好够验收")) == 1, *context)


def main():
    inputs, expected, queries = zip(*cases(), strict=True)
    actual = json.loads(subprocess.check_output(
        ["node", "--input-type=module", "-e", CHECK], cwd=ROOT / "frontend",
        input=json.dumps(inputs, ensure_ascii=False).encode()))
    counts, gaps = Counter(), Counter()
    example = None
    for row, limits, batch, replies in zip(inputs, expected, queries, actual, strict=True):
        state = row["state"]
        status = row["routes"]["status"]
        counts[status] += 1
        for q, reply in zip(batch, replies, strict=True):
            verify(state, limits, q, reply)
        if status == "ready":
            gaps.update(card for card in PRESETS if state["reserve"] > limits[card])
        if state["done"] == ["survey"] and state["reserve"] == 55_000:
            example = {key: state["reserve"] - limit for key, limit in limits.items()}
    oracle.require(example == {"A": 25_000, "B": 5_000, "global": 0}, "survey / 55000", example)
    print(f'调查后预留 55,000 元，方案 A 差 {example["A"]:,} 元，方案 B 差 {example["B"]:,} 元，全局刚好够。')
    print(f"指定方案与独立枚举一致，{len(inputs):,} 组局面与约束，{sum(map(len, actual)):,} 条问答。")
    print(dict(counts), "全局能验收但指定方案超预算", dict(gaps))


if __name__ == "__main__":
    main()

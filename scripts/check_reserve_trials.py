"""Compare the real TypeScript reserve assistant with the independent permutation oracle."""
from __future__ import annotations

from collections import Counter
import json
from pathlib import Path
import subprocess
import tempfile

if __package__:
    from . import audit_plan_search as oracle
else:
    import audit_plan_search as oracle


FRONT = Path(__file__).resolve().parents[1] / "frontend"
BUNDLE = """require("esbuild").buildSync({
  entryPoints:["src/features/tingyu/liveFacts.ts"], outfile:process.argv[1],
  platform:"node", format:"cjs", bundle:true, logLevel:"error"
})"""
CHECK = """
const {readAccount}=require(process.argv[1]);
const rows=JSON.parse(require('node:fs').readFileSync(0,'utf8'));
const result=rows.map(({account,routes,questions})=>{
  const before=JSON.stringify({account,routes});
  const readings=questions.map(q=>readAccount(q,account,routes));
  if(before!==JSON.stringify({account,routes}))throw Error("Trial changed the record");
  return readings;
});
process.stdout.write(JSON.stringify(result));
"""


def cases():
    histories = oracle.enumerate_histories()
    states = oracle.production_states(histories)
    cuts = {oracle.CAP - score.spent for score in histories.values()}
    probes = {0} | {cut + offset for cut in cuts for offset in (-1, 0, 1)}
    for prefix, initial in states.items():
        # The reference does not consult the production route search for an answer.
        costs = [score.spent for sequence, score in histories.items()
                 if sequence[:len(prefix)] == prefix and sequence and sequence[-1] == "wall"]
        limit = oracle.CAP - min(costs) if costs else None
        for reserve in sorted(probes):
            remaining = oracle.CAP - initial["spent"]
            if not 0 <= reserve <= remaining:
                continue
            account = dict(spent=initial["spent"], remaining=remaining, revision=initial["revision"],
                           reserve=reserve, day=initial["day"], deadline=30)
            routes = oracle.search.routes(dict(initial, reserve=reserve))
            questions = ["最多能留多少应急款？"]
            expected = []
            if "survey" not in prefix:
                expected.append("先完成局部调查")
            elif "wall" in prefix:
                expected.append("已通过验收")
            elif limit is None:
                expected.append("没有能通过验收")
            else:
                expected.append(f"最多可预留 ¥{limit:,}。")
                for diff, text in ((-1, "还余 ¥1。"), (0, "刚好够验收。"), (1, "还差 ¥1。")):
                    if 0 <= limit + diff <= remaining:
                        questions.append(f"如果预留{limit + diff}元够吗？")
                        expected.append(text)
            yield dict(account=account, routes=routes, questions=questions), expected


def main():
    inputs, expected = zip(*cases(), strict=True)
    with tempfile.TemporaryDirectory(prefix="gujian-reserve-") as temp:
        bundle = str(Path(temp) / "live-facts.cjs")
        subprocess.run(["node", "-e", BUNDLE, bundle], cwd=FRONT, check=True)
        actual = json.loads(subprocess.check_output(["node", "-e", CHECK, bundle], cwd=FRONT,
                                                   input=json.dumps(inputs, ensure_ascii=False).encode()))
    counts = Counter()
    for sample, answers, wanted in zip(inputs, actual, expected, strict=True):
        counts[sample["routes"]["status"]] += 1
        for query, answer, text in zip(sample["questions"], answers, wanted, strict=True):
            if not answer or not answer["trial"] or text not in answer["text"] or "未改动" not in answer["text"]:
                raise ValueError((sample["account"], query, text, answer))
    print(f"书院试算与独立枚举一致，{len(actual)} 个局面与约束组合，{sum(map(len,actual))} 条问答。")
    print(dict(counts))


if __name__ == "__main__":
    main()

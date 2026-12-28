"""Join the original V6 record with a new run of the frozen retrieval evaluator."""
from __future__ import annotations

from hashlib import sha256
import json
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]


def read(path: str) -> dict:
    return json.loads((ROOT / path).read_text("utf-8"))


def main() -> None:
    # evaluate-lingling.py is a frozen input to the V7–V10 studies. Preserve its
    # outputs verbatim, including the original names of the V3–V5 groups.
    sys.path.insert(0, str(ROOT))
    from scripts.replay_handbook import historical_tree
    with historical_tree() as (root, env):
        current = json.loads(subprocess.check_output(
            [sys.executable, "-B", "-X", "utf8", "scripts/evaluate-lingling.py"], cwd=root, env=env
        ))
    initial = read("scripts/lingling_v6_first.json")
    trial = current.pop("blind_v6")
    for report in (initial, trial):
        rows = report["rows"]
        ranks = [
            r["ids"].index(r["card"]) + 1 if r["card"] in r["ids"] else None
            for r in rows
        ]
        if (len(rows) != report["questions"] or ranks != [r["first_hit"] for r in rows]
                or report["top1"] != ranks.count(1) or report["top3"] != sum(map(bool, ranks))):
            raise ValueError("第六组逐题结果与统计不符")
    if (initial["dataset_sha256_utf8_lf"] != trial["dataset_sha256_utf8_lf"]
            or [(r["query"], r["card"]) for r in initial["rows"]]
            != [(r["query"], r["card"]) for r in trial["rows"]]):
        raise ValueError("第六组的原题、目标资料或顺序已变")
    current.update(blind_v6=initial, blind_v6_recheck=trial)
    if current != read("docs/lingling-eval.json"):
        raise ValueError("逐题复算与检索记录不符")
    # Check the supplied independent test set as well as the questions embedded
    # in the end-to-end assessment. CRLF checkouts use the same canonical LF.
    text = (ROOT / "scripts/lingling_blind_v10.json").read_text("utf-8")
    if sha256(text.encode("utf-8")).hexdigest() != "5e7c1856589c09abb10383a4bd7e586012618bc8ef3fc932ba749b4f1f2a48ed":
        raise ValueError("独立评测题与首次交付的摘要不符")
    print("检索结果逐题一致。第六组首次和复测首条命中分别为",
          initial["top1"], trial["top1"], "。第十组原题摘要一致。")


if __name__ == "__main__":
    main()

"""Direct stdlib tests. Run with .venv/Scripts/python.exe -B backend/tests/test_plan_search.py."""
from copy import deepcopy
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
try:
    import audit_plan_search as audit
finally:
    sys.path.pop(0)

engine, search = audit.engine, audit.search


def after(*actions, reserve=0):
    state = engine.initial()
    state["reserve"] = reserve
    for action in actions:
        state, _ = engine.execute(state, action)
    return state


class PlanSearchTest(unittest.TestCase):
    def test_oracle_all_histories_and_reserve_boundaries(self):
        results = audit.audit()
        self.assertEqual(results["histories"], {
            "total": 72, "pending": 5, "open": 39, "first_accepted": 24, "after_accepted": 4,
        })
        self.assertEqual(results["checked_routes"], {
            "pending": 225, "ready": 546, "blocked": 516, "finished": 342,
        })
        self.assertEqual(results["checked_suffixes"], {
            "incomplete": 2616, "alternative": 276, "frontier": 720, "invalid": 2736,
        })
        for label, counts in (
            ("zero_reserve", (39, 50, 47, 0)),
            ("zero_reserve_unique", (16, 22, 19, 0)),
            ("probe_cases", (1062, 639, 603, 3)),
            ("integer_reserve_partition", (3665039, 2055050, 1935047, 5000)),
        ):
            summary = results[label]
            self.assertEqual(tuple(summary[key] for key in (
                "cases", "dynamic_front", "preset_front", "ready_no_preset",
            )), counts)
            self.assertEqual(summary["dynamic_dominated"], 0)
            self.assertEqual(summary["beats_both"], 0)
            for preset in audit.PRESETS:
                self.assertEqual(summary[preset + "_legal"] + summary[preset + "_invalid"],
                                 summary["cases"])
                self.assertEqual(summary[preset + "_dominated"] + summary[preset + "_front"],
                                 summary[preset + "_legal"])

    def test_pending_does_not_look_up_or_execute_survey(self):
        class PublicScenario(dict):
            def __getitem__(self, key):
                if key == "private_investigation":
                    raise AssertionError("private evidence accessed")
                return super().__getitem__(key)

            def get(self, key, default=None):
                return self[key] if key in self else default

        execute = engine.execute

        def public_only(s, action):
            self.assertNotEqual(action, "survey")
            return execute(s, action)

        state = engine.initial()
        no_record = after("survey")
        no_record["evidence_ids"].remove("e-survey")
        no_flag = engine.initial()
        no_flag["evidence_ids"].append("e-survey")
        with (patch.object(engine, "SCENARIO", PublicScenario(engine.SCENARIO)),
              patch.object(engine, "records", side_effect=AssertionError("read records")),
              patch.object(engine, "execute", public_only),
              patch.object(search, "_paths", side_effect=AssertionError("searched too early"))):
            for s in (state, no_record, no_flag):
                self.assertEqual(search.routes(s), {"status": "pending"})
                self.assertEqual(search.compare_plan(s, []), {"result": "pending"})
            future = ["protect", "survey", "roof", "timber_repair", "wall"]
            self.assertEqual(search.compare_plan(state, future), {"result": "pending"})
            self.assertEqual(search.compare_plan(state, ["timber_repair"])["result"], "invalid")
        self.assertEqual(state, engine.initial())

    def test_exact_reserve_gap_and_two_infeasible_presets(self):
        state = after("survey", reserve=55_000)
        self.assertFalse(any(item["preview"]["legal"] for item in engine.plans(state)))
        result = search.routes(state)
        self.assertEqual(result["feasible"], 2)
        self.assertEqual(result["outcomes"], 1)
        self.assertEqual(len(result["options"]), 1)
        choice = result["options"][0]
        self.assertEqual((choice["spent"], choice["day"], choice["retained"],
                          choice["rain_damage"], choice["available"]), (145_000, 19, 8, False, 0))
        self.assertEqual(choice["actions"][0], "protect")
        state["reserve"] += 1
        self.assertEqual(search.routes(state), {
            "status": "blocked", "gap": 1, "options": [], "outcomes": 0, "feasible": 0,
        })
        self.assertEqual(search.compare_plan(state, choice["actions"])["result"], "invalid")
        self.assertEqual(state["reserve"], 55_001)

    def test_earlier_protection_beats_the_rain_surcharge(self):
        state = after("survey")
        proposed = ["roof", "timber_replace", "wall"]
        comparison = search.compare_plan(state, proposed)
        self.assertEqual(comparison["result"], "alternative")
        self.assertEqual((comparison["savings"], comparison["days"], comparison["extra"]),
                         (5_000, 1, 0))
        self.assertEqual(comparison["actions"][0], "protect")
        self.assertEqual(engine.preview(state, proposed)["end_day"], 20)
        self.assertFalse(state["rain_damage"])
        damaged = after("survey", "roof")
        self.assertTrue(all(row["rain_damage"] for row in search.routes(damaged)["options"]))
        self.assertEqual(search.compare_plan(
            damaged, ["protect", "timber_repair", "wall"]
        )["savings"], 10_000)

    def test_equal_results_accept_different_orderings(self):
        s = after("protect", "survey")
        space = search.routes(s)
        self.assertEqual(space["feasible"], 4)
        self.assertEqual([item["count"] for item in space["options"]], [2, 2])
        for timber in ("timber_repair", "timber_replace"):
            for path in (["roof", timber, "wall"], [timber, "roof", "wall"]):
                self.assertEqual(search.compare_plan(s, path, space), {"result": "frontier"})
        # A tie cannot dominate itself. Each dimension also works independently.
        base = dict(spent=150_000, day=20, retained=8, rain_damage=True)
        self.assertFalse(search.dominates(base, dict(base)))
        for field, value in (("spent", 149_999), ("day", 19), ("retained", 9), ("rain_damage", False)):
            other = {**base, field: value}
            self.assertTrue(search.dominates(other, base))
            self.assertFalse(search.dominates(base, other))
        self.assertFalse(search.dominates({**base, "spent": 149_999, "retained": 7}, base))

    def test_invalid_incomplete_and_malformed_requests(self):
        s = after("survey")
        for path in ([], ["protect"], ["roof"], ["roof", "timber_repair"]):
            result = search.compare_plan(s, path)
            self.assertEqual(result["result"], "incomplete")
            self.assertIn("墙体问题已处理", result["missing"])
        for path in (["survey"], ["protect", "protect"], ["wall"], ["timber_repair"],
                     ["protect", "timber_replace", "timber_repair"]):
            result = search.compare_plan(s, path)
            self.assertEqual(result["result"], "invalid")
            self.assertTrue(result["problems"])
        for ids in (None, "roof", ("roof",), [False], ["roof"] * 9, [{}], ["unknown"]):
            with self.assertRaises(engine.RuleError):
                search.compare_plan(s, ids)

    def test_no_budget_relaxation_can_override_other_constraints(self):
        # Synthetic stress states. Excluded from counts of reachable positions.
        for override in ({"day": 30}, {"replaced": 3}):
            state = {**after("survey"), **override}
            self.assertEqual(search.routes(state), {
                "status": "blocked", "gap": None, "feasible": 0, "outcomes": 0, "options": [],
            })

    def test_accepted_state_stops_even_when_engine_allows_extra_protection(self):
        state = after("roof", "survey", "timber_repair", "wall")
        self.assertFalse(engine.reasons(state, "protect"))
        self.assertEqual(search.routes(state), {"status": "finished"})
        for path in ([], ["protect"]):
            self.assertEqual(search.compare_plan(state, path), {"result": "finished"})

    def test_input_isolation_determinism_and_no_file_io(self):
        s = after("survey", reserve=20_000)
        baseline = deepcopy(s)
        with (patch("builtins.open", side_effect=AssertionError("file access")),
              patch("io.open", side_effect=AssertionError("path access"))):
            first = search.routes(s)
            again = search.routes(s)
            self.assertEqual(first, again)
            search.compare_plan(s, ["roof", "timber_replace", "wall"], first)
            self.assertEqual(first, again)
            first["options"][0]["actions"].clear()
            self.assertEqual(search.routes(s), again)
        self.assertEqual(s, baseline)

    def test_fail_closed_when_public_preview_disagrees(self):
        state = after("survey")
        preview = engine.preview

        def wrong_remaining(s, ids):
            return {**preview(s, ids), "remaining": 0}

        with patch.object(engine, "preview", wrong_remaining):
            with self.assertRaises(engine.RuleError):
                search.routes(state)


if __name__ == "__main__":
    unittest.main(verbosity=2)

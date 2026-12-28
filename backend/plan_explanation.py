"""Explain an infeasible preset without changing the budget or authorizing a step."""
from . import engine


def workbench_plans(state):
    plans = engine.plans(state)
    if not state["surveyed"] or not state["reserve"]:
        return plans
    for plan in plans:
        original = plan["preview"]
        if original["legal"]:
            continue
        # Only remove the reserve in an isolated, non-executable projection.
        # Costs still include all events, deadlines and prior decisions. Never
        # estimate past another barrier or infer any hidden survey result.
        ids = original["action_ids"]
        trial = engine.preview({**state, "reserve": 0}, ids)
        if (not trial["legal"] or len(trial["steps"]) != len(ids)
                or not (trial["acceptance"] or {}).get("passed")):
            continue
        gap = state["reserve"] - trial["remaining"]
        if gap > 0:
            plan["budget_gap"] = {
                "needed": gap, "total_spent": state["spent"] + trial["cost"],
                "total_days": trial["end_day"], "max_reserve": trial["remaining"],
            }
    return plans

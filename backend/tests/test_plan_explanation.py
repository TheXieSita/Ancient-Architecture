from copy import deepcopy

import pytest

from backend import engine, plan_explanation as explain


def surveyed(reserve):
    state, _ = engine.execute(engine.initial(), "survey")
    state["reserve"] = reserve
    return state


@pytest.mark.parametrize("reserve,partial,steps", [(55000, 130000, 3), (55001, 65000, 2)])
def test_failed_prefix_is_not_the_price_of_the_route(reserve, partial, steps):
    state = surveyed(reserve)
    frozen = deepcopy(state)
    a, b = explain.workbench_plans(state)
    assert state == frozen
    assert not a["preview"]["legal"] and not b["preview"]["legal"]
    assert a["preview"]["cost"] == partial
    assert len(a["preview"]["steps"]) == steps
    assert a["budget_gap"] == dict(needed=reserve - 30000, total_spent=170000, total_days=24, max_reserve=30000)
    assert b["budget_gap"] == dict(needed=reserve - 50000, total_spent=150000, total_days=20, max_reserve=50000)
    assert [p["preview"] for p in (a, b)] == [p["preview"] for p in engine.plans(state)]


def test_never_uncover_a_pending_survey_or_requote_a_valid_route():
    initial = dict(engine.initial(), reserve=60000)
    assert explain.workbench_plans(initial) == engine.plans(initial)
    assert explain.workbench_plans(surveyed(0)) == engine.plans(surveyed(0))
    first, second = explain.workbench_plans(surveyed(50000))
    assert first["budget_gap"]["needed"] == 20000
    assert second["preview"]["legal"] and "budget_gap" not in second


def test_no_monetary_solution_if_time_would_still_block_the_plan():
    state = dict(surveyed(55000), day=29)
    assert all("budget_gap" not in p for p in explain.workbench_plans(state))

from copy import deepcopy
import json
import pytest
from backend.engine import *

def route(ids):
    s=initial(); logs=[]
    for aid in ids:
        s,log=execute(s,aid); logs.append(log)
    return s,logs

@pytest.mark.parametrize("ids,cost,days,retained",[
    (["protect","survey","roof","timber_repair","wall"],170000,24,10),
    (["roof","survey","timber_replace","wall"],135000,18,8),
])
def test_two_routes(ids,cost,days,retained):
    s,_=route(ids)
    assert acceptance(s)["passed"]
    assert (s["spent"],s["day"],10-s["replaced"])==(cost,days,retained)

def test_reject_no_change():
    s=initial(); before=deepcopy(s)
    with pytest.raises(RuleError): execute(s,"timber_repair")
    assert s==before
    s["reserve"]=199999
    with pytest.raises(RuleError): execute(s,"roof")

def test_event_crossing_once_and_completion_boundary():
    s,logs=route(["survey","roof","timber_replace","wall"])
    assert s["events"]==["rain-8"] and s["rain_damage"]
    assert sum(len(l["events"]) for l in logs)==1
    assert s["spent"]==150000
    s=initial(); s["day"]=2
    s,log=execute(s,"roof")
    assert s["rain_damage"] # 第8天完工，事件先结算

def test_preview_does_not_reveal_or_mutate():
    s=initial(); before=deepcopy(s)
    p=preview(s,["survey","roof","timber_repair","wall"])
    assert s==before and p["status"]=="待确认"
    assert "2 件局部受损" not in json.dumps(p,ensure_ascii=False)
    assert "e-survey" not in json.dumps(visible(s))
    assert p["acceptance"] is None

def test_preview_and_actual_after_investigation():
    s,_=route(["roof","survey"])
    p=preview(s,["timber_replace","wall"])
    final,_=execute(s,"timber_replace"); final,_=execute(final,"wall")
    assert p["cost"]==final["spent"]-s["spent"]
    assert p["acceptance"]["passed"]

def test_determinism():
    ids=["protect","survey","roof","timber_repair","wall"]
    assert route(ids)==route(ids)

def test_constraint_and_conflict():
    s=initial(); s["reserve"]=70000
    assert not preview(s,["roof","survey","timber_replace","wall"])["legal"]
    assert not preview(initial(),["survey","timber_replace","timber_repair"])["legal"]

def test_deadline_failure():
    s=initial(); s["day"]=29
    with pytest.raises(RuleError): execute(s,"roof")


def test_preview_unknown_does_not_hide_known_dependency_failure():
    s=initial()
    p=preview(s,["survey","wall"])
    assert p["status"]=="非法"
    assert any("屋面" in e for e in p["errors"])
    assert s==initial()

def test_retention_check_waits_for_survey():
    checks=acceptance(initial())["checks"]
    assert not checks[-1]["passed"]

def test_two_routes_have_distinct_feasible_tradeoffs():
    for reserve in (0,30000):
        s=initial();s["reserve"]=reserve
        assert all(p["preview"]["legal"] for p in plans(s))
    s=initial();s["reserve"]=50000
    candidates=plans(s)
    assert not candidates[0]["preview"]["legal"]
    assert candidates[1]["preview"]["legal"]

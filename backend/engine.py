"""确定性规则：无模型、无 I/O 写入、无随机、无 eval。"""
from copy import deepcopy
import json
from pathlib import Path

DATA = Path(__file__).parent / "data"
SCENARIO = json.loads((DATA / "scenario.v1.json").read_text(encoding="utf-8-sig"))
KNOWLEDGE = json.loads((DATA / "knowledge.json").read_text(encoding="utf-8-sig"))
EVIDENCE = json.loads((DATA / "evidence.json").read_text(encoding="utf-8-sig"))
ACTIONS = {a["id"]: a for a in SCENARIO["actions"]}

class RuleError(ValueError):
    pass

def initial():
    return deepcopy(SCENARIO["initial"])

def records(state):
    return [deepcopy(e) for e in EVIDENCE if e["id"] in state["evidence_ids"]] + [
        {k:v for k,v in e.items() if k != "scope"}
        for key,e in SCENARIO["private_investigation"].items() if key in state["evidence_ids"]
    ]

def quote(state, action):
    extra = action["id"] == "wall" and state["rain_damage"]
    return {"cost": action["cost"] + (15000 if extra else 0),
            "days": action["days"] + (2 if extra else 0)}

def reasons(state, action_id):
    if action_id not in ACTIONS:
        return ["未知行动 ID"]
    a = ACTIONS[action_id]
    errors = []
    if action_id in state["done"] or (a.get("group") == "timber" and state["timber_fixed"]):
        errors.append("该行动已完成或与已执行的木构件方案冲突")
    for r in a["requires"]:
        ok = any(state.get(k) for k in r["any"]) if "any" in r else state.get(r["field"]) == r["value"]
        if not ok:
            errors.append(r["message"])
    q = quote(state, a)
    if state["spent"] + q["cost"] + state["reserve"] > SCENARIO["budget"]:
        errors.append("剩余预算不足，或违反应急预算约束")
    if state["day"] + q["days"] > SCENARIO["deadline"]:
        errors.append("行动会超过 30 天工期")
    return errors

def acceptance(state):
    checks = [{"label":r["label"], "passed":state[r["field"]] == r["value"]} for r in SCENARIO["acceptance"]]
    checks += [
        {"label":"工期不超过 30 天", "passed":state["day"] <= SCENARIO["deadline"]},
        {"label":"支出与应急预算不超过总预算", "passed":state["spent"] + state["reserve"] <= SCENARIO["budget"]},
        {"label":"替换数量符合已确认的调查范围", "passed":state["surveyed"] and state["replaced"] <= 2},
    ]
    return {"passed":all(c["passed"] for c in checks), "checks":checks,
            "retained":10-state["replaced"], "total":10,
            "explanation":"保留件数 = 场景统计的 10 件原木构件 − 实际替换件数；不代表文化价值评分。"}

def visible(state):
    s = deepcopy(state)
    return {**s, "budget":SCENARIO["budget"], "deadline":SCENARIO["deadline"],
            "remaining":SCENARIO["budget"]-s["spent"], "scenario_version":SCENARIO["version"],
            "evidence":records(s), "acceptance":acceptance(s),
            "unresolved":sum(not s[k] for k in ["roof_fixed","timber_fixed","wall_fixed"])}

def action_catalog(state):
    return [{k:deepcopy(a[k]) for k in ["id","name","region","impact","explanation"]} |
            quote(state,a) | {"prerequisites":[r["message"] for r in a["requires"]],
            "reasons":reasons(state,a["id"]), "legal":not reasons(state,a["id"]),
            "impact":a["impact"] if state["surveyed"] or a.get("group") != "timber" else "调查后确定处理范围与原构件影响；当前为条件报价。"}
            for a in ACTIONS.values()]

def execute(state, action_id):
    errors = reasons(state, action_id)
    if errors:
        raise RuleError("；".join(errors))
    s = deepcopy(state)
    a = ACTIONS[action_id]
    q = quote(s,a)
    start = s["day"]
    end = start + q["days"]
    triggered = []
    # 施工按顺序完成：跨过或到达事件时刻时，先用完工前状态计算事件。
    for event in SCENARIO["events"]:
        if event["id"] not in s["events"] and start < event["day"] <= end:
            safe = any(s[k] for k in event["unless_any"])
            if not safe:
                s.update(event["damage"])
            s["events"].append(event["id"])
            triggered.append({"id":event["id"], "day":event["day"], "message":event["safe_message" if safe else "damage_message"]})
    s["spent"] += q["cost"]
    s["day"] = end
    s.update(a["sets"])
    s["replaced"] += a.get("replaces",0)
    s["done"].append(action_id)
    if a.get("reveals"):
        s["evidence_ids"].append(a["reveals"])
    s["revision"] += 1
    delta = {k:{"before":state[k], "after":s[k]} for k in state if state[k] != s[k]}
    return s, {"action_id":action_id, "name":a["name"], **q, "start_day":start,"end_day":end,
               "events":triggered,"changes":delta,"explanation":a["explanation"],"impact":a["impact"]}

def preview(state, ids):
    if not isinstance(ids,list) or len(ids)>8 or any(not isinstance(i,str) or i not in ACTIONS for i in ids):
        raise RuleError("方案必须为最多 8 个有效行动 ID")
    s = deepcopy(state)
    errors, pending, steps = [], [], []
    barrier = False
    cost = days = 0
    used = set(s["done"])
    timber_count = int(s["timber_fixed"])
    for aid in ids:
        a = ACTIONS[aid]
        if aid in used or (a.get("group") == "timber" and timber_count):
            errors.append(a["name"]+"：重复或互斥行动")
            break
        used.add(aid)
        timber_count += int(a.get("group") == "timber")
        q = quote(s,a)
        if barrier:
            # 不读取调查结果，也不在副本执行调查；只给静态估算及已公开的条件。
            for r in a["requires"]:
                ok = any(s.get(k) for k in r["any"]) if "any" in r else s.get(r["field"]) == r["value"]
                if not ok:
                    errors.append(a["name"]+"："+r["message"])
            cost += q["cost"]; days += q["days"]
            s.update(a["sets"]) # 只作公开依赖的符号检查，不执行调查、不读取隐藏数据
            steps.append({"id":aid,**q,"status":"待调查确认"})
            continue
        errs = reasons(s,aid)
        if errs:
            errors.extend(a["name"]+"："+e for e in errs)
            break
        cost += q["cost"]; days += q["days"]
        if aid == "survey" and not s["surveyed"]:
            barrier = True
            s["surveyed"] = True # 完成调查这个步骤可确定，调查内容仍未知
            pending.append("调查完成前，后续行动合法性、事件影响与验收结果待确认；费用和天数为当前公开报价估算。")
            steps.append({"id":aid,**q,"status":"待实际调查"})
        else:
            s, log = execute(s,aid)
            steps.append({"id":aid,**q,"status":"已检查","events":log["events"]})
    if state["spent"]+cost+state["reserve"] > SCENARIO["budget"]:
        errors.append("方案费用与应急预算约束冲突")
    if state["day"]+days > SCENARIO["deadline"]:
        errors.append("预计完工时间超过 30 天")
    return {"status":"非法" if errors else "待确认" if pending else "可执行",
            "legal":not errors, "action_ids":ids, "cost":cost,"days":days,
            "remaining":SCENARIO["budget"]-state["spent"]-cost,"end_day":state["day"]+days,
            "errors":errors,"unknowns":pending,"steps":steps,
            "acceptance":None if pending or errors else acceptance(s)}

def plans(state):
    variants = [
        ("retain","保留优先","先遮护与调查，再保留修补原构件。",["protect","survey","roof","timber_repair","wall"]),
        ("efficient","节用优先","先处理屋面，调查后局部替换，保留更多资金与时间。",["roof","survey","timber_replace","wall"]),
    ]
    result=[]
    for pid,title,desc,seq in variants:
        seq=[a for a in seq if a not in state["done"] and not (ACTIONS[a].get("group")=="timber" and state["timber_fixed"])]
        result.append({"id":pid,"title":title,"description":desc,"impact":ACTIONS["timber_repair" if pid=="retain" else "timber_replace"]["impact"] if state["surveyed"] and not state["timber_fixed"] else "调查后确认原构件影响。" if not state["surveyed"] else "沿用已执行的木构件处理结果。","preview":preview(state,seq)})
    return result


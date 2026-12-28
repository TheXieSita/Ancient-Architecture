from .engine import plans, preview, RuleError
ROUTES=[
    ["protect","survey","roof","timber_repair","wall"],
    ["roof","survey","timber_replace","wall"],
]
ROLES=["勘察员","保护顾问","预算员","施工协调员"]

def demo(state):
    if not any(state["done"]==r[:len(state["done"])] for r in ROUTES):
        raise RuleError("示例预设未覆盖当前行动顺序。请继续使用规则操作，或切换 AI 会商模式。")
    candidates=plans(state)
    def opinion(role,findings,evidence,actions,objections=None,replies=None):
        return {"id":"demo-"+str(ROLES.index(role)+1),"role":role,"findings":[findings],"evidence_ids":evidence,
                "proposed_action_ids":actions,"objections":objections or [],"questions":[],
                "short_rationale":"预设教学意见，依据当前公开状态与程序核算。","replies":replies or []}
    replies=lambda target,stance,text:[{"opinion_id":target,"stance":stance,"comment":text}]
    survey=opinion("勘察员","调查已留档，可依据调查范围比较处理方法。" if state["surveyed"] else "木构架异常范围未知；先安排局部调查。屋面渗漏已观察到。",["e-survey"] if state["surveyed"] else ["e-timber","e-roof"],[] if state["surveyed"] else ["survey"])
    conservation=opinion("保护顾问","优先考虑保留修补；若选择局部替换，必须以调查范围为界并记录新旧区别。",["k-9","k-12"],[] if state["timber_fixed"] else ["timber_repair"],["保留优先与节约工期之间仍有取舍。"],replies("demo-1","补充条件","接受证据边界；调查前不确认处理范围。"))
    budget=opinion("预算员","两条方案已由计算工具核算；数额见下方核算结果。请同时检查应急预算约束和待确认事项。",[],[],["费用较高的路线可能挤压应急资金。"],replies("demo-2","请求核算","对保留方案与节用方案使用相同规则预演。"))
    coordinator=opinion("施工协调员","综合勘察员的信息缺口、保护顾问的原材要求与预算员核算，提供两个取舍不同的方案。按所选路线逐项确认；调查后重新检查。",["e-weather"],candidates[0]["preview"]["action_ids"],["是否接受局部替换，由用户决定；未形成唯一优选。"],[
        {"opinion_id":"demo-1","stance":"支持","comment":"保留调查节点，不提前推断结果。"},
        {"opinion_id":"demo-2","stance":"补充条件","comment":"保留优先作为一个可选方案。"},
        {"opinion_id":"demo-3","stance":"支持","comment":"以程序预演的预算与工期为准。"}])
    return {"mode":"demo","label":"示例演示 · 预设内容","revision":state["revision"],"rounds":1,
            "opinions":[survey,conservation,budget,coordinator],"plans":candidates,
            "tools":[{"name":"preview_plan","arguments":{"action_ids":p["preview"]["action_ids"]},"result":p["preview"]} for p in candidates],
            "status":"等待用户选择"}


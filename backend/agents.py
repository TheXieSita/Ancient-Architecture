"""四角色、有界会商。模型只能调用七个只读工具。"""
import asyncio
from copy import deepcopy
import json
import re
from typing import Literal, Annotated
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from .engine import visible, records, KNOWLEDGE, action_catalog, preview, plans, RuleError
from .model import HTTPModel
from .plan_search import routes, compare_plan
ROLES=["勘察员","保护顾问","预算员","施工协调员"]
MAX_CALLS=16
MAX_TOOLS=24
TIMEOUT=100

class Strict(BaseModel):
    model_config=ConfigDict(extra="forbid")
ShortText = Annotated[str, Field(min_length=1, max_length=180)]
class Reply(Strict):
    opinion_id:str=Field(max_length=30)
    stance:Literal["支持","反对","补充条件","请求核算"]
    comment:str=Field(max_length=200)
class ProposedPlan(Strict):
    title:str=Field(max_length=30)
    action_ids:list[str]=Field(max_length=8)
class Opinion(Strict):
    role:Literal["勘察员","保护顾问","预算员","施工协调员"]
    findings:list[ShortText]=Field(max_length=5)
    evidence_ids:list[str]=Field(max_length=12)
    objections:list[ShortText]=Field(max_length=4)
    proposed_action_ids:list[str]=Field(max_length=8)
    questions:list[ShortText]=Field(max_length=3)
    short_rationale:str=Field(max_length=300)
    replies:list[Reply]=Field(max_length=6)
    plans:list[ProposedPlan]=Field(default_factory=list,max_length=3)

def tool_specs():
    result=[]
    for name,description in {
        "read_state":"读取当前用户可见局面",
        "investigation_records":"查询已获得的现场记录",
        "knowledge_cards":"查询真实保护知识卡",
        "legal_actions":"查询行动及合法性与前置条件",
        "calculate_plan":"计算方案费用和天数，未知条件会标记待确认",
        "check_dependencies":"检查方案先后顺序、互斥与约束",
        "preview_plan":"在副本中预演方案，不揭示未调查信息",
    }.items():
        props={"action_ids":{"type":"array","items":{"type":"string"},"maxItems":8}} if name in ("calculate_plan","check_dependencies","preview_plan") else {}
        result.append({"name":name,"description":description,"parameters":{"type":"object","properties":props,"required":list(props),"additionalProperties":False},"strict":True})
    return result

def call_tool(state,name,args):
    specs={s["name"]:s for s in tool_specs()}
    if name not in specs or not isinstance(args,dict):
        raise RuleError("工具名称或参数无效")
    expected=set(specs[name]["parameters"]["properties"])
    if set(args)!=expected: raise RuleError("工具参数不符合白名单")
    if name=="read_state": return visible(state)
    if name=="investigation_records": return records(state)
    if name=="knowledge_cards": return deepcopy(KNOWLEDGE)
    if name=="legal_actions": return action_catalog(state)
    return preview(state,args["action_ids"])

def validate_opinion(raw,role,state,previous,tool_log):
    o=Opinion.model_validate(raw).model_dump()
    if o["role"]!=role: raise RuleError("角色不匹配")
    allowed_evidence={e["id"] for e in records(state)+KNOWLEDGE}
    allowed_actions={a["id"] for a in action_catalog(state)}
    if not set(o["evidence_ids"])<=allowed_evidence: raise RuleError("引用了未知或未获得的证据")
    ids=o["proposed_action_ids"]+[i for p in o["plans"] for i in p["action_ids"]]
    if not set(ids)<=allowed_actions: raise RuleError("包含非法行动 ID")
    previous_ids={p["id"] for p in previous}
    if any(r["opinion_id"] not in previous_ids for r in o["replies"]): raise RuleError("引用了无效的其他角色意见")
    if previous and not o["replies"]: raise RuleError("必须回应已有角色的具体意见")
    if role=="施工协调员":
        cited_roles={p["role"] for p in previous if p["id"] in {r["opinion_id"] for r in o["replies"]}}
        if not set(ROLES[:3])<=cited_roles: raise RuleError("协调员必须整合前三个角色的具体意见")
        if not 2<=len(o["plans"])<=3: raise RuleError("协调员需给出两到三个有行动序列的候选方案")
    prose=" ".join(o["findings"]+o["objections"]+o["questions"]+[o["short_rationale"]]+[r["comment"] for r in o["replies"]]+[p["title"] for p in o["plans"]])
    # 费用/天数只展示程序核算字段；拒绝模型在文本中写出未经核对的数额。
    if re.search(r"(?:[\d零一二三四五六七八九十百千万两]+[.,，]?\s*)+(?:元|万元|天|日)",prose):
        raise RuleError("金额与天数请仅引用工具结果，不在自由文本中填写数字")
    if role=="预算员" and not any(t["role"]==role and t["name"] in ("calculate_plan","preview_plan") and "error" not in t["result"] for t in tool_log):
        raise RuleError("预算员必须先调用计算工具")
    if not state["surveyed"] and "e-survey" in json.dumps(o): raise RuleError("调查尚未完成")
    return o

class Council:
    # Only the school scenario shares the route solver's actions and survey state.
    use_school_routes = True
    def __init__(self,state,model_factory=HTTPModel,progress=None):
        self.state=deepcopy(state)
        self.factory=model_factory
        self.progress=progress or (lambda **kw:None)
        self.calls=0; self.tools=[]; self.opinions=[]; self.rounds=1
    def report(self,**kw): self.progress(**kw)
    def use_tool(self,name,args,role):
        if len(self.tools)>=MAX_TOOLS: raise RuleError("会商已达到工具调用上限，停止并等待用户决策。")
        self.report(progress="工具执行 · "+name,role=role)
        try: result=call_tool(self.state,name,args)
        except RuleError as e: result={"error":str(e)}
        entry={"id":"t-"+str(len(self.tools)+1),"role":role,"name":name,"arguments":args,"result":result}
        self.tools.append(entry)
        self.report(progress="工具完成 · "+name,role=role)
        return entry

    def context(self,focus):
        return {"state":visible(self.state),"actions":action_catalog(self.state),"knowledge":KNOWLEDGE,
                "previous_opinions":self.opinions,"verified_tool_results":self.tools,"focus":focus,
                "output_schema":Opinion.model_json_schema()}

    def validate(self,raw,role):
        return validate_opinion(raw,role,self.state,self.opinions,self.tools)

    async def review(self,role,focus=""):
        model=self.factory()
        context=self.context(focus)
        if self.use_school_routes and self.state["surveyed"] and role in ROLES[-2:]:
            context["verified_routes"]=routes(self.state)
        planning=("若已提供 verified_routes，参考其中可验收的行动顺序，比较原材保留、工期、应急预算和雨损。"
                  "若没有可行路线，解释受限原因，不编造可以通过的方案。") if self.use_school_routes else ""
        system=("你是古建修缮教学会商中的"+role+"。只依据给定的公开证据和工具结果。"
                "不推断尚未完成的调查，不编造来源，推测必须标待验证。"
                "你只能建议，不能改变状态或宣布验收。金额和天数仅由工具结果界面展示，文本不得填写数额。"
                "使用受限工具。预算员必须调用 calculate_plan 或 preview_plan。"
                f"{planning}"
                "回应其他角色的具体意见ID，使用支持、反对、补充条件或请求核算。"
                "施工协调员必须引用前三者，提出两至三个方案，保留未解决分歧。"
                "仅输出符合 output_schema 的 JSON。findings 等列表的每项不超过180字。"
                "short_rationale只写可公开的简短判断依据，不输出隐藏推理。所有内容使用简体中文。")
        model.start(system,json.dumps(context,ensure_ascii=False))
        repairs=0
        for step in range(5):
            if self.calls>=MAX_CALLS: raise RuleError("会商达到模型调用上限，停止并等待用户决策。")
            self.calls+=1
            self.report(progress="模型等待 · "+role,role=role,calls=self.calls)
            response=await model.complete(tool_specs(),require_tool=role=="预算员" and step==0)
            if response["calls"]:
                for c in response["calls"]:
                    try: args=json.loads(c["arguments"])
                    except (ValueError,TypeError): args=None
                    entry=self.use_tool(c["name"],args,role)
                    model.tool_result(c["id"],entry)
                continue
            try:
                o=self.validate(json.loads(response["content"]),role)
                o["id"]="op-"+str(len(self.opinions)+1)
                self.opinions.append(o)
                self.report(progress="意见已校验 · "+role,role=role)
                return o
            except (ValueError,ValidationError,RuleError) as e:
                if repairs>=1: raise RuleError("结构化输出或引用校验失败，修复一次后仍无效。可重试会商或使用规则操作。") from None
                repairs+=1
                model.feedback("输出校验未通过，请修复一次："+str(e)[:400])
        raise RuleError("单角色调用次数达到上限，停止本次会商。")

    async def _run(self):
        await self.review("勘察员")
        await self.review("保护顾问")
        await self.review("预算员")
        final=await self.review("施工协调员")
        if final["questions"] and self.calls<=MAX_CALLS-4:
            self.rounds=2
            focus=final["questions"][0]
            await self.review("保护顾问","仅针对这一项分歧补充评审："+focus)
            final=await self.review("施工协调员","针对补充评审整合方案，未解决事项交用户选择："+focus)
        checked=[]
        space=routes(self.state) if self.use_school_routes else None
        for i,p in enumerate(final["plans"]):
            t=self.use_tool("preview_plan",{"action_ids":p["action_ids"]},"系统检查")
            if "error" in t["result"]: raise RuleError("最终方案无法预演")
            candidate={"id":"ai-"+str(i),"title":p["title"],"description":final["short_rationale"],
                       "impact":"按实际行动核查保护影响，调查前待确认。","preview":t["result"]}
            if space is not None:
                candidate["constraint_check"]=compare_plan(self.state,p["action_ids"],space)
            checked.append(candidate)
        return {"mode":"ai","label":"AI 会商 · 真实模型","revision":self.state["revision"],"rounds":self.rounds,
                "model_calls":self.calls,"opinions":self.opinions,"tools":self.tools,"plans":checked,"status":"等待用户选择"}

    async def run(self):
        try: return await asyncio.wait_for(self._run(),timeout=TIMEOUT)
        except asyncio.TimeoutError: raise RuleError("会商总时限已到，停止并保留已获得的意见。") from None

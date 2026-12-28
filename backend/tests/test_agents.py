import asyncio
import json
import pytest
from backend import agents
from backend.agents import Council,validate_opinion,call_tool,RuleError
from backend.engine import initial
from backend.model import HTTPModel, ModelError

class FakeModel:
    def start(self,system,user):
        self.context=json.loads(user)
        self.role=next(r for r in agents.ROLES if system.startswith("你是古建修缮教学会商中的"+r))
        self.used=False
        assert "private_investigation" not in user
        assert "e-survey" not in user
        assert "2 件局部受损" not in user
    def feedback(self,text): pass
    def tool_result(self,id,result): self.used=True
    async def complete(self,specs,require_tool=False):
        if require_tool and not self.used:
            return {"content":"","calls":[{"id":"calc","name":"calculate_plan","arguments":json.dumps({"action_ids":["roof","survey","timber_replace","wall"]})}]}
        o={"role":self.role,"findings":["依据公开证据，请查看工具核算。"],"evidence_ids":["e-roof"],
           "objections":["原材保留与节用仍有取舍。"],"proposed_action_ids":["survey"],
           "questions":[],"short_rationale":"调查后再确认处理范围。",
           "replies":[{"opinion_id":p["id"],"stance":"支持","comment":"保留该意见的证据边界。"} for p in self.context["previous_opinions"]],
           "plans":[{"title":"保留方案","action_ids":["protect","survey","roof","timber_repair","wall"]},
                    {"title":"节用方案","action_ids":["roof","survey","timber_replace","wall"]}] if self.role=="施工协调员" else []}
        return {"content":json.dumps(o),"calls":[]}

def test_full_council_and_budget_tool():
    result=asyncio.run(Council(initial(),FakeModel).run())
    assert len(result["opinions"])==4 and len(result["plans"])==2
    assert result["model_calls"]==5
    assert result["tools"][0]["role"]=="预算员"
    assert all(p["preview"]["status"]=="待确认" for p in result["plans"])
    assert len(result["opinions"][-1]["replies"])==3

def test_bad_ids_and_numbers_rejected():
    base={"role":"勘察员","findings":[],"evidence_ids":["e-survey"],"objections":[],"proposed_action_ids":[],
          "questions":[],"short_rationale":"","replies":[]}
    with pytest.raises(RuleError): validate_opinion(base,"勘察员",initial(),[],[])
    base["evidence_ids"]=[];base["proposed_action_ids"]=["invented"]
    with pytest.raises(RuleError): validate_opinion(base,"勘察员",initial(),[],[])
    base["proposed_action_ids"]=[];base["findings"]=["费用三万元"]
    with pytest.raises(RuleError): validate_opinion(base,"勘察员",initial(),[],[])

def test_tool_whitelist():
    with pytest.raises(RuleError): call_tool(initial(),"exec",{"cmd":"anything"})
    with pytest.raises(RuleError): call_tool(initial(),"read_state",{"path":"secret"})
    with pytest.raises(RuleError): call_tool(initial(),"preview_plan",{"action_ids":["invalid"]})

def test_call_limit(monkeypatch):
    monkeypatch.setattr(agents,"MAX_CALLS",1)
    with pytest.raises(RuleError,match="调用上限"): asyncio.run(Council(initial(),FakeModel).run())

def test_tool_limit(monkeypatch):
    monkeypatch.setattr(agents,"MAX_TOOLS",1)
    with pytest.raises(RuleError,match="工具调用上限"): asyncio.run(Council(initial(),FakeModel).run())

def test_repair_limit():
    class Invalid(FakeModel):
        async def complete(self,*args,**kwargs): return {"content":"{}","calls":[]}
    c=Council(initial(),Invalid)
    with pytest.raises(RuleError,match="修复一次"): asyncio.run(c.run())
    assert c.calls==2

def test_total_timeout(monkeypatch):
    class Slow(FakeModel):
        async def complete(self,*args,**kwargs):
            await asyncio.sleep(1)
    monkeypatch.setattr(agents,"TIMEOUT",.01)
    with pytest.raises(RuleError,match="总时限"): asyncio.run(Council(initial(),Slow).run())

def test_missing_key(monkeypatch):
    monkeypatch.delenv("MODEL_API_KEY",raising=False)
    with pytest.raises(ModelError,match="尚未配置"): HTTPModel()

def test_coordinator_receives_verified_budget_results():
    class Inspect(FakeModel):
        def start(self,system,user):
            super().start(system,user)
            if self.role=="施工协调员":
                assert self.context["verified_tool_results"][0]["result"]["cost"]==135000
    asyncio.run(Council(initial(),Inspect).run())

def test_specific_disagreement_gets_only_second_round():
    class Disagreement(FakeModel):
        async def complete(self,*args,**kwargs):
            result=await super().complete(*args,**kwargs)
            if result["content"] and self.role=="施工协调员":
                o=json.loads(result["content"])
                o["questions"]=["是否接受局部替换对原材的影响？"]
                result["content"]=json.dumps(o)
            return result
    result=asyncio.run(Council(initial(),Disagreement).run())
    assert result["rounds"]==2
    assert len(result["opinions"])==6
    assert result["model_calls"]==7

def test_invalid_citation_can_repair_once():
    class Repair(FakeModel):
        def start(self,*args):
            super().start(*args)
            self.repaired=False
        def feedback(self,text):
            self.repaired=True
        async def complete(self,*args,**kwargs):
            result=await super().complete(*args,**kwargs)
            if self.role=="勘察员" and not self.repaired:
                raw=json.loads(result["content"])
                raw["evidence_ids"]=["invented"]
                result["content"]=json.dumps(raw)
            return result
    result=asyncio.run(Council(initial(),Repair).run())
    assert result["model_calls"]==6
    assert result["opinions"][0]["evidence_ids"]==["e-roof"]

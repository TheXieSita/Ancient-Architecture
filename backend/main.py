import json
from pathlib import Path
from typing import Literal
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from .workbench_files import WorkbenchFiles
from pydantic import BaseModel, ConfigDict, Field, StrictInt, StrictBool
from . import store
from .engine import RuleError, action_catalog, preview, KNOWLEDGE
from .plan_explanation import workbench_plans
from .demo import demo
from .plan_search import routes
from .local_council import service_for
from .detail_regions import router as detail_router
from .vision_review import router as survey_router
from .followup import router as followup_router
from .observation import router as observation_router

from contextlib import asynccontextmanager

@asynccontextmanager
async def local_lifespan(_app):
    from .jobs import init_jobs
    init_jobs()
    yield

app=FastAPI(title="古建修缮局",docs_url="/api/docs", lifespan=local_lifespan)
app.include_router(observation_router)
app.include_router(detail_router)
app.include_router(survey_router)
app.include_router(followup_router)

@app.exception_handler(RuleError)
async def rule_error(request:Request,exc:RuleError):
    return JSONResponse(status_code=409,content={"detail":str(exc)})

class StrictModel(BaseModel):
    model_config=ConfigDict(extra="forbid")
class Mutation(StrictModel):
    key:str=Field(min_length=8,max_length=100)
    revision:StrictInt=Field(ge=0)
class Action(Mutation):
    action_id:str=Field(max_length=40)
class Constraint(Mutation):
    reserve:StrictInt=Field(ge=0,le=200000)
class Pause(Mutation):
    paused:StrictBool
class Plan(StrictModel):
    action_ids:list[str]=Field(max_length=8)
class Branch(StrictModel):
    index:StrictInt=Field(ge=0)

@app.get("/api/health")
def health(): return {"status":"正常"}
@app.get("/api/sessions")
def sessions(): return store.list_sessions()
@app.post("/api/sessions")
def create(): return store.public_session(store.create())
@app.get("/api/sessions/{sid}")
def get(sid:str): return store.public_session(store.get(sid))
@app.get("/api/sessions/{sid}/workbench")
def workbench(sid:str, request:Request):
    session=store.get(sid)
    return {"session":store.public_session(session),"actions":action_catalog(session["state"]),
            "plans":workbench_plans(session["state"]),"knowledge":KNOWLEDGE,
            "route_check":routes(session["state"]),
            **({"local_council":True} if service_for(request) else {})}
@app.post("/api/sessions/{sid}/actions")
def action(sid:str,body:Action):
    return store.public_session(store.mutate(sid,body.key,body.revision,"action",{"action_id":body.action_id}))
@app.post("/api/sessions/{sid}/constraint")
def constraint(sid:str,body:Constraint):
    return store.public_session(store.mutate(sid,body.key,body.revision,"constraint",{"reserve":body.reserve}))
@app.post("/api/sessions/{sid}/pause")
def pause(sid:str,body:Pause):
    return store.public_session(store.mutate(sid,body.key,body.revision,"pause",{"paused":body.paused}))
@app.post("/api/sessions/{sid}/preview")
def simulate(sid:str,body:Plan): return preview(store.get(sid)["state"],body.action_ids)
@app.post("/api/sessions/{sid}/branch")
def branch(sid:str,body:Branch): return store.public_session(store.create(sid,body.index))
@app.post("/api/sessions/{sid}/demo")
def consult(sid:str):
    s=store.get(sid)
    if s["paused"]: raise RuleError("已暂停，请先继续")
    result=demo(s["state"])
    store.append_consultation(sid,result)
    return result
@app.get("/api/sessions/{sid}/export")
def export(sid:str): return store.public_session(store.get(sid))
# 后续 Agent 路由在静态前注册。
def mount_frontend():
    dist=Path(__file__).parents[1]/"frontend"/"dist"
    if dist.exists(): app.mount("/",WorkbenchFiles(directory=dist,html=True),name="frontend")


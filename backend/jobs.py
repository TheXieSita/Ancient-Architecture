"""SQLite 保存可轮询会商进度，刷新可恢复；重启后如实标记中断。"""
import asyncio
import json
from threading import Lock
import time
from uuid import uuid4
from fastapi import HTTPException, Request
from . import store
from .agents import Council
from .engine import RuleError
from .local_council import LocalRequest, service_for
from .model import HTTPModel
from .settings import visitor_file

TASKS={}
# 单进程内，避免轮询线程在任务入库与登记到事件循环之间误判为中断。
_registration = Lock()


def _task_key(jid):
    return visitor_file.get(), jid

def save_job(job):
    with store.connect() as conn:
        conn.execute("INSERT OR REPLACE INTO jobs VALUES (?,?)",(job["id"],store.dump(job)))

def _load_job(jid):
    with store.connect() as conn:
        row=conn.execute("SELECT payload FROM jobs WHERE id=?",(jid,)).fetchone()
        if not row: raise RuleError("会商任务不存在")
        return json.loads(row[0])


def get_job(jid):
    job = _recover_visitor_job(_load_job(jid))
    if job["status"] in ("queued", "running") and "local_started" in job:
        job["elapsed"] = max(0, int(time.monotonic() - job["local_started"]))
    return job

def finish(job):
    if "result" not in job:
        partial=job.get("partial",{})
        job["result"]={"mode":"ai","label":"AI 会商 · 未完成","status":job["status"],"error":job.get("error"),
                       "revision":job["revision"],"rounds":job.get("rounds",1),"model_calls":job.get("calls",0),
                       "opinions":partial.get("opinions",[]),"tools":partial.get("tools",[]),"plans":[]}
        if job.get("mode") == "local":
            job["result"].update(mode="local", label="本机会商 · 未完成", local_receipt=job.get("local_receipt"))
    job["result"].update(id=job["id"],record_index=job["record_index"])
    store.append_consultation(job["sid"],job["result"])
    save_job(job)

def _interrupted(job):
    job.update(status="error", error="服务曾重启，会商已停止。部分意见已保存，请重新发起。")
    session = store.get(job["sid"])
    job.setdefault("revision", session["state"]["revision"])
    job.setdefault("record_index", len(session["records"]))
    finish(job)


def _recover_visitor_job(job):
    """公开服务没有全库启动扫描。只在读取时收尾当前访客遗留的任务。"""
    if visitor_file.get() is None or job["status"] not in ("queued", "running"):
        return job
    with _registration:
        if _task_key(job["id"]) in TASKS:
            return job
        # 任务可能在初次读取之后完成，或已被另一条轮询收尾。
        current = _load_job(job["id"])
        if current["status"] in ("queued", "running"):
            _interrupted(current)
        return current


def init_jobs():
    with store.connect() as conn:
        conn.execute("CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, payload TEXT NOT NULL)")
        existing=[json.loads(r[0]) for r in conn.execute("SELECT payload FROM jobs").fetchall()]
    for j in existing:
        if j["status"] in ("queued","running") and _task_key(j["id"]) not in TASKS:
            _interrupted(j)

def active_job(sid):
    with store.connect() as conn:
        rows=conn.execute("SELECT payload FROM jobs ORDER BY rowid DESC").fetchall()
    for row in rows:
        j=json.loads(row[0])
        if j["sid"]==sid and j["status"] in ("queued","running"):
            current = _recover_visitor_job(j)
            if current["status"] in ("queued", "running"):
                return current
    return None

async def work(job,state,*,local=None):
    council=None
    def progress(**kw):
        job.update(kw,status="running")
        if council:
            job["partial"]={"opinions":council.opinions,"tools":council.tools}
            job["rounds"]=council.rounds
        save_job(job)
    council=(Council(state,progress=progress,model_factory=local.model) if local else Council(state,progress=progress))
    try:
        job["result"]=await (local.run(council) if local else council.run())
        job.update(status="done",progress="会商完成 · 等待用户选择")
    except asyncio.CancelledError:
        if local and local.service.closing:
            job.update(status="error",error="工作台已关闭，本机会商已停止。")
        else:
            job.update(status="cancelled",error="用户已停止本次会商，可重新发起。")
    except RuleError as e:
        job.update(status="error",error=str(e))
    except Exception:
        job.update(status="error",error="会商服务出现异常，已停止。可重试或使用规则操作。")
    finally:
        job["partial"]={"opinions":council.opinions,"tools":council.tools}
        job["calls"]=council.calls
        job["rounds"]=council.rounds
        try:
            finish(job)
        finally:
            TASKS.pop(_task_key(job["id"]),None)

def _enqueue(session, *, service=None, revision=None):
    sid = session["id"]
    if service is not None and revision != session["state"]["revision"]:
        raise RuleError("局面已更新，请刷新后重新确认。")
    existing = active_job(sid)
    if existing:
        if ((existing.get("mode") == "local") != (service is not None)
                or service is not None and existing["revision"] != revision):
            raise RuleError("本档案已有其他会商，请刷新查看进度。")
        return existing
    if len(TASKS) >= 8:
        raise RuleError("会商队列已满，请稍后再试")
    local = service.prepare(session, revision) if service is not None else None
    job = {"id":uuid4().hex, "sid":sid, "revision":session["state"]["revision"],
           "record_index":len(session["records"]), "status":"queued", "progress":"准备公开证据"}
    if local:
        job.update(mode="local", local_receipt=local.receipt, local_started=time.monotonic())
    with _registration:
        save_job(job)
        TASKS[_task_key(job["id"])] = asyncio.create_task(work(job,session["state"],local=local))
    return job


def register(app):
    @app.post("/api/sessions/{sid}/consultations")
    async def start(sid:str):
        session=store.get(sid)
        if session["paused"]: raise RuleError("项目已暂停，请先继续")
        HTTPModel()
        return _enqueue(session)

    @app.post("/api/sessions/{sid}/consultations/local", include_in_schema=False)
    async def start_local(sid:str, request:Request, body:LocalRequest):
        service = service_for(request)
        if service is None:
            raise HTTPException(404, "本次工作台未启用本机会商。")
        return _enqueue(store.get(sid), service=service, revision=body.revision)

    @app.get("/api/sessions/{sid}/consultations/active")
    def active(sid:str):
        store.get(sid)
        return active_job(sid)
    @app.get("/api/consultations/{jid}")
    def status(jid:str): return get_job(jid)
    @app.post("/api/consultations/{jid}/cancel")
    async def cancel(jid:str):
        job=get_job(jid)
        task=TASKS.get(_task_key(jid))
        if task:
            task.cancel()
            try: await task
            except asyncio.CancelledError: pass
            job=get_job(jid)
            if job["status"] in ("queued","running"):
                job.update(status="cancelled",error="用户已停止本次会商，可重新发起。")
                finish(job)
            TASKS.pop(_task_key(jid),None)
        return job

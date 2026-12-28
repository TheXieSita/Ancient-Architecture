"""Authenticated human API and the separate capability-only endpoint used by stdio."""
import base64
import binascii
import secrets
import os
import logging
from collections import deque
from ..http_boundary import protect, same_origin
import threading
from time import time

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import ValidationError

from . import contracts as c, evidence, workbench, identity
from .ledger import Actor, FILES, check, event, get_task, granted, task, version
from .. import detail_regions, observation

BASE = "/api/agent"
SCOPES = {**dict.fromkeys(workbench.TOOLS, "workbench"),
          "read_agent_guide": "read", "project_context": "read", "component_library": "read", "list_tasks": "read",
          "get_task": "read", "archive_report": "read", "read_photo": "photos",
          "list_versions": "models", "read_asset": "models", "import_glb": "models",
          "list_assignments": "tasks", "submit_plan": "tasks", "create_task": "tasks", "edit_task_draft": "tasks",
          "control_task": "tasks", "draft_advice": "advice", "submit_advice": "advice"}
MIMES = {"glb": "model/gltf-binary", "blend": "application/octet-stream",
         "preview": "image/png", "report": "application/json"}


def delegated(db, actor, name, data):
    pid = actor.pid
    if name in workbench.TOOLS:
        return workbench.delegated(db, actor, name, data)
    if name == "read_agent_guide":
        c.Strict.model_validate(data)
        # 正文由 stdio 进程从固定文件读取。网关只核验本次授权。
        return {"ok": True}
    if name in {"project_context", "component_library", "list_tasks", "list_versions", "archive_report"}:
        c.Strict.model_validate(data)
    if name == "project_context":
        return {"project": evidence.project(pid), "page": f"/?agents=1&project={pid}",
                "last_selection": db.focus.get(pid),
                "archive": evidence.report(pid), "notice": evidence.UNKNOWN}
    if name == "component_library":
        return evidence.library()
    if name == "archive_report":
        return evidence.report(pid)
    if name == "read_photo":
        return evidence.reference(pid, c.Photo.model_validate(data).region)
    if name == "list_assignments":
        c.Strict.model_validate(data)
        with db.tx(False) as conn:
            granted(conn, actor, "models", "tasks")
            items = []
            for row in conn.execute("SELECT * FROM tasks WHERE pid=? AND owner=? AND status='waiting'",
                                    (pid, actor.grant)):
                draft = c.Draft.model_validate_json(row["draft"])
                if draft.assignee == actor.grant:
                    items.append(dict(task_id=row["id"], component=draft.component,
                                      width_m=draft.width_m, bays=draft.bays))
            return {"assignments": items}
    if name == "submit_plan":
        return db.accept_plan(actor, c.Plan.model_validate(data))
    if name == "create_task":
        return db.create(actor, c.Create.model_validate(data))
    if name == "edit_task_draft":
        return db.edit_task_draft(actor, c.EditTaskDraft.model_validate(data))
    if name == "control_task":
        command = c.Control.model_validate(data)
        return db.control(actor, command.task_id, command.action)
    if name == "import_glb":
        try:
            raw = base64.b64decode(c.ImportGLB.model_validate(data).data, validate=True)
        except binascii.Error:
            raise HTTPException(422, "文件编码不正确") from None
        return db.import_glb(actor, raw)
    if name == "draft_advice":
        return evidence.advice(pid, **c.AdviceDraft.model_validate(data).model_dump())
    if name == "submit_advice":
        advice = c.Advice.model_validate(data)
        with db.tx() as conn:
            granted(conn, actor, "advice")
            conn.execute("INSERT INTO suggestions(pid,author,text,uncertainty,created) VALUES(?,?,?,?,?)",
                         (pid, actor.label, advice.text, advice.uncertainty, time()))
            event(conn, actor, "已提交建议，等待人工复核")
        return {"submitted": True, "status": "待人工复核"}
    with db.tx(False) as conn:
        if name == "list_tasks":
            return {"tasks": [task(row) for row in conn.execute(
                "SELECT * FROM tasks WHERE pid=? ORDER BY rowid DESC LIMIT 200", (pid,))]}
        if name == "get_task":
            return task(get_task(conn, pid, c.TaskID.model_validate(data).task_id))
        if name == "list_versions":
            return {"versions": [version(row) for row in conn.execute(
                "SELECT * FROM versions WHERE pid=? ORDER BY number DESC", (pid,))]}
        if name == "read_asset":
            req = c.Asset.model_validate(data)
            blob = db.file(conn, pid, req.version_id, req.file)
            check(req.offset < len(blob), "起始位置超出文件", 422)
            part = blob[req.offset:req.offset + 192 * 1024]
            return dict(total=len(blob), offset=req.offset, mime=MIMES[req.file],
                        data=base64.b64encode(part).decode("ascii"), sha256=evidence.sha(blob))
    raise HTTPException(403, "未授权工具")


class Session:
    def __init__(self, root, port, *, integrated=False, pair_workbench=False):
        self.integrated = integrated
        self.pair_workbench = pair_workbench or not integrated
        self.root = root
        self.port = port
        self.cookie = f"gj_center_{port}"
        self.instance = secrets.token_hex(20)
        self.tokens = {}
        self.failures = deque()
        self.lock = threading.Lock()

    def rotate(self):
        self.code = secrets.token_urlsafe(18)
        temp = self.root / ("pair-" + secrets.token_hex(8) + ".tmp")
        with os.fdopen(os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w", encoding="ascii") as stream:
            from .private_files import restrict
            restrict(temp)
            stream.write(self.code)
        temp.replace(self.root / "pair.txt")

    def login(self, code, response):
        with self.lock:
            now = time()
            while self.failures and self.failures[0] < now - 60:
                self.failures.popleft()
            check(len(self.failures) < 10, "尝试次数过多，请稍后再试", 429)
            if not code.isascii() or not secrets.compare_digest(code, self.code):
                self.failures.append(now)
                logging.getLogger(__name__).warning("本机配对失败")
                raise HTTPException(401, "配对码有误或已使用，请读取最新配对码")
            self.failures.clear()
            self.rotate()
            token = secrets.token_urlsafe(32)
            self.tokens = {k: exp for k, exp in self.tokens.items() if exp > time()}
            self.tokens[token] = time() + 8 * 3600
            response.set_cookie(self.cookie, token, max_age=8 * 3600, httponly=True, samesite="strict", path="/api" if self.pair_workbench else BASE)
        return {"ok": True}

    async def guard(self, request, call_next):
        def deny(message, status=403):
            return protect(JSONResponse({"detail": message}, status_code=status), request.scope["path"])
        path = request.scope["path"]
        if not path.startswith(BASE + "/"):
            # Project tokens never act as human sessions, even alongside cookies.
            if path.startswith("/api/") and request.headers.get("authorization", "").lower().startswith("bearer "):
                return deny("项目令牌只能通过 MCP 工具使用")
        host = request.headers.get("host")
        if not request.client or request.client.host != "127.0.0.1":
            return deny("仅本机访问")
        nonce = identity.challenge(request)
        if nonce and host == f"127.0.0.1:{self.port}":
            return protect(JSONResponse({"proof": identity.proof(self.instance, nonce)}), path)
        if (path == BASE + "/instance" and request.method == "GET"
                and host in (f"127.0.0.1:{self.port}", f"localhost:{self.port}")):
            info = {"instance": self.instance, "port": self.port, "integrated": self.integrated}
            if self.pair_workbench:
                info["pair_workbench"] = True
                info["workbench_locked"] = self.tokens.get(request.cookies.get(self.cookie), 0) <= time()
            return protect(JSONResponse(info), path)
        public_desk = not self.pair_workbench and not path.startswith(BASE + "/")
        if host != f"127.0.0.1:{self.port}" and not (public_desk and host == f"localhost:{self.port}"):
            return deny("协作中心仅接受指定本机地址")
        if path.startswith("/api/"):
            if not same_origin(request):
                return deny("禁止跨站访问")
            is_tool = path.startswith(BASE + "/tool/")
            if is_tool:
                if request.method != "POST" or "origin" in request.headers:
                    return deny("仅供本机 MCP 连接使用")
                if path == BASE + "/tool/import_glb":
                    kind, _, token = request.headers.get("authorization", "").partition(" ")
                    if kind != "Bearer" or not 20 <= len(token) <= 512:
                        return deny("需要项目授权", 401)
                    try:
                        self.db.authenticate(token, "models")
                    except HTTPException as exc:
                        return deny(exc.detail, exc.status_code)
            elif not public_desk and path != BASE + "/pair" and self.tokens.get(request.cookies.get(self.cookie), 0) <= time():
                return deny("请在 Agent 协作中心使用本机配对码连接，再回到当前页面。", 401)
            if path.startswith(BASE + "/") and not is_tool and request.method != "GET":
                if request.headers.get("x-agent-ui") != "1":
                    return deny("请从协作中心执行此操作")
            if request.method in ("POST", "PUT", "PATCH") and path.startswith(BASE + "/"):
                limit = 33 * 1024**2 if path.endswith("/tool/import_glb") else (
                    24 * 1024**2 if path.endswith("/imports") else 10 * 1024**2 if path.endswith("/projects") else 65536)
                length = request.headers.get("content-length", "")
                if not length.isdigit() or len(length) > 10 or int(length) > limit or "transfer-encoding" in request.headers:
                    return deny("请求超过允许大小或缺少长度", 413)
        return protect(await call_next(request), path)


def install(app: FastAPI, pool, session: Session):
    db = pool.db
    session.db = db
    app.middleware("http")(session.guard)
    router = APIRouter(prefix=BASE)

    @app.exception_handler(RequestValidationError)
    @app.exception_handler(ValidationError)
    async def invalid(request, exc):
        return JSONResponse({"detail": "参数不符合工具契约，请检查类型、范围或必填项"}, status_code=422)

    @router.post("/pair")
    def pair(body: c.Pair, response: Response):
        return session.login(body.code, response)

    @router.post("/logout")
    def logout(request: Request, response: Response):
        with session.lock:
            cookie = request.cookies.get(session.cookie, "")
            session.tokens.pop(cookie, None)
            browser = evidence.sha(cookie.encode())
            with db.tx() as conn:
                conn.execute("UPDATE workbench_sessions SET authorized_until=0 WHERE browser=?", (browser,))
                for pages in db.workbenches.values():
                    for sid in [k for k, page in pages.items() if page.browser == browser]:
                        del pages[sid]
        response.delete_cookie(session.cookie, path="/api" if session.pair_workbench else BASE)
        return {"ok": True}

    @router.get("/guide")
    def guide_download():
        from .guide import guide_markdown
        try:
            body = guide_markdown()
        except (ValueError, OSError):
            raise HTTPException(503, "未找到可用的 Agent 操作指南") from None
        return Response(body, media_type="text/markdown", headers={
            "Content-Disposition": 'attachment; filename="AGENTS.md"'
        })

    @router.get("/projects")
    def projects():
        return evidence.projects()

    @router.post("/projects")
    async def upload(request: Request):
        data, mime = await observation.read_photo(request)
        pid = evidence.sha(data)
        detail_regions.save_photo(pid, data, mime)
        with db.tx() as conn:
            event(conn, Actor(pid), "录入本机照片档案")
        return evidence.project(pid)

    @router.post("/tool/{name}")
    def tool(name: str, request: Request, body: dict):
        kind, _, token = request.headers.get("authorization", "").partition(" ")
        check(kind == "Bearer" and 20 <= len(token) <= 512, "需要项目授权", 401)
        ticket = pool.tickets.get(token)
        if ticket:
            role, job = ticket
            return job.invoke(role, name, body)
        check(name in SCOPES, "未开放的工具", 403)
        actor = db.authenticate(token, "read")
        try:
            with db.tx(False) as conn:
                granted(conn, actor, SCOPES[name])
            result = delegated(db, actor, name, body)
            # The approval text can contain a private provider endpoint and model.
            # Preserve task status but keep those details in the paired console.
            if name in {"list_tasks", "get_task", "create_task", "edit_task_draft", "control_task"}:
                for item in result["tasks"] if name == "list_tasks" else (result,):
                    if item.get("approval"):
                        item["approval"] = "需要本人审批"
        except (HTTPException, ValidationError):
            with db.tx() as conn:
                event(conn, actor, f"拒绝或未完成工具 · {name}")
            raise
        with db.tx() as conn:
            granted(conn, actor)
            # 页面操作在排队、派发和回执时各记录一次。状态查询不重复追加事件。
            if name not in workbench.TOOLS:
                event(conn, actor, f"调用工具 · {name}")
        return result

    def human(pid: str):
        evidence.project(pid)
        return Actor(pid)

    local = APIRouter(prefix="/p/{pid}")

    @local.get("/state")
    def state(actor: Actor = Depends(human)):
        return {"project": evidence.project(actor.pid), "agents": pool.agents, **db.state(actor.pid)}

    @local.post("/context")
    def context(body: c.Focus, actor: Actor = Depends(human)):
        if body.region is not None:
            check(any(r["number"] == body.region for r in evidence.project(actor.pid)["regions"]), "选区不存在", 404)
        if body.version is not None:
            with db.tx(False) as conn:
                check(conn.execute("SELECT 1 FROM versions WHERE pid=? AND id=?", (actor.pid, body.version)).fetchone(),
                      "版本不存在", 404)
        db.focus[actor.pid] = {**body.model_dump(), "updated": time()}
        return {"ok": True}

    def page_login(request: Request):
        check("authorization" not in request.headers, "工作台只接受已配对页面", 403)
        cookie = request.cookies[session.cookie]
        return evidence.sha(cookie.encode()), session.tokens.get(cookie, 0)

    @local.get("/workbench/status")
    def workbench_status(actor: Actor = Depends(human), login=Depends(page_login)):
        return workbench.status(db, actor, SCOPES)

    @local.post("/workbench/poll")
    def poll(body: c.WorkbenchPoll, actor: Actor = Depends(human), login=Depends(page_login)):
        return workbench.poll(db, actor, body, *login)

    @local.post("/workbench/ack")
    def ack(body: c.WorkbenchAck, actor: Actor = Depends(human), login=Depends(page_login)):
        return workbench.ack(db, actor, body, login[0])

    @local.post("/workbench/close")
    def close(body: c.WorkbenchSession, actor: Actor = Depends(human), login=Depends(page_login)):
        return workbench.close(db, actor, body, login[0])

    @local.post("/discover")
    def discover(actor: Actor = Depends(human)):
        pool.discover()
        return {"agents": pool.agents}

    @local.post("/grants")
    def grant(body: c.Grant, actor: Actor = Depends(human)):
        return db.grant(actor, body)

    @local.post("/grants/{gid}/revoke")
    def revoke(gid: c.ID, actor: Actor = Depends(human)):
        db.stop(actor, gid)
        return {"ok": True}

    @local.post("/stop")
    def stop(actor: Actor = Depends(human)):
        db.stop(actor)
        return {"ok": True}

    @local.post("/tasks")
    def create(body: c.Create, actor: Actor = Depends(human)):
        return db.create(actor, body)

    @local.post("/tasks/{tid}/edit")
    def edit(tid: c.ID, body: c.Edit, actor: Actor = Depends(human), login=Depends(page_login)):
        return db.edit(actor, tid, body.draft, body.expected_updated)

    @local.post("/tasks/{tid}/charge")
    def reconcile(tid: c.ID, body: c.Charge, actor: Actor = Depends(human)):
        return db.reconcile(actor, tid, body)

    @local.post("/tasks/{tid}/{action}")
    def control(tid: c.ID, action: str, actor: Actor = Depends(human)):
        return db.control(actor, tid, action)

    @local.post("/versions/{vid}/{decision}")
    def decide(vid: c.ID, decision: str, body: c.Decision, actor: Actor = Depends(human)):
        return db.decide(actor, vid, body.revision, decision)

    @local.get("/versions/{vid}/files/{filename}")
    def get_file(vid: c.ID, filename: str, actor: Actor = Depends(human)):
        check(filename in FILES.values(), "文件不存在", 404)
        key = next(k for k, v in FILES.items() if v == filename)
        with db.tx(False) as conn:
            data = db.file(conn, actor.pid, vid, key)
        return Response(data, media_type=MIMES[key])

    @local.post("/imports")
    async def imports(request: Request, actor: Actor = Depends(human)):
        from starlette.concurrency import run_in_threadpool
        return await run_in_threadpool(db.import_glb, actor, await request.body())

    router.include_router(local)
    app.include_router(router)

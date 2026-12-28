"""Trusted adapters. Untrusted input never supplies an executable, flag, URL or path."""
from __future__ import annotations

import asyncio
import base64
from importlib import metadata
import json
import logging
import os
import secrets
import sqlite3
import subprocess
import sys
import threading
import time
from typing import Protocol

from fastapi import HTTPException

from . import evidence, geometry
from .contracts import Build, Draft, Photo, Plan, Strict
from .ledger import Actor, FILES, Ledger, check, ensure_project, event, get_task, granted, uid
from .. import settings, vision_review
from ..model import HTTPModel, ModelError
from ..store import dump


class Adapter(Protocol):
    def execute(self, job: Job) -> dict: ...


class StdioAgent:
    """Delegate a single stage to a new process with an expiring, stage-only ticket."""
    def __init__(self, role):
        self.role = role

    def execute(self, job):
        token = secrets.token_urlsafe(36)
        env = {k: os.environ[k] for k in ("SystemRoot", "WINDIR", "TEMP", "TMP", "LANG", "PATH")
               if k in os.environ}
        env.update(GUJIAN_AGENT_TOKEN=token, GUJIAN_AGENT_PORT=str(job.pool.port),
                   GUJIAN_AGENT_WORKER="1", PYTHONUTF8="1")
        job.pool.tickets[token] = (self.role, job)
        try:
            cmd = ([sys.executable, "--worker", self.role] if getattr(sys, "frozen", False)
                   else [sys.executable, "-B", "-m", "backend.collab.local_agent", self.role])
            with subprocess.Popen(cmd, env=env, cwd=evidence.ROOT, stdin=subprocess.DEVNULL,
                                  stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                  creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)) as proc:
                try:
                    while proc.poll() is None:
                        job.require_active()
                        time.sleep(.15)
                    out = proc.stdout.read(2048)
                finally:
                    if proc.poll() is None:
                        proc.kill()
                        proc.wait(5)
            check(proc.returncode == 0, job.failure or "本地 MCP 执行进程未返回有效结果，请检查依赖和服务端口")
            result = json.loads(out)
            check(result == dict(task_id=job.tid, role=self.role, accepted=True), "执行回执不匹配")
            return result
        finally:
            job.pool.tickets.pop(token, None)


class CodexPlanner:
    def execute(self, job):
        from . import adapters
        client = next((agent for agent in job.pool.agents if agent["id"] == "codex"), None)
        check(client and client["available"], client["detail"] if client else "Codex 未接入")
        job.log("正在请求 Codex 构件配色方案")
        job.external()
        plan = adapters.plan(job.draft, job.cancelled)
        Build(palette=plan["palette"])
        job.log("已收到并校验 Codex 方案")
        return plan


def vision_approval():
    from urllib.parse import urlsplit
    try:
        model = HTTPModel(vision=True)
    except ModelError:
        raise HTTPException(409, "未配置视觉模型，请在此副本的本机设置中配置后再发起会勘") from None
    url = urlsplit(model.base)
    check(url.hostname and not (url.username or url.password or url.query or url.fragment)
          and (url.scheme == "https" or (url.scheme == "http" and url.hostname in {"127.0.0.1", "localhost"})),
          "视觉服务地址不受支持")
    return f"将原图、选区和初审意见交给 {model.base} 的 {model.name} 做会勘和复核，使用已配置凭证，可能计费，最多三次模型调用。"


def approval(draft):
    if draft.agent == "codex":
        check(draft.component != "import", "导入模型保留其原有材质，请选择本地建模")
        return (f"使用本机 Codex 登录向 OpenAI 请求一次建模规划，可能消耗额度。"
                f"只提供构件 {draft.component}、宽度 {draft.width_m:g} 米与 {draft.bays} 间，不发送照片、标题或备注。")
    if draft.kind == "survey":
        return vision_approval()
    return None


async def survey(job):
    cfg = {k: v for k, v in settings.settings().items() if k.startswith(("MODEL_", "VISION_", "ANTHROPIC_"))}
    token = settings._task_config.set(cfg)
    guard = vision_review.before_request.set(job.require_active)
    try:
        job.external()
        future = asyncio.create_task(vision_review.run_survey(job.pid, job.draft.region, fresh=False))
        try:
            while not future.done():
                job.require_active()
                await asyncio.sleep(.2)
            result = await future
        finally:
            if not future.done():
                future.cancel()
                await asyncio.gather(future, return_exceptions=True)
        check(result["state"] == "已完成", "会勘未完成，请到选区查看失败原因及已保存阶段")
        return evidence.review(job.pid, job.draft.region)
    finally:
        vision_review.before_request.reset(guard)
        settings._task_config.reset(token)


class Archivist:
    def execute(self, job):
        draft = job.draft
        if draft.kind == "survey":
            job.log("调用现有会勘和逐条复核流程")
            return asyncio.run(survey(job))
        if draft.kind == "advice":
            job.log("核对选区、会勘记录与构件资料")
            result = evidence.advice(job.pid, draft.component, draft.region)
            return {**result, "status": "建议草稿，待人工复核"}
        if draft.kind == "review":
            job.log("提取原始证据和待复核判断")
            return evidence.review(job.pid, draft.region)
        job.log("按选区汇总已支持内容与疑问")
        return evidence.report(job.pid, draft.region)


class Job:
    def __init__(self, pool, row):
        self.pool, self.row = pool, row
        self.db = pool.db
        self.pid, self.tid = row["pid"], row["id"]
        self.draft = Draft.model_validate_json(row["draft"])
        self.actor = Actor(self.pid, "调度器", row["owner"])
        self.deadline = time.monotonic() + pool.timeout
        self.vid = uid()
        self.quality = self.inspection = self.plan = self.colors = self.failure = None
        self.hashes = {}
        self.lock = threading.Lock()

    @property
    def out(self):
        return self.db.path(self.pid, self.vid, FILES["glb"]).parent

    def owned(self, db):
        current = get_task(db, self.pid, self.tid)
        return current["status"] == "running" and current["attempt"] == self.row["attempt"]

    def valid(self, db):
        granted(db, self.actor)
        check(self.owned(db) and not self.pool.shutdown.is_set(), "工单已中止")
        if time.monotonic() >= self.deadline:
            raise TimeoutError("工单执行超时")

    def require_active(self):
        with self.db.tx(False) as db:
            self.valid(db)

    def cancelled(self):
        try:
            self.require_active()
            return False
        except (HTTPException, TimeoutError):
            return True

    def log(self, message):
        with self.db.tx() as db:
            self.valid(db)
            db.execute("UPDATE tasks SET stage=?,updated=? WHERE id=?", (message, time.time(), self.tid))
            event(db, self.actor, message, self.tid)

    def external(self):
        with self.db.tx() as db:
            self.valid(db)
            check(self.row["approval"] and approval(self.draft) == self.row["approval"], "外部调用未获当前授权")
            self.valid(db)
            consume = db.execute("UPDATE tasks SET cost=NULL,currency=NULL,approval=NULL WHERE id=? AND approval=?",
                                 (self.tid, self.row["approval"]))
            check(consume.rowcount == 1, "一次性审批已使用")
            event(db, self.actor, "准备外部调用，金额待供应商核对", self.tid)

    def invoke(self, role, name, args):
        with self.lock:
            self.require_active()
            if name == "job_context":
                Strict.model_validate(args)
                self.log(("建模" if role == "build" else "质检") + " Agent 已通过 MCP 读取工单")
                return dict(task_id=self.tid, project=self.pid, draft=self.draft.model_dump(),
                            plan=self.plan, quality=self.quality)
            if role == "build" and name == "read_photo":
                req = Photo.model_validate(args)
                check(req.region == self.draft.region, "选区未授权", 403)
                self.log("建模 Agent 正在依据参考图提取配色")
                photo = evidence.reference(self.pid, req.region)
                self.require_active()
                return photo
            if role == "build" and name == "job_build":
                check(self.quality is None and not self.out.exists(), "本工单已开始建模")
                self.colors = Build.model_validate(args).palette
                return self.build()
            if role == "inspect" and name == "job_inspect":
                Strict.model_validate(args)
                check(self.quality and self.inspection is None, "没有待检查的结果")
                self.log("质检 Agent 正在核对交付文件和几何指标")
                verified = geometry.validate_source(self.out / FILES["glb"])
                check(self.manifest() == self.hashes, "文件已变化")
                self.require_active()
                check(verified["triangles"] == self.quality["triangles"], "三角面数不一致")
                self.inspection = dict(passed=True, checks=["静态 GLB", "三角面数", "文件摘要", "总宽"],
                                       triangles=verified["triangles"], width=self.quality["dimensions"][0])
                if self.draft.assignee and self.plan.get("form"):
                    self.inspection["checks"].append("BLEND 与 GLB 推测比例")
                    self.inspection["measured_form"] = self.quality["glb"]["measured_form"]
                return self.inspection
            raise HTTPException(403, "工单不允许此操作")

    def manifest(self):
        return {key: evidence.sha(self.db.path(self.pid, self.vid, name).read_bytes()) for key, name in FILES.items()}

    def build(self):
        self.out.mkdir(parents=True, exist_ok=False)
        snap = json.loads(self.row["evidence"])
        ref = evidence.reference(self.pid, self.draft.region)
        photo = self.out / "reference.jpg"
        with photo.open("xb") as stream:
            stream.write(base64.b64decode(ref["data"]))
        source = None
        if self.draft.source:
            with self.db.tx(False) as db:
                path, expected = self.db.source(db, self.pid, self.draft.source)
                data = path.read_bytes()
                check(evidence.sha(data) == expected == snap["source_sha256"], "引用文件已变化")
                source = self.out / "source.glb"
                with source.open("xb") as stream:
                    stream.write(data)
        try:
            params = {**self.draft.model_dump(), "palette": self.colors}
            if self.draft.assignee and self.plan.get("form"):
                params["form"] = self.plan["form"]
            quality = geometry.build(self.out, params, photo, source, self.cancelled, self.log)
        except OSError as exc:
            if isinstance(exc, (TimeoutError, InterruptedError)):
                self.failure = str(exc)[:160]
            else:
                self.failure = "本机文件或 Blender 进程不可用"
            raise HTTPException(409, self.failure) from None
        except (RuntimeError, ValueError) as exc:
            self.failure = str(exc)[:160]
            raise HTTPException(409, "建模或复验未通过") from None
        # The private Blender run hashes its outputs before copying them out.
        # Never bless a replacement file by computing a fresh baseline alone.
        hashes = self.manifest()
        check(quality.get("passed") is True, "模型未通过复验")
        for key, name in FILES.items():
            if key != "report":
                check(quality["files"][name]["sha256"] == hashes[key], "交付物与复验报告不符")
        report = self.db.path(self.pid, self.vid, FILES["report"]).read_bytes()
        try:
            verified = json.loads(report)
        except ValueError:
            raise HTTPException(409, "复验报告无法读取") from None
        check(evidence.sha(report) == hashes["report"] and verified == quality, "复验报告已变化")
        self.require_active()
        self.quality, self.hashes = quality, hashes
        return {"quality": self.quality}

    def run(self):
        with self.db.tx(False) as db:
            check(self.db._bind(db, self.actor, self.draft) == self.row["evidence"], "原始证据已变化")
        self.require_active()
        if self.draft.kind != "model":
            return self.pool.adapters["archivist"].execute(self)
        check(self.pool.blender, self.pool.blender_error)
        if self.draft.agent == "codex":
            self.plan = self.pool.adapters["codex"].execute(self)
        if self.draft.assignee:
            with self.db.tx(False) as db:
                row = db.execute("SELECT content FROM plans WHERE task_id=? AND assignee=?",
                                 (self.tid, self.draft.assignee)).fetchone()
                check(row, "未找到指定客户端的规划")
                saved = Plan(task_id=self.tid, **json.loads(row[0]))
                check(not saved.form or saved.form.component == self.draft.component, "规划与委派构件不符")
                self.plan = saved.model_dump(exclude={"task_id"}, exclude_none=True)
        self.log("正在启动独立建模进程")
        self.pool.adapters["blender"].execute(self)
        check(self.quality, "执行方未返回有效产物")
        if self.draft.inspect:
            self.log("正在交给独立质检进程")
            self.pool.adapters["inspector"].execute(self)
            check(self.inspection, "未收到质检结果")
        return dict(version_id=self.vid, plan=self.plan, palette=self.colors,
                    inspection=self.inspection, evidence=json.loads(self.row["evidence"]), notice=evidence.UNKNOWN)

    def finish(self, result):
        with self.db.tx() as db:
            self.valid(db)
            check(self.db._bind(db, self.actor, self.draft) == self.row["evidence"], "原始证据已变化")
            if self.quality:
                check(self.hashes == self.manifest(), "交付物已变化")
                ensure_project(db, self.pid)
                number = db.execute("SELECT COALESCE(MAX(number),0)+1 FROM versions WHERE pid=?", (self.pid,)).fetchone()[0]
                db.execute("INSERT INTO versions VALUES(?,?,?,?,?,?,'pending',?,?,?)",
                           (self.vid, self.pid, number, self.tid, self.draft.title, time.time(),
                            dump(self.quality), self.row["draft"], dump(self.hashes)))
                db.execute("UPDATE projects SET revision=revision+1 WHERE pid=?", (self.pid,))
            # The lease or execution deadline may expire while hashing large assets.
            # Recheck inside this transaction so a late version and revision roll back together.
            self.valid(db)
            self.db._transition(db, self.actor, self.tid, "completed", "已交付，等待人工审阅" if self.quality else "已完成")
            db.execute("UPDATE tasks SET result=? WHERE id=?", (dump(result), self.tid))

    def execute(self):
        try:
            self.finish(self.run())
            return
        except HTTPException as exc:
            error = str(exc.detail)
        except asyncio.CancelledError:
            error = "异步任务已中断，可手动恢复"
        except TimeoutError:
            error = "超过执行时限，可重新发起"
        except Exception as exc:
            error = "执行未完成，请检查客户端和运行环境 · " + type(exc).__name__
        with self.db.tx() as db:
            if self.owned(db):
                status = "paused" if self.pool.shutdown.is_set() else "failed"
                try:
                    granted(db, self.actor)
                except HTTPException:
                    status, error = "cancelled", "授权已撤销或过期"
                self.db._transition(db, self.actor, self.tid, status, "执行中断", error=error)


def worker_sdk_available():
    try:
        if not metadata.version("mcp").startswith("1."):
            return False
        # Import both sides of the stdio bridge, including their SDK dependencies.
        from . import local_agent, mcp_server
        return callable(local_agent.run) and callable(mcp_server.create_server)
    except (ImportError, OSError):
        return False


class Pool:
    def __init__(self, root, port, timeout=600):
        self.db, self.port, self.timeout = Ledger(root, approval), port, timeout
        self.shutdown = threading.Event()
        self.tickets = {}
        self.adapters: dict[str, Adapter] = {"blender": StdioAgent("build"), "inspector": StdioAgent("inspect"),
                                            "archivist": Archivist(), "codex": CodexPlanner()}
        self.blender = None
        self.blender_error = "未检测到后台 Blender"
        self.agents = []
        self.thread = threading.Thread(target=self.loop, daemon=True, name="gujian-collab")

    def discover(self):
        from . import adapters
        clients = adapters.discover()
        sdk = worker_sdk_available()
        self.blender = geometry.probe() if sdk else None
        self.blender_error = ("未检测到后台 Blender" if sdk else
                              "MCP SDK 1.x 不可用，请在当前虚拟环境安装 requirements.lock.txt 中的依赖")
        self.agents = [
            dict(id="blender", name="木作建模", available=bool(self.blender),
                 detail=f"{self.blender} · 本机规则 Agent" if self.blender else self.blender_error,
                 capabilities=["参数化建模", "参考图取色", "UV", "优化", "GLB", "BLEND"]),
            dict(id="inspector", name="资产质检", available=bool(self.blender),
                 detail="本机独立进程" if self.blender else self.blender_error,
                 capabilities=["重开复验", "尺度", "材质", "文件校验"]),
            dict(id="archivist", name="档案复核", available=True,
                 detail="本机档案服务，视觉会勘需单独配置和审批", capabilities=["复核清单", "报告", "会勘", "修缮建议"]),
            *clients,
        ]

    def loop(self):
        while not self.shutdown.wait(.35):
            try:
                row = self.db.claim()
                if row:
                    try:
                        job = Job(self, row)
                    except ValueError:
                        # A saved draft may no longer match the current schema.
                        with self.db.tx() as db:
                            current = get_task(db, row["pid"], row["id"])
                            if current["status"] == "running" and current["attempt"] == row["attempt"]:
                                self.db._transition(db, Actor(row["pid"], "调度器"), row["id"],
                                                    "failed", "工单参数无效", error="请按当前格式新建工单")
                        continue
                    job.execute()
            except sqlite3.Error as exc:
                logging.error("队列数据库暂时不可用 %s", type(exc).__name__)
                self.shutdown.wait(2)

    def start(self):
        self.db.recover()
        self.discover()
        self.thread.start()

    def close(self):
        self.shutdown.set()
        if self.thread.is_alive():
            self.thread.join(12)

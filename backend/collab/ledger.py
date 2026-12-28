"""Single-writer transitions, immutable asset directories and project-scoped leases."""
from contextlib import contextmanager
from dataclasses import dataclass
import json
import math
from pathlib import Path
import secrets
import sqlite3
from time import time
from uuid import uuid4

from fastapi import HTTPException

from . import evidence
from .contracts import Create, Draft, EditTaskDraft
from ..store import dump

FILES = {"glb": "model.glb", "blend": "model.blend", "preview": "preview.png", "report": "quality.json"}
ACTIVE = ("waiting", "queued", "running", "approval", "paused")
SCHEMA = """
CREATE TABLE IF NOT EXISTS projects(pid TEXT PRIMARY KEY, revision INTEGER DEFAULT 0, adopted TEXT);
CREATE TABLE IF NOT EXISTS grants(id TEXT PRIMARY KEY,pid TEXT,token_hash TEXT UNIQUE,label TEXT,
 scopes TEXT,expires REAL,revoked INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY,pid TEXT,request_key TEXT,fingerprint TEXT,
 draft TEXT,created REAL,updated REAL,status TEXT,stage TEXT,attempt INTEGER DEFAULT 0,
 error TEXT,result TEXT,cost REAL DEFAULT 0,approval TEXT,owner TEXT,evidence TEXT,
 UNIQUE(pid,request_key));
CREATE TABLE IF NOT EXISTS plans(task_id TEXT PRIMARY KEY, assignee TEXT, content TEXT, submitted REAL);
CREATE TABLE IF NOT EXISTS versions(id TEXT PRIMARY KEY,pid TEXT,number INTEGER,task_id TEXT UNIQUE,
 title TEXT,created REAL,decision TEXT,quality TEXT,params TEXT,hashes TEXT, UNIQUE(pid,number));
CREATE TABLE IF NOT EXISTS imports(id TEXT PRIMARY KEY,pid TEXT,sha TEXT,created REAL,UNIQUE(pid,sha));
CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY,pid TEXT,created REAL,actor TEXT,
 task_id TEXT,message TEXT);
CREATE TABLE IF NOT EXISTS suggestions(id INTEGER PRIMARY KEY,pid TEXT,author TEXT,
 text TEXT,uncertainty TEXT,created REAL);
CREATE TABLE IF NOT EXISTS workbench_sessions(
 pid TEXT NOT NULL, session_id TEXT NOT NULL, authorized_until REAL NOT NULL,
 PRIMARY KEY(pid,session_id));
CREATE INDEX IF NOT EXISTS idx_active_grants ON grants(pid,revoked,expires);
CREATE TABLE IF NOT EXISTS workbench_commands(
 id TEXT PRIMARY KEY, pid TEXT NOT NULL, owner TEXT NOT NULL, session_id TEXT NOT NULL,
 page TEXT NOT NULL, payload TEXT NOT NULL, status TEXT NOT NULL, created REAL NOT NULL, updated REAL NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS idx_active_workbench ON workbench_commands(pid,session_id)
 WHERE status IN ('queued','dispatched');
CREATE INDEX IF NOT EXISTS idx_tasks ON tasks(status,created);
CREATE INDEX IF NOT EXISTS idx_events ON events(pid,id);
"""


@dataclass(frozen=True)
class Actor:
    pid: str
    label: str = "本机用户"
    grant: str | None = None


def uid():
    return uuid4().hex


def check(ok, detail="操作与当前状态冲突，请刷新", status=409):
    if not ok:
        raise HTTPException(status, detail)


def event(db, actor, message, tid=None):
    db.execute("INSERT INTO events(pid,created,actor,task_id,message) VALUES(?,?,?,?,?)",
               (actor.pid, time(), actor.label, tid, message))


def one(db, sql, *args):
    row = db.execute(sql, args).fetchone()
    check(row, "项目内未找到该记录", 404)
    return row


def task(row):
    return {**{k: row[k] for k in ("id", "created", "updated", "status", "stage", "attempt", "error", "cost", "currency", "approval")},
            "draft": json.loads(row["draft"]), "result": json.loads(row["result"]) if row["result"] else None}


def version(row):
    prefix = f"/api/agent/p/{row['pid']}/versions/{row['id']}/files/"
    return {**{k: row[k] for k in ("id", "task_id", "number", "title", "created", "decision")},
            "quality": json.loads(row["quality"]), "params": json.loads(row["params"]),
            "files": {k: prefix + v for k, v in FILES.items()}}


def grant_info(row):
    return dict(id=row["id"], label=row["label"], scopes=json.loads(row["scopes"]),
                expires=row["expires"], revoked=bool(row["revoked"]))


def granted(db, actor, *required, assignment=False):
    if actor.grant is None:
        return
    row = db.execute("SELECT * FROM grants WHERE id=? AND pid=? AND revoked=0 AND expires>?",
                     (actor.grant, actor.pid, time())).fetchone()
    if assignment:
        check(row, "工单绑定的授权已失效，请更换授权或新建工单")
    else:
        check(row, "接管已失效", 401)
    check(set(required) <= set(json.loads(row["scopes"])), "当前授权范围不足", 403)


def workbench_expiry(db, pid, now):
    rows = db.execute("SELECT scopes,expires FROM grants WHERE pid=? AND revoked=0 AND expires>?", (pid, now))
    return max((r["expires"] for r in rows if {"read", "workbench"} <= set(json.loads(r["scopes"]))), default=0)


def permission(db, actor, draft):
    granted(db, actor, "tasks", {"model": "models", "advice": "advice"}.get(draft.kind, "workflows"))


def check_capacity(db, pid):
    count = db.execute("SELECT COUNT(*) FROM tasks WHERE pid=? AND status NOT IN ('completed','cancelled','failed')",
                       (pid,)).fetchone()[0]
    check(count < 50, "未完成工单已达上限", 429)


def get_task(db, pid, tid):
    return one(db, "SELECT * FROM tasks WHERE pid=? AND id=?", pid, tid)


def ensure_project(db, pid):
    db.execute("INSERT OR IGNORE INTO projects(pid) VALUES(?)", (pid,))
    return one(db, "SELECT * FROM projects WHERE pid=?", pid)


class Ledger:
    def __init__(self, root: Path, approval):
        from .private_files import private_root, restrict
        self.root = private_root(root)
        restrict(self.root)
        for suffix in ("", "-wal", "-shm"):
            existing = self.root / ("ledger.sqlite3" + suffix)
            if existing.is_symlink() or existing.exists():
                restrict(existing)
        ledger_file = self.root / "ledger.sqlite3"
        if not ledger_file.exists():
            with ledger_file.open("xb"):
                pass
            restrict(ledger_file)
        self.approval = approval
        self.focus = {}  # Per-process last explicit selection. No user navigation history.
        self.workbenches = {}  # Ephemeral browser sessions, accessed only under the SQLite writer lock.
        with self.tx(False) as db:
            db.execute("PRAGMA journal_mode=WAL")
            db.executescript(SCHEMA)
            if "browser" not in {r[1] for r in db.execute("PRAGMA table_info(workbench_sessions)")}:
                db.execute("ALTER TABLE workbench_sessions ADD COLUMN browser TEXT")
                db.execute("UPDATE workbench_sessions SET authorized_until=0")
            if "currency" not in {r[1] for r in db.execute("PRAGMA table_info(tasks)")}:
                db.execute("ALTER TABLE tasks ADD COLUMN currency TEXT")

    @contextmanager
    def tx(self, write=True):
        conn = sqlite3.connect(self.root / "ledger.sqlite3", timeout=10)
        conn.row_factory = sqlite3.Row
        try:
            with conn:
                if write:
                    conn.execute("BEGIN IMMEDIATE")
                yield conn
        finally:
            conn.close()

    def grant(self, actor, body):
        check(actor.grant is None, "只能由本人创建授权", 403)
        check("read" in body.scopes, "需保留基础读取权限", 422)
        ident, token = uid(), secrets.token_urlsafe(32)
        with self.tx() as db:
            now = time()
            expires = now + 60 * body.minutes
            if "workbench" in body.scopes:
                # Only overlapping grants continue a browser's existing authorization window.
                if workbench_expiry(db, actor.pid, now):
                    db.execute("UPDATE workbench_sessions SET authorized_until=MAX(authorized_until,?) "
                               "WHERE pid=? AND authorized_until>?", (expires, actor.pid, now))
                else:
                    self.workbenches.pop(actor.pid, None)
                    db.execute("UPDATE workbench_sessions SET authorized_until=0 WHERE pid=? AND authorized_until>0",
                               (actor.pid,))
            db.execute("INSERT INTO grants VALUES(?,?,?,?,?,?,0)",
                       (ident, actor.pid, evidence.sha(token.encode()), body.label,
                        dump(sorted(set(body.scopes))), expires))
            event(db, actor, f"授权 {body.label}，{body.minutes} 分钟，{' / '.join(body.scopes)}")
            return {**grant_info(one(db, "SELECT * FROM grants WHERE id=?", ident)), "token": token}

    def authenticate(self, token, scope):
        with self.tx(False) as db:
            row = db.execute("SELECT * FROM grants WHERE token_hash=?", (evidence.sha(token.encode()),)).fetchone()
            check(row, "无效的授权", 401)
            actor = Actor(row["pid"], f"MCP · {row['label']} · {row['id'][:6]}", row["id"])
            granted(db, actor, scope)
            return actor

    def stop(self, actor, grant=None):
        check(actor.grant is None, "只能由本人撤销授权", 403)
        with self.tx() as db:
            args = (actor.pid,)
            if grant:
                row = one(db, "SELECT * FROM grants WHERE pid=? AND id=?", actor.pid, grant)
                db.execute("UPDATE grants SET revoked=1 WHERE id=?", (grant,))
                message = "已撤销接管 · " + row["label"]
                args += (grant,)
            else:
                db.execute("UPDATE grants SET revoked=1 WHERE pid=?", args)
                message = "停止全部执行并撤销项目授权"
            rows = db.execute("SELECT id FROM tasks WHERE pid=? AND status IN ('waiting','queued','running','approval','paused')"
                              + (" AND owner=?" if grant else ""), args).fetchall()
            for row in rows:
                self._transition(db, actor, row["id"], "cancelled", message)
            cancelled = db.execute(
                "UPDATE workbench_commands SET status='cancelled',updated=? "
                "WHERE pid=? AND status IN ('queued','dispatched')" + (" AND owner=?" if grant else ""),
                (time(), *args),
            ).rowcount
            now = time()
            until = workbench_expiry(db, actor.pid, now)
            db.execute("UPDATE workbench_sessions SET authorized_until=? WHERE pid=? AND authorized_until>?",
                       (until, actor.pid, now))
            if not until:
                self.workbenches.pop(actor.pid, None)
            if cancelled:
                event(db, actor, f"已取消 {cancelled} 个工作台操作")
            event(db, actor, f"{message}，停止 {len(rows)} 项")

    def _transition(self, db, actor, tid, status, stage, approval=None, error=None):
        db.execute("UPDATE tasks SET status=?,stage=?,updated=?,error=?,approval=? WHERE pid=? AND id=?",
                   (status, stage, time(), error, approval, actor.pid, tid))
        event(db, actor, stage if not error else stage + " · " + error, tid)

    def _ready(self, db, actor, tid, draft):
        if draft.assignee:
            check(not actor.grant or draft.assignee == actor.grant, "禁止代其他授权接单", 403)
            granted(db, Actor(actor.pid, grant=draft.assignee), "tasks", "models", assignment=True)
            db.execute("UPDATE tasks SET owner=? WHERE id=?", (draft.assignee, tid))
            if not db.execute("SELECT 1 FROM plans WHERE task_id=?", (tid,)).fetchone():
                self._transition(db, actor, tid, "waiting", "等待指定 MCP 客户端提交配色与依据，可附形制建议")
                return
        approval = self.approval(draft)
        if approval:
            self._transition(db, actor, tid, "approval", "等待本人审批", approval)
        else:
            self._transition(db, actor, tid, "queued", "已加入本机队列")

    def accept_plan(self, actor, plan):
        with self.tx() as db:
            granted(db, actor, "tasks", "models")
            row = get_task(db, actor.pid, plan.task_id)
            draft = Draft.model_validate_json(row["draft"])
            check(actor.grant and actor.grant == draft.assignee == row["owner"], "不是指定接单方", 403)
            check(row["status"] == "waiting", "工单已处理或取消")
            if plan.form:
                check(plan.form.component == draft.component, "形制建议与委派构件不符", 422)
            db.execute("INSERT INTO plans VALUES(?,?,?,?)",
                       (plan.task_id, actor.grant, plan.model_dump_json(exclude={"task_id"}, exclude_none=True), time()))
            db.execute("UPDATE tasks SET cost=NULL WHERE id=?", (plan.task_id,))
            message = "收到推测参数，待人工审阅，已交给本机建模" if plan.form else "收到外部规划，已交给本机建模"
            self._transition(db, actor, plan.task_id, "queued", message)
            return {"task_id": plan.task_id, "status": "queued"}

    def reconcile(self, actor, tid, charge):
        check(actor.grant is None, "账单仅由本人核对", 403)
        with self.tx() as db:
            row = get_task(db, actor.pid, tid)
            check(row["status"] in ("completed", "cancelled", "failed") and row["cost"] is None,
                  "仅可核对已结束且金额未知的工单")
            db.execute("UPDATE tasks SET cost=?,currency=?,updated=? WHERE id=?",
                       (charge.amount, charge.currency, time(), tid))
            event(db, actor, f"按账单核对累计金额 {charge.amount:.4f} {charge.currency}", tid)
            return task(get_task(db, actor.pid, tid))

    def _bind(self, db, actor, draft):
        permission(db, actor, draft)
        snap = evidence.snapshot(actor.pid, draft.region)
        if draft.source:
            path, sha = self.source(db, actor.pid, draft.source)
            check(path.is_file() and evidence.sha(path.read_bytes()) == sha, "引用资产缺失或已变化")
            snap["source_sha256"] = sha
        return dump(snap)

    def create(self, actor, body: Create):
        pid, draft = actor.pid, body.draft
        fingerprint = evidence.sha(body.model_dump_json().encode())
        with self.tx() as db:
            permission(db, actor, draft)
            # Keep legacy unscoped keys replayable for their original owner only.
            key = "v2:" + evidence.sha(((actor.grant or "human") + ":" + body.key).encode()) + ":" + evidence.sha(body.key.encode())
            old = db.execute("SELECT * FROM tasks WHERE pid=? AND request_key=?", (pid, key)).fetchone()
            if not old:
                old = db.execute("SELECT * FROM tasks WHERE pid=? AND owner IS ? AND request_key=?",
                                 (pid, actor.grant, body.key)).fetchone()
            if old:
                check(old["fingerprint"] == fingerprint and (old["owner"] == actor.grant or not actor.grant), "重复请求与原工单不一致")
                return task(old)
            check_capacity(db, pid)
            check(not actor.grant or not draft.assignee or draft.assignee == actor.grant, "禁止代其他授权接单", 403)
            snapshot = self._bind(db, actor, draft)
            tid, now = uid(), time()
            db.execute("""INSERT INTO tasks(id,pid,request_key,fingerprint,draft,created,updated,status,stage,owner,evidence)
                          VALUES(?,?,?,?,?,?,?,'draft','已保存草稿',?,?)""",
                       (tid, pid, key, fingerprint, draft.model_dump_json(), now, now, actor.grant, snapshot))
            event(db, actor, "新建工单 · " + draft.title, tid)
            if body.run:
                self._ready(db, actor, tid, draft)
            return task(get_task(db, pid, tid))

    def _save_draft(self, db, actor, row, draft, expected_updated):
        # The caller holds BEGIN IMMEDIATE through version comparison, evidence checks and save.
        check(row["status"] == "draft" and row["attempt"] == 0, "仅可修改未运行的草稿")
        check(row["updated"] == expected_updated, "草稿已变化，请重新读取并核对")
        snap = self._bind(db, actor, draft)
        if actor.grant:
            check(snap == row["evidence"], "原始证据已变化，请由本人核对")
            # Hashing a source asset can outlast a short grant.
            granted(db, actor, "read")
            permission(db, actor, draft)
        updated = max(time(), math.nextafter(row["updated"], math.inf))
        tid = row["id"]
        db.execute("UPDATE tasks SET draft=?,updated=?,evidence=?,owner=? WHERE pid=? AND id=?",
                   (draft.model_dump_json(), updated, snap, actor.grant, actor.pid, tid))
        event(db, actor, "已更新任务草稿", tid)
        return task(get_task(db, actor.pid, tid))

    def edit(self, actor, tid, draft, expected_updated):
        check(actor.grant is None, "草稿仅由本人编辑", 403)
        with self.tx() as db:
            return self._save_draft(db, actor, get_task(db, actor.pid, tid), draft, expected_updated)

    def edit_task_draft(self, actor, body: EditTaskDraft):
        with self.tx() as db:
            check(actor.grant, "需要项目授权", 403)
            granted(db, actor, "read", "tasks")
            row = get_task(db, actor.pid, body.task_id)
            check(row["owner"] == actor.grant, "仅可修改本授权持有的草稿", 403)
            original = Draft.model_validate_json(row["draft"])
            permission(db, actor, original)
            check(original.agent in {"blender", "archivist"} and original.kind in {"model", "advice", "review", "report"}
                  and not original.assignee and row["cost"] == 0 and not row["approval"] and not self.approval(original),
                  "仅可修改本地免费且未指派的草稿", 403)
            allowed = {"title", "notes"}
            if original.kind == "advice":
                allowed.add("component")
            elif original.kind == "model":
                allowed.add("optimize")
                if original.component != "import":
                    allowed.update(("component", "width_m", "bays"))
            check(body.changes.keys() <= allowed, "该类草稿不支持这些字段", 422)
            draft = Draft.model_validate({**original.model_dump(), **body.changes})
            check(not self.approval(draft), "修改后需要本人审批", 403)
            return self._save_draft(db, actor, row, draft, body.expected_updated)

    def control(self, actor, tid, action):
        allowed = {"pause": ("queued", "running"), "resume": ("paused", "failed"),
                   "run": ("draft",), "approve": ("approval",), "cancel": (*ACTIVE, "draft", "failed")}
        with self.tx() as db:
            row = get_task(db, actor.pid, tid)
            draft = Draft.model_validate_json(row["draft"])
            permission(db, actor, draft)
            check(action in allowed and row["status"] in allowed[action])
            check(not actor.grant or action != "approve", "只能本人审批", 403)
            check(not actor.grant or actor.grant == row["owner"],
                  "无权修改其他接管方的工单", 403)
            check(not (actor.grant and draft.assignee and actor.grant != draft.assignee),
                  "工单已指定其他接单方", 403)
            if action in ("pause", "cancel"):
                paused = action == "pause"
                self._transition(db, actor, tid, "paused" if paused else "cancelled",
                                 "已暂停，恢复时从当前工单重新执行" if paused else "已取消")
            else:
                if row["status"] == "failed":
                    check_capacity(db, actor.pid)
                if row["owner"]:
                    granted(db, Actor(actor.pid, grant=row["owner"]), assignment=True)
                check(self._bind(db, actor, draft) == row["evidence"], "输入已变化，请新建工单")
                if action == "approve":
                    check(row["approval"] and self.approval(draft) == row["approval"], "调用范围发生变化，请重新发起")
                    event(db, actor, "一次性批准 · " + row["approval"], tid)
                    db.execute("UPDATE tasks SET status='queued',stage='审批通过，等待执行',updated=? WHERE id=?", (time(), tid))
                else:
                    if actor.grant:
                        db.execute("UPDATE tasks SET owner=? WHERE id=?", (actor.grant, tid))
                    self._ready(db, actor, tid, draft)
            return task(get_task(db, actor.pid, tid))

    def recover(self):
        with self.tx() as db:
            for row in db.execute("SELECT * FROM tasks WHERE status='running' OR (status='queued' AND approval IS NOT NULL)").fetchall():
                self._transition(db, Actor(row["pid"], "队列"), row["id"], "paused", "进程中断，等待手动恢复")

    def claim(self):
        with self.tx() as db:
            now = time()
            for row in db.execute("""SELECT * FROM tasks WHERE status IN ('waiting','queued','running','approval','paused')
                        AND owner IS NOT NULL AND NOT EXISTS (
                            SELECT 1 FROM grants WHERE grants.id=tasks.owner AND grants.pid=tasks.pid
                            AND revoked=0 AND expires>?)""", (now,)).fetchall():
                self._transition(db, Actor(row["pid"], "队列"), row["id"], "cancelled", "授权已失效，任务已停止")
            if db.execute("SELECT 1 FROM tasks WHERE status='running'").fetchone():
                return
            row = db.execute("SELECT * FROM tasks WHERE status='queued' ORDER BY created LIMIT 1").fetchone()
            if row:
                db.execute("UPDATE tasks SET attempt=attempt+1,status='running',stage='正在分派',updated=? WHERE id=?",
                           (now, row["id"]))
                event(db, Actor(row["pid"], "调度器"), "领取工单", row["id"])
                return dict(get_task(db, row["pid"], row["id"]))

    def path(self, pid, ident, name):
        # All three components come from database identifiers or FILES, never supplied paths.
        base = self.root / "objects" / pid / ident
        path = base / name
        check(path.resolve() == path and path.is_relative_to(self.root), "不允许目录链接")
        return path

    def source(self, db, pid, ident):
        row = db.execute("SELECT sha FROM imports WHERE pid=? AND id=?", (pid, ident)).fetchone()
        if row:
            return self.path(pid, ident, FILES["glb"]), row["sha"]
        v = one(db, "SELECT hashes FROM versions WHERE pid=? AND id=?", pid, ident)
        return self.path(pid, ident, FILES["glb"]), json.loads(v["hashes"])["glb"]

    def import_glb(self, actor, data):
        from .blender_glb import inspect_glb
        check(len(data) <= 24 * 1024 ** 2, "文件超过 24 MiB", 413)
        try:
            inspect_glb(data)
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from None
        digest = evidence.sha(data)
        with self.tx() as db:
            granted(db, actor, "models")
            row = db.execute("SELECT id FROM imports WHERE pid=? AND sha=?", (actor.pid, digest)).fetchone()
            ident = row[0] if row else uid()
            path = self.path(actor.pid, ident, FILES["glb"])
            if row:
                check(path.is_file() and evidence.sha(path.read_bytes()) == digest, "已导入的模型缺失或已变化")
            else:
                count = db.execute("SELECT COUNT(*) FROM imports WHERE pid=?", (actor.pid,)).fetchone()[0]
                check(count < 32, "项目导入数量已达上限", 429)
                path.parent.mkdir(parents=True, exist_ok=False)
                with path.open("xb") as f:
                    f.write(data)
                db.execute("INSERT INTO imports VALUES(?,?,?,?)", (ident, actor.pid, digest, time()))
                event(db, actor, "导入静态 GLB · " + digest[:10])
            return dict(id=ident, name="GLB · " + digest[:10])

    def file(self, db, pid, vid, key):
        v = one(db, "SELECT hashes FROM versions WHERE pid=? AND id=?", pid, vid)
        path = self.path(pid, vid, FILES[key])
        check(path.is_file(), "版本文件缺失")
        data = path.read_bytes()
        check(evidence.sha(data) == json.loads(v["hashes"])[key], "版本文件校验失败，已阻止使用")
        return data

    def decide(self, actor, vid, revision, decision):
        check(actor.grant is None, "模型版本仅由本人决定", 403)
        pid = actor.pid
        with self.tx() as db:
            info = ensure_project(db, pid)
            check(info["revision"] == revision, "版本已变化，请刷新后复核")
            v = one(db, "SELECT * FROM versions WHERE pid=? AND id=?", pid, vid)
            check(v["decision"] == "pending" or (decision == "adopt" and v["decision"] == "history"))
            if decision == "adopt":
                check(json.loads(v["quality"])["passed"] is True, "模型尚未通过检查")
                for key in FILES:
                    self.file(db, pid, vid, key)
                row = get_task(db, pid, v["task_id"])
                check(self._bind(db, actor, Draft.model_validate_json(row["draft"])) == row["evidence"], "原始证据已变化")
                db.execute("UPDATE versions SET decision='history' WHERE pid=? AND decision='adopted'", (pid,))
                db.execute("UPDATE projects SET adopted=? WHERE pid=?", (vid, pid))
            else:
                check(decision == "reject", "不支持的决定", 422)
            db.execute("UPDATE versions SET decision=? WHERE id=?", ("adopted" if decision == "adopt" else "rejected", vid))
            db.execute("UPDATE projects SET revision=revision+1 WHERE pid=?", (pid,))
            event(db, actor, ("采用" if decision == "adopt" else "拒绝") + f"模型 V{v['number']}", v["task_id"])
        return {"ok": True}

    def state(self, pid):
        with self.tx(False) as db:
            db.execute("BEGIN")
            info = db.execute("SELECT * FROM projects WHERE pid=?", (pid,)).fetchone()
            def select(table, keep=None, *args):
                # Keep actionable records visible even after 200 newer entries.
                if keep:
                    return db.execute(f"""SELECT * FROM {table} WHERE pid=? AND (
                        {keep} OR rowid IN (SELECT rowid FROM {table} WHERE pid=? ORDER BY rowid DESC LIMIT 200))
                        ORDER BY rowid DESC""", (pid, *args, pid))
                return db.execute(f"SELECT * FROM {table} WHERE pid=? ORDER BY rowid DESC LIMIT 200", (pid,))
            return {"revision": info["revision"] if info else 0, "adopted": info["adopted"] if info else None,
                    "tasks": [task(row) for row in select("tasks", "status NOT IN ('completed','cancelled','failed')")],
                    "versions": [version(row) for row in select("versions", "decision='adopted'")],
                    "events": [dict(row) for row in select("events")],
                    "grants": [grant_info(row) for row in select("grants", "revoked=0 AND expires>?", time())],
                    "imports": [dict(id=r["id"], name="GLB · " + r["sha"][:10]) for r in select("imports")],
                    "suggestions": [dict(row) for row in select("suggestions")]}

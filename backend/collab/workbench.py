"""Project-scoped, one-shot browser actions. Only paired pages can poll and acknowledge."""

from dataclasses import dataclass
import json
from time import time
from typing import get_args

from fastapi import HTTPException

from . import contracts as c, evidence
from .ledger import Actor, check, event, get_task, granted, one, uid, workbench_expiry

PAGE_TTL = 15
COMMAND_TTL = 30
SCOPES = {"show_task": "tasks", "show_version": "models"}
TOOLS = {
    "list_workbenches": c.Strict,
    "control_workbench": c.WorkbenchControl,
    "get_workbench_command": c.WorkbenchCommand,
}
STATUS = {
    "dispatched": "已派发，等待页面确认",
    "succeeded": "页面确认成功",
    "failed": "页面报告失败",
    "expired": "页面离线或回执超时",
    "cancelled": "已取消",
}


@dataclass
class Page:
    poll: c.WorkbenchPoll
    browser: str
    updated: float
    expires: float


def _validate(conn, actor, payload):
    """Both target and granting authority may change while the action is queued."""
    scope = SCOPES.get(payload["action"])
    granted(conn, actor, "read", "workbench", *([scope] if scope else []))
    if "task_id" in payload:
        get_task(conn, actor.pid, payload["task_id"])
    if "version_id" in payload:
        one(conn, "SELECT id FROM versions WHERE pid=? AND id=?", actor.pid, payload["version_id"])
    if "region" in payload:
        regions = evidence.project(actor.pid)["regions"]
        check(any(r["number"] == payload["region"] for r in regions), "选区不存在", 404)


def _transition(conn, row, status):
    conn.execute("UPDATE workbench_commands SET status=?,updated=? WHERE id=?", (status, time(), row["id"]))
    payload = json.loads(row["payload"])
    event(conn, Actor(row["pid"], "工作台"), f"{payload['action']} · {row['id'][:8]} · {STATUS[status]}",
          payload.get("task_id"))


def _current(db, conn, pid):
    """Caller holds BEGIN IMMEDIATE, shared with revocation, delivery and acknowledgements."""
    now = time()
    pages = db.workbenches.setdefault(pid, {})
    for sid in list(pages):
        if not pages[sid].updated <= now < pages[sid].expires:
            pages.pop(sid, None)
    pending = {}
    rows = conn.execute("SELECT * FROM workbench_commands WHERE pid=? AND status IN ('queued','dispatched')",
                        (pid,)).fetchall()
    for row in rows:
        sid = row["session_id"]
        if sid not in pages or not 0 <= now - row["created"] < COMMAND_TTL:
            _transition(conn, row, "expired")
            continue
        try:
            granted(conn, Actor(pid, grant=row["owner"]), "read", "workbench")
        except HTTPException:
            _transition(conn, row, "cancelled")
            continue
        pending[sid] = row
    return pages, pending


def _receipt(conn, actor, cid):
    row = one(conn, "SELECT * FROM workbench_commands WHERE pid=? AND owner=? AND id=?", actor.pid, actor.grant, cid)
    status = row["status"]
    return dict(command_id=cid, session_id=row["session_id"], **json.loads(row["payload"]),
                status=status, ok={"succeeded": True, "failed": False}.get(status),
                created=row["created"], updated=row["updated"])


def status(db, actor, tool_names):
    """Paired console only. Return fixed action names, never raw event text or session handles."""
    check(not actor.grant, "工作台状态仅限配对页面", 403)
    with db.tx() as conn:
        pages, _ = _current(db, conn, actor.pid)
        scopes = set()
        for row in conn.execute("SELECT scopes FROM grants WHERE pid=? AND revoked=0 AND expires>?",
                                (actor.pid, time())):
            active = set(json.loads(row["scopes"]))
            if {"read", "workbench"} <= active:
                scopes.update(active)
        if not scopes:
            pages.clear()
        sessions = []
        for page in pages.values():
            actions = [a for a in page.poll.actions if SCOPES.get(a, "workbench") in scopes]
            sessions.append(dict(page=page.poll.page, region=page.poll.region, actions=actions, updated=page.updated))

        recent = []
        for row in conn.execute("""
            SELECT message,created FROM events WHERE pid=? AND actor LIKE 'MCP · %'
            AND (message LIKE '调用工具 · %' OR message LIKE '拒绝或未完成工具 · %')
            ORDER BY id DESC LIMIT 8""", (actor.pid,)):
            outcome, _, name = row["message"].partition(" · ")
            if name in tool_names:
                recent.append(dict(action=name, status="succeeded" if outcome == "调用工具" else "failed",
                                   updated=row["created"]))
        for row in conn.execute("""
            SELECT payload,status,updated FROM workbench_commands WHERE pid=?
            ORDER BY updated DESC,rowid DESC LIMIT 8""", (actor.pid,)):
            action = json.loads(row["payload"])["action"]
            if action in get_args(c.WorkbenchAction) and (row["status"] == "queued" or row["status"] in STATUS):
                recent.append(dict(action=action, status=row["status"], updated=row["updated"]))
        recent.sort(key=lambda item: item["updated"], reverse=True)
        return {"sessions": sessions, "recent": recent[:8]}


def delegated(db, actor, name, data):
    body = TOOLS[name].model_validate(data)
    with db.tx() as conn:
        granted(conn, actor, "read", "workbench")
        pages, pending = _current(db, conn, actor.pid)
        if name == "list_workbenches":
            scopes = json.loads(one(conn, "SELECT scopes FROM grants WHERE id=? AND pid=?",
                                    actor.grant, actor.pid)["scopes"])
            items = []
            for page in pages.values():
                actions = [a for a in page.poll.actions if SCOPES.get(a, "workbench") in scopes]
                if actions:
                    items.append({**page.poll.model_dump(), "actions": actions, "updated": page.updated})
            return {"workbenches": items}
        if name == "get_workbench_command":
            return _receipt(conn, actor, body.command_id)

        sid = body.session_id
        check(sid in pages, "工作台未连接或已离线", 404)
        page = pages[sid].poll
        payload = body.model_dump(exclude={"session_id"}, exclude_none=True)
        _validate(conn, actor, payload)
        check(body.action in page.actions, "当前页面不支持该操作", 409)
        check(sid not in pending, "页面仍有待确认的操作", 409)
        cid, now = uid(), time()
        conn.execute("INSERT INTO workbench_commands VALUES(?,?,?,?,?,?,'queued',?,?)",
                     (cid, actor.pid, actor.grant, sid, page.page, json.dumps(payload), now, now))
        event(conn, actor, f"请求工作台 · {page.page} · {body.action} · {cid[:8]}", body.task_id)
        return _receipt(conn, actor, cid)


def poll(db, actor, body, browser, login_expires):
    if body.region is not None:
        check(any(r["number"] == body.region for r in evidence.project(actor.pid)["regions"]), "选区不存在", 404)
    with db.tx() as conn:
        pages, pending = _current(db, conn, actor.pid)
        sid = body.session_id
        check(sid not in pages or pages[sid].browser == browser, "页面不属于当前配对", 403)
        now = time()
        check(now < login_expires, "页面配对已失效", 401)
        until = workbench_expiry(conn, actor.pid, now)
        if until:
            bound = conn.execute("SELECT authorized_until, browser FROM workbench_sessions WHERE pid=? AND session_id=?",
                                 (actor.pid, sid)).fetchone()
            if bound is None:
                conn.execute("INSERT INTO workbench_sessions VALUES(?,?,?,?)", (actor.pid, sid, until, browser))
            else:
                check(bound["browser"] == browser, "页面不属于当前配对", 403)
                check(bound["authorized_until"] > now, "工作台接管已结束，请重新启用", 403)
            pages[sid] = Page(body, browser, now, min(login_expires, now + PAGE_TTL))
            return _dispatch(conn, actor.pid, body, pending.get(sid))
        # Commit invalidations even when no grant remains and the poll itself is denied.
        pages.clear()
    raise HTTPException(403, "请先为本项目签发工作台操作授权")


def _dispatch(conn, pid, body, row):
    if not row or row["status"] != "queued":
        return {"command": None}
    payload = json.loads(row["payload"])
    try:
        check(body.page == row["page"] and payload["action"] in body.actions)
        _validate(conn, Actor(pid, grant=row["owner"]), payload)
    except HTTPException:
        _transition(conn, row, "cancelled")
        return {"command": None}
    _transition(conn, row, "dispatched")
    return {"command": {"command_id": row["id"], **payload}}


def ack(db, actor, body, browser):
    with db.tx() as conn:
        pages, pending = _current(db, conn, actor.pid)
        page, row = pages.get(body.session_id), pending.get(body.session_id)
        check(page and page.browser == browser, "页面未连接或不属于当前配对", 403)
        check(row and row["id"] == body.command_id and row["status"] == "dispatched", "操作已失效或尚未派发")
        _validate(conn, Actor(actor.pid, grant=row["owner"]), json.loads(row["payload"]))
        _transition(conn, row, "succeeded" if body.ok else "failed")
    return {"ok": True}


def close(db, actor, body, browser):
    with db.tx() as conn:
        pages, pending = _current(db, conn, actor.pid)
        sid = body.session_id
        bound = conn.execute("SELECT browser FROM workbench_sessions WHERE pid=? AND session_id=?",
                             (actor.pid, sid)).fetchone()
        if bound:
            check(bound["browser"] == browser, "页面不属于当前配对", 403)
            # Explicit closure retires this ID even under overlapping or renewed grants.
            conn.execute("UPDATE workbench_sessions SET authorized_until=0 WHERE pid=? AND session_id=?",
                         (actor.pid, sid))
            pages.pop(sid, None)
            if sid in pending:
                _transition(conn, pending[sid], "cancelled")
    return {"ok": True}

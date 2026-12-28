"""Paired page polling, project-specific MCP controls and one-time acknowledgements."""

from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import pytest

from backend.collab import evidence, workbench
from backend.tests.test_collab_center import UI, center, deliver_sample, ok, order


SID = "3" * 32
ACTIONS = ["focus_region", "show_report", "show_task", "show_version", "show_advice"]
POLL = {"session_id": SID, "page": "desk", "region": None, "actions": ACTIONS}


def poll(c, **changes):
    return ok(c.post("workbench/poll", {**POLL, **changes}))["command"]


def send(c, grant, action="show_report", **kwargs):
    return c.tool(grant, "control_workbench", session_id=SID, action=action, **kwargs)


def ack(c, command_id, result=True, sid=SID):
    return c.post("workbench/ack", {"session_id": sid, "command_id": command_id, "ok": result})


def receipt(c, grant, command_id):
    return ok(c.tool(grant, "get_workbench_command", command_id=command_id))


def pages(c, grant):
    return ok(c.tool(grant, "list_workbenches"))["workbenches"]


def test_console_status_requires_pairing_and_only_exposes_scoped_action_names(center):
    c = center
    url = c.url("workbench/status")
    grant = c.grant("read", "workbench")
    assert c.client.get(url, headers={"Authorization": "Bearer " + grant["token"]}).status_code == 403
    assert c.tool(grant, "workbench_status").status_code == 403
    assert ok(c.client.get(url)) == {"sessions": [], "recent": []}
    assert poll(c) is None
    page, = ok(c.client.get(url))["sessions"]
    assert set(page) == {"page", "region", "actions", "updated"} and page["updated"] > 0
    assert page["actions"] == ["focus_region", "show_report", "show_advice"]
    assert ok(c.client.get(c.url("workbench/status", c.other))) == {"sessions": [], "recent": []}

    def latest(status):
        action, = ok(c.client.get(url))["recent"]
        assert set(action) == {"action", "status", "updated"} and action["updated"] > 0
        assert action["action"] == "show_report" and action["status"] == status

    command = ok(send(c, grant))
    latest("queued")
    assert poll(c)["command_id"] == command["command_id"]
    latest("dispatched")
    ok(ack(c, command["command_id"], False))
    latest("failed")
    for _ in range(9):
        ok(c.tool(grant, "list_tasks"))
    recent = ok(c.client.get(url))["recent"]
    assert len(recent) == 8 and all(r["action"] == "list_tasks" and r["status"] == "succeeded" for r in recent)
    ok(c.post("workbench/close", {"session_id": SID}))
    assert not ok(c.client.get(url))["sessions"]
    c.client.cookies.clear()
    assert c.client.get(url).status_code == 401


def test_console_status_prunes_offline_pages_and_expired_grants(center, monkeypatch):
    c = center
    url = c.url("workbench/status")
    grant = c.grant("read", "workbench")
    assert poll(c) is None
    ok(send(c, grant))
    now = workbench.time()
    monkeypatch.setattr(workbench, "time", lambda: now + workbench.PAGE_TTL + 1)
    result = ok(c.client.get(url))
    assert not result["sessions"] and result["recent"][0]["status"] == "expired"
    assert poll(c, session_id="c" * 32) is None
    assert len(ok(c.client.get(url))["sessions"]) == 1
    monkeypatch.setattr(workbench, "time", lambda: grant["expires"] + 1)
    assert not ok(c.client.get(url))["sessions"]


def test_page_pairing_and_explicit_grant(center):
    c = center
    g = c.grant("read")
    assert c.post("grants", {"label": "scope", "scopes": ["workbench"], "minutes": 2}).status_code == 422
    url = c.url("workbench/poll")
    assert c.client.post(url, json=POLL).status_code == 403
    assert c.client.post(url, headers={**UI, "Authorization": "Bearer " + g["token"]}, json=POLL).status_code == 403
    assert c.post("workbench/poll", POLL).status_code == 403
    for tool in workbench.TOOLS:
        assert c.tool(g, tool).status_code == 403
    g = c.grant("read", "workbench")
    assert not pages(c, g) and poll(c) is None
    page, = pages(c, g)
    assert set(page) == {"session_id", "page", "actions", "region", "updated"}
    assert page["session_id"] == SID and page["page"] == "desk" and page["region"] is None
    assert page["actions"] == ["focus_region", "show_report", "show_advice"]
    c.client.cookies.clear()
    assert c.client.post(url, headers=UI, json=POLL).status_code == 401


def test_pairing_does_not_allow_another_browser_to_take_over_a_live_session(center):
    c = center
    g = c.grant("read", "workbench")
    poll(c)
    cid = ok(send(c, g))["command_id"]
    code = (c.db.root / "pair.txt").read_text("ascii")
    ok(c.client.post("/api/agent/pair", json={"code": code}, headers=UI))
    assert c.post("workbench/poll", POLL).status_code == 403
    assert c.post("workbench/close", {"session_id": SID}).status_code == 403
    assert ack(c, cid).status_code == 403
    assert receipt(c, g, cid)["status"] == "queued"


def test_show_advice_and_queue_draft_have_separate_permissions(center):
    c = center
    display = c.grant("read", "workbench", "tasks", "workflows")
    advice = c.grant("read", "tasks", "advice")
    draft = order(agent="archivist", kind="advice", component="column", region=1, run=False)
    assert c.tool(display, "create_task", **draft).status_code == 403
    bad = order(agent="archivist", kind="advice", component="import")
    assert c.tool(advice, "create_task", **bad).status_code == 422
    tid = ok(c.tool(advice, "create_task", **draft))["id"]
    ok(c.tool(advice, "control_task", task_id=tid, action="run"))
    c.claim().execute()
    task = ok(c.tool(advice, "get_task", task_id=tid))
    assert task["status"] == "completed" and task["result"]["source"]["id"] == "hall.columns"
    assert task["result"]["uncertainty"] and task["cost"] == 0
    poll(c)
    assert send(c, advice, "show_advice").status_code == 403
    cid = ok(send(c, display, "show_advice"))["command_id"]
    assert poll(c) == {"command_id": cid, "action": "show_advice"}
    ok(ack(c, cid))
    assert not c.state()["suggestions"]


def test_parameter_allowlist_and_unavailable_actions(center):
    c = center
    g = c.grant("read", "workbench")
    assert send(c, g).status_code == 404
    for bad in ({"session_id": "../path"}, {"page": "https://example.invalid"}, {"actions": ["adopt"]}):
        assert c.post("workbench/poll", {**POLL, **bad}).status_code == 422
    for page in ("repair", "model", "archive", "case", "gallery", "tingyu", "desk"):
        assert poll(c, page=page, actions=["focus_region"]) is None
    assert send(c, g).status_code == 409
    for bad in (
        {"action": "focus_region"}, {"action": "focus_region", "region": True},
        {"action": "show_task"}, {"action": "show_version"}, {"action": "approve"},
        {"action": "delete"}, {"action": "show_report", "task_id": SID},
        {"action": "show_report", "script": "x"}, {"action": "show_advice", "url": "/"},
        {"action": "show_report", "path": "../x"}, {"action": "show_task", "task_id": SID, "region": 1},
    ):
        assert send(c, g, **bad).status_code == 422
    assert send(c, g, "focus_region", region=999).status_code == 404
    assert poll(c) is None


def test_permissions_project_isolation_and_targets(center):
    c = center
    g = c.grant("read", "workbench")
    full = c.grant("read", "workbench", "photos", "tasks", "models", "advice", "workflows")
    other = c.grant("read", "workbench", "tasks", "models", pid=c.other)
    job = deliver_sample(c)
    poll(c)
    assert not pages(c, other)
    assert send(c, other).status_code == 404
    assert ok(c.post("workbench/poll", POLL, pid=c.other))["command"] is None
    for action, target in (("show_task", {"task_id": job.tid}), ("show_version", {"version_id": job.vid})):
        assert send(c, g, action, **target).status_code == 403
        assert send(c, other, action, **target).status_code == 404
        cmd = ok(send(c, full, action, **target))["command_id"]
        assert poll(c) == {"command_id": cmd, "action": action, **target}
        assert c.tool(g, "get_workbench_command", command_id=cmd).status_code == 404
        assert c.tool(other, "get_workbench_command", command_id=cmd).status_code == 404
        assert ok(ack(c, cmd)) == {"ok": True}
        assert receipt(c, full, cmd)["ok"] is True


def test_receipt_replay_and_quiet_polling(center):
    c = center
    g = c.grant("read", "workbench")
    before = len(c.state()["events"])
    assert poll(c) is None and poll(c) is None
    assert len(c.state()["events"]) == before
    queued = ok(send(c, g, "focus_region", region=1))
    cid = queued["command_id"]
    assert queued["status"] == "queued" and queued["ok"] is None
    assert ack(c, cid).status_code == 409
    assert send(c, g).status_code == 409
    with ThreadPoolExecutor(max_workers=4) as pool:
        replies = list(pool.map(lambda _: poll(c), range(4)))
    assert [x for x in replies if x] == [{"command_id": cid, "action": "focus_region", "region": 1}]
    assert receipt(c, g, cid)["status"] == "dispatched" and receipt(c, g, cid)["ok"] is None
    assert ack(c, cid, sid=uuid4().hex).status_code == 403
    assert ok(ack(c, cid, False)) == {"ok": True}
    assert ack(c, cid, True).status_code == 409
    count = len(c.state()["events"])
    assert receipt(c, g, cid)["status"] == "failed" and receipt(c, g, cid)["ok"] is False
    assert poll(c) is None and pages(c, g)
    assert len(c.state()["events"]) == count
    assert sum(cid[:8] in e["message"] for e in c.state()["events"]) == 3


def test_close_offline_and_command_timeout(center, monkeypatch):
    c = center
    g = c.grant("read", "workbench")
    now = workbench.time()
    monkeypatch.setattr(workbench, "time", lambda: now)
    poll(c)
    cid = ok(send(c, g))["command_id"]
    now += workbench.PAGE_TTL + 1
    assert not pages(c, g) and poll(c) is None
    assert receipt(c, g, cid)["status"] == "expired"
    cid = ok(send(c, g))["command_id"]
    assert poll(c)["command_id"] == cid
    for _ in range(4):
        now += 10
        assert poll(c) is None
    assert receipt(c, g, cid)["status"] == "expired" and ack(c, cid).status_code == 409
    cid = ok(send(c, g))["command_id"]
    ok(c.post("workbench/close", {"session_id": SID}))
    assert not pages(c, g) and receipt(c, g, cid)["status"] == "cancelled"


def test_explicit_close_retires_only_that_session_across_grant_changes(center):
    """主动关闭只停当前页。全部停止会撤销整个项目的授权和所有页面。"""
    c = center
    grant = c.grant("read", "workbench")
    other, fresh = uuid4().hex, uuid4().hex
    poll(c)
    poll(c, session_id=other)
    cid = ok(send(c, grant))["command_id"]
    assert poll(c)["command_id"] == cid
    for _ in range(2):
        ok(c.post("workbench/close", {"session_id": SID}))
    assert receipt(c, grant, cid)["status"] == "cancelled"
    assert ack(c, cid).status_code == 403
    assert c.post("workbench/poll", POLL).status_code == 403
    assert [p["session_id"] for p in pages(c, grant)] == [other]
    assert poll(c, session_id=fresh) is None
    second = c.grant("read", "workbench")
    ok(c.post(f"grants/{grant['id']}/revoke"))
    assert c.post("workbench/poll", POLL).status_code == 403
    assert {p["session_id"] for p in pages(c, second)} == {other, fresh}
    ok(c.post("stop"))
    assert c.tool(second, "list_workbenches").status_code == 401
    c.grant("read", "workbench")
    for old in (SID, other, fresh):
        assert c.post("workbench/poll", {**POLL, "session_id": old}).status_code == 403
    assert poll(c, session_id=uuid4().hex) is None


@pytest.mark.parametrize("operation", ["revoke", "stop", "expire"])
def test_authorization_checked_again_at_dispatch_and_ack(center, operation):
    c = center
    g = c.grant("read", "workbench")
    poll(c)
    first = ok(send(c, g, "show_advice"))["command_id"]
    assert poll(c)["command_id"] == first
    other = uuid4().hex
    poll(c, session_id=other)
    ok(c.tool(g, "control_workbench", session_id=other, action="show_report"))
    if operation == "expire":
        with c.db.tx() as conn:
            conn.execute("UPDATE grants SET expires=0 WHERE id=?", (g["id"],))
    else:
        ok(c.post("stop" if operation == "stop" else f"grants/{g['id']}/revoke"))
    assert c.tool(g, "list_workbenches").status_code == 401
    assert c.post("workbench/poll", {**POLL, "session_id": other}).status_code == 403
    assert ack(c, first).status_code in (403, 409)
    with c.db.tx(False) as conn:
        assert [r["status"] for r in conn.execute("SELECT status FROM workbench_commands")] == ["cancelled"] * 2
    fresh = c.grant("read", "workbench")
    assert not pages(c, fresh)
    for old in (SID, other):
        assert c.post("workbench/poll", {**POLL, "session_id": old}).status_code == 403
    new = uuid4().hex
    assert poll(c, session_id=new) is None and pages(c, fresh)[0]["session_id"] == new


def test_overlapping_workbench_grants_do_not_steal_or_cancel_each_other(center):
    c = center
    first = c.grant("read", "workbench")
    poll(c)
    other = c.grant("read", "workbench")
    cid = ok(send(c, other, "show_advice"))["command_id"]
    ok(c.post(f"grants/{first['id']}/revoke"))
    assert poll(c)["command_id"] == cid
    assert ok(ack(c, cid))["ok"]
    assert receipt(c, other, cid)["status"] == "succeeded"
    ok(c.post(f"grants/{other['id']}/revoke"))
    c.grant("read", "workbench")
    assert c.post("workbench/poll", POLL).status_code == 403


def test_old_session_cannot_rejoin_after_silent_gap(center):
    c = center
    first = c.grant("read", "workbench")
    poll(c)
    # No browser poll occurs between expiry and the next grant.
    with c.db.tx() as conn:
        conn.execute("UPDATE grants SET expires=0 WHERE id=?", (first["id"],))
    fresh = c.grant("read", "workbench")
    assert not pages(c, fresh)
    assert c.post("workbench/poll", POLL).status_code == 403


def test_changed_page_or_missing_region_cancels_before_delivery(center):
    c = center
    g = c.grant("read", "workbench")
    poll(c)
    cid = ok(send(c, g))["command_id"]
    assert poll(c, page="repair") is None
    assert receipt(c, g, cid)["status"] == "cancelled"
    cid = ok(send(c, g, "focus_region", region=1))["command_id"]
    with evidence.photos.connection() as db:
        db.execute("DELETE FROM detail_regions WHERE photo=? AND seq=1", (c.pid,))
    assert poll(c, page="repair") is None
    assert receipt(c, g, cid)["status"] == "cancelled"

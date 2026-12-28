"""Draft editing never changes the owner, authority or evidence of an external task."""
from concurrent.futures import ThreadPoolExecutor
import json

from backend.collab import evidence, ledger
from backend.collab.ledger import Actor, FILES
from backend.tests.test_collab_center import MODEL, UI, center, deliver_sample, ok, order


def create(c, grant, **draft):
    return ok(c.tool(grant, "create_task", **order(run=False, **draft)))


def edit(c, grant, task, **changes):
    return c.tool(grant, "edit_task_draft", task_id=task["id"], expected_updated=task["updated"], changes=changes)


def test_only_original_active_grant_and_untouched_draft(center):
    c = center
    grant, peer, foreign = c.grant(*MODEL), c.grant(*MODEL), c.grant(*MODEL, pid=c.other)
    draft = create(c, grant)
    assert edit(c, peer, draft, notes="其他授权").status_code == 403
    assert edit(c, foreign, draft, notes="其他项目").status_code == 404
    manual = ok(c.post("tasks", order(run=False)))
    assert edit(c, grant, manual, notes="人工所有").status_code == 403
    queued = ok(c.tool(grant, "create_task", **order()))
    assert edit(c, grant, queued, notes="已排队").status_code == 409
    assert c.control(queued["id"], "cancel") == "cancelled"
    assert edit(c, grant, queued, notes="已取消").status_code == 409
    with c.db.tx() as db:
        db.execute("UPDATE grants SET scopes=? WHERE id=?", (json.dumps(["read", "tasks"]), grant["id"]))
    assert edit(c, grant, draft, notes="无模型权限").status_code == 403
    c.db.stop(Actor(c.pid), grant["id"])
    assert edit(c, grant, draft, notes="已撤销").status_code == 401
    assert edit(c, peer, draft, notes="原授权撤销后").status_code == 403
    assert ok(c.tool(peer, "get_task", task_id=draft["id"])) == draft


def test_disallow_extra_fields_sensitive_tasks_and_type_changes(center, monkeypatch):
    c = center
    grant = c.grant(*MODEL, "advice", "workflows")
    model = create(c, grant, inspect=False)
    for patch in [
        {}, {"title": " "}, {"notes": None}, {"notes": "x" * 1201}, {"component": "import"},
        {"title": "x", "run": True}, {"width_m": 0.1}, {"bays": True}, {"optimize": "false"},
        {"pid": c.other}, {"owner": grant["id"]}, {"assignee": grant["id"]}, {"agent": "codex"},
        {"kind": "survey"}, {"region": 2}, {"source": "d" * 32}, {"inspect": True}, {"status": "queued"},
        {"result": {}}, {"cost": 0}, {"approval": "通过"}, {"attempt": 0}, {"evidence": "test"},
    ]:
        assert edit(c, grant, model, **patch).status_code == 422
    assert c.tool(grant, "edit_task_draft", task_id=model["id"], changes={"notes": "缺少版本"}).status_code == 422
    assert ok(c.tool(grant, "get_task", task_id=model["id"])) == model
    for args in ({"agent": "codex"}, {"agent": "mcp", "assignee": grant["id"]}):
        sensitive = create(c, grant, **args)
        assert edit(c, grant, sensitive, title="不应修改").status_code == 403
    region = evidence.project(c.pid)["regions"][0]["number"]
    survey = create(c, grant, agent="archivist", kind="survey", region=region)
    assert edit(c, grant, survey, notes="外发资料").status_code == 403
    advice = create(c, grant, agent="archivist", kind="advice")
    assert edit(c, grant, advice, bays=3).status_code == 422
    assert ok(edit(c, grant, advice, component="column"))["draft"]["component"] == "column"
    report = create(c, grant, agent="archivist", kind="report")
    assert edit(c, grant, report, component="column").status_code == 422
    assert ok(edit(c, grant, report, notes="补充记录"))["draft"]["notes"] == "补充记录"
    assert c.db.claim() is None
    monkeypatch.setattr(c.db, "approval", lambda draft: "private" if draft.component == "column" else None)
    assert edit(c, grant, model, component="column").status_code == 403
    assert ok(c.tool(grant, "get_task", task_id=model["id"])) == model


def test_import_draft_preserves_the_bound_source_and_rechecks_digest(center):
    c = center
    version = deliver_sample(c)
    grant = c.grant(*MODEL)
    task = create(c, grant, component="import", source=version.vid)
    assert edit(c, grant, task, component="hall").status_code == 422
    assert edit(c, grant, task, width_m=7).status_code == 422
    saved = ok(edit(c, grant, task, optimize=False))
    assert saved["draft"] == {**task["draft"], "optimize": False}
    (version.out / FILES["glb"]).write_bytes(b"changed test fixture")
    assert edit(c, grant, saved, title="变更后").status_code == 409
    assert ok(c.tool(grant, "get_task", task_id=task["id"])) == saved


def test_human_and_agent_version_check_and_handoff(center, monkeypatch):
    c = center
    grant = c.grant(*MODEL)
    original = create(c, grant)
    path = f"tasks/{original['id']}/edit"
    human = {"draft": {**original["draft"], "title": "人工核对"}}
    assert c.post(path, human).status_code == 422
    human["expected_updated"] = original["updated"]
    assert c.client.post(c.url(path), json=human, headers={
        **UI, "Authorization": "Bearer " + grant["token"]}).status_code == 403
    # Two requests in the same clock tick must never reuse the old version.
    monkeypatch.setattr(ledger, "time", lambda: original["updated"])
    changes = dict(title="斗拱", component="dougong", width_m=2.1, bays=1, optimize=False, notes="核验")
    saved = ok(edit(c, grant, original, **changes))
    assert saved["draft"] == {**original["draft"], **changes}
    assert saved["status"] == "draft" and saved["updated"] > original["updated"]
    assert edit(c, grant, original, notes="重复保存").status_code == 409
    assert c.post(path, human).status_code == 409
    human["expected_updated"] = saved["updated"]
    owned = ok(c.post(path, human))
    assert owned["updated"] > saved["updated"]
    assert edit(c, grant, owned, title="再次编辑").status_code == 403
    assert ok(c.tool(grant, "get_task", task_id=owned["id"])) == owned


def test_two_concurrent_saves_have_one_winner(center):
    c = center
    grant = c.grant(*MODEL)
    task = create(c, grant)
    with ThreadPoolExecutor(max_workers=2) as workers:
        responses = list(workers.map(lambda name: edit(c, grant, task, title=name), ["斗拱", "厅堂"]))
    assert sorted(r.status_code for r in responses) == [200, 409]
    saved = next(r.json() for r in responses if r.status_code == 200)
    assert ok(c.tool(grant, "get_task", task_id=task["id"])) == saved


def test_changed_evidence_and_expiry_during_hash_cannot_commit(center, monkeypatch):
    c = center
    grant = c.grant(*MODEL)
    task = create(c, grant)
    snapshot = evidence.snapshot
    monkeypatch.setattr(evidence, "snapshot", lambda pid, region: {**snapshot(pid, region), "region": 2})
    assert edit(c, grant, task, notes="证据已变化").status_code == 409

    def expire_during_hash(pid, region):
        monkeypatch.setattr(ledger, "time", lambda: grant["expires"] + 1)
        return snapshot(pid, region)

    monkeypatch.setattr(evidence, "snapshot", expire_during_hash)
    assert edit(c, grant, task, notes="校验时过期").status_code == 401
    assert c.state()["tasks"][0] == task

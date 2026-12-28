"""协作中心的独立回归。仅用临时库、样例照片和进程内 HTTP，不启动建模或云服务。"""
from concurrent.futures import ThreadPoolExecutor
import json
from uuid import uuid4

from fastapi import HTTPException
from fastapi.testclient import TestClient
import pytest

from backend import settings, store
from backend.collab import dispatch, evidence
from backend.collab.api import BASE
from backend.collab.contracts import Create
from backend.collab.ledger import Actor, FILES
from backend.collab.server import create_app


PORT = 18635
ORIGIN = f"http://127.0.0.1:{PORT}"
UI = {"X-Agent-UI": "1"}
MODEL = ("read", "tasks", "models")


def ok(response):
    assert response.status_code == 200, response.text
    return response.json()


def order(key=None, run=True, **draft):
    return {"key": key or uuid4().hex, "run": run, "draft": {"title": "样例木构", **draft}}


class Center:
    def __init__(self, client, pool):
        self.client, self.pool, self.db = client, pool, pool.db
        projects = ok(client.get(BASE + "/projects"))
        self.pid, self.other = (p["id"] for p in projects[:2])

    def url(self, path, pid=None):
        return f"{BASE}/p/{pid or self.pid}/{path}"

    def post(self, path, body=None, pid=None):
        return self.client.post(self.url(path, pid), json=body or {}, headers=UI)

    def state(self, pid=None):
        return ok(self.client.get(self.url("state", pid)))

    def grant(self, *scopes, pid=None):
        return ok(self.post("grants", {"label": "测试授权", "scopes": list(scopes), "minutes": 5}, pid))

    def tool(self, grant, name, **body):
        return self.client.post(f"{BASE}/tool/{name}", json=body,
                                headers={"Authorization": "Bearer " + grant["token"]})

    def create(self, **draft):
        return ok(self.post("tasks", order(**draft)))["id"]

    def control(self, tid, action):
        return ok(self.post(f"tasks/{tid}/{action}"))["status"]

    def claim(self):
        row = self.db.claim()
        assert row
        return dispatch.Job(self.pool, row)


@pytest.fixture
def center(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "ENV_FILE", tmp_path / ".env")
    monkeypatch.setattr(store, "DB", tmp_path / "archive.sqlite3")
    monkeypatch.setattr(evidence, "LABELS", {})
    app = create_app(tmp_path, PORT, legacy=False, worker=False)
    with TestClient(app, base_url=ORIGIN, client=("127.0.0.1", 50123)) as client:
        code = (tmp_path / "pair.txt").read_text("ascii")
        assert client.get(BASE + "/projects").status_code == 401
        ok(client.post(BASE + "/pair", json={"code": code}, headers=UI))
        assert client.post(BASE + "/pair", json={"code": code}, headers=UI).status_code == 401
        yield Center(client, app.state.pool)


def test_session_and_tool_authentication_are_separate(center):
    c = center
    g = c.grant("read")
    assert c.client.post(c.url("stop"), json={}).status_code == 403
    for headers in ({"Origin": "https://example.invalid"}, {"Host": "localhost"}):
        assert c.client.get(c.url("state"), headers=headers).status_code == 403
    tool_url = BASE + "/tool/project_context"
    assert c.client.post(tool_url, json={}).status_code == 401
    bearer = {"Authorization": "Bearer " + g["token"]}
    assert c.client.post(tool_url, json={}, headers={**bearer, "Origin": ORIGIN}).status_code == 403
    c.client.cookies.clear()
    assert c.client.get(c.url("state"), headers=bearer).status_code == 401
    assert ok(c.tool(g, "project_context"))["project"]["id"] == c.pid


def test_only_owner_can_reconcile_unknown_external_cost_once(center):
    c = center
    g = c.grant(*MODEL)
    row = ok(c.post("tasks", order(agent="mcp", assignee=g["id"])))
    tid = row["id"]
    ok(c.tool(g, "submit_plan", task_id=tid, palette=[[60, 70, 80]] * 3, rationale="推测色"))
    url = f"tasks/{tid}/charge"
    bill = {"amount": 1.235, "currency": "CNY"}
    assert c.post(url, bill).status_code == 409
    assert c.control(tid, "cancel") == "cancelled"
    assert c.tool(g, "charge", **bill).status_code == 403
    assert c.post(url, {**bill, "amount": 1.12345}).status_code == 422
    assert ok(c.post(url, bill))["cost"] == 1.235
    assert c.post(url, bill).status_code == 409
    assert c.state()["tasks"][0]["currency"] == "CNY"


def test_context_and_advice_are_project_scoped(center):
    c = center
    first, second = c.grant("read", "advice"), c.grant("read", pid=c.other)
    ok(c.post("context", {"section": "workbench", "region": 1}))
    assert ok(c.tool(first, "project_context"))["last_selection"]["region"] == 1
    assert ok(c.tool(second, "project_context"))["last_selection"] is None
    assert c.post("context", {"section": "workbench", "region": 1088}).status_code == 404
    assert c.tool(second, "draft_advice", component="dougong").status_code == 403
    advice = ok(c.tool(first, "draft_advice", region=1, component="dougong"))
    assert advice["source"]["id"] == "hall.dougong" and not c.state()["suggestions"]
    ok(c.tool(first, "submit_advice", text=advice["text"], uncertainty=advice["uncertainty"]))
    assert len(c.state()["suggestions"]) == 1 and not c.state(c.other)["suggestions"]


def test_scopes_strict_arguments_and_audit(center):
    c = center
    g = c.grant("read")
    for tool in ("read_photo", "create_task", "list_versions", "submit_advice", "adopt", "job_context"):
        assert c.tool(g, tool).status_code == 403
    assert c.tool(g, "project_context", pid=c.other).status_code == 422
    tasks = c.grant("read", "tasks")
    assert c.tool(tasks, "create_task", **order()).status_code == 403
    assert c.tool(tasks, "create_task", **order(kind="report", agent="archivist")).status_code == 403
    full = c.grant(*MODEL, "photos", "advice", "workflows")
    assert c.tool(full, "create_task", **order(path="invalid")).status_code == 422
    assert c.tool(full, "read_photo", region=True).status_code == 422
    assert ok(c.tool(full, "read_photo", region=1))["mime"] == "image/jpeg"
    ok(c.tool(full, "submit_advice", text="查看柱础", uncertainty="缺少近照"))
    state = c.state()
    assert state["suggestions"][0]["text"] == "查看柱础" and not state["tasks"]
    assert any("read_photo" in item["message"] for item in state["events"])
    assert all(x["token"] not in json.dumps(state) for x in (g, tasks, full))


def test_project_isolation_and_project_stop(center):
    c = center
    g, other = c.grant(*MODEL), c.grant(*MODEL, pid=c.other)
    body = order()
    tid = ok(c.tool(g, "create_task", **body))["id"]
    foreign = ok(c.tool(other, "create_task", **body))["id"]
    assert tid != foreign
    assert c.tool(other, "get_task", task_id=tid).status_code == 404
    assert c.tool(g, "control_task", task_id=foreign, action="cancel").status_code == 404
    assert c.post(f"grants/{other['id']}/revoke").status_code == 404
    ok(c.post("stop"))
    assert c.tool(g, "list_tasks").status_code == 401
    assert c.state()["tasks"][0]["status"] == "cancelled"
    assert ok(c.tool(other, "list_tasks"))["tasks"][0]["status"] == "queued"


@pytest.mark.parametrize("expire", [True, False])
def test_revoked_or_expired_grant_blocks_late_commit(center, expire):
    c = center
    g = c.grant(*MODEL)
    ok(c.tool(g, "create_task", **order()))
    job = c.claim()
    if expire:
        with c.db.tx() as db:
            db.execute("UPDATE grants SET expires=0 WHERE id=?", (g["id"],))
    else:
        ok(c.post(f"grants/{g['id']}/revoke"))
    assert c.tool(g, "list_tasks").status_code == 401
    with pytest.raises(HTTPException):
        job.finish({"late": True})
    assert c.db.claim() is None
    row = c.state()["tasks"][0]
    assert row["status"] == "cancelled" and row["result"] is None


def test_task_owner_cannot_be_replaced_by_another_grant(center):
    c = center
    creator, peer = c.grant(*MODEL), c.grant(*MODEL)
    tid = ok(c.tool(creator, "create_task", **order()))["id"]
    ok(c.tool(creator, "control_task", task_id=tid, action="pause"))
    assert c.tool(peer, "control_task", task_id=tid, action="resume").status_code == 403
    ok(c.post(f"grants/{creator['id']}/revoke"))
    assert c.state()["tasks"][0]["status"] == "cancelled"


def test_assignment_is_scoped_and_plan_is_single_use(center):
    c = center
    assigned, peer = c.grant(*MODEL), c.grant(*MODEL)
    body = order(agent="mcp", assignee=assigned["id"])
    assert c.tool(peer, "create_task", **body).status_code == 403
    row = ok(c.post("tasks", body))
    assert row["status"] == "waiting" and c.db.claim() is None
    assert ok(c.tool(peer, "list_assignments"))["assignments"] == []
    assert ok(c.tool(assigned, "list_assignments"))["assignments"][0]["task_id"] == row["id"]
    plan = {"task_id": row["id"], "palette": [[50, 60, 70]] * 3, "rationale": "灰瓦"}
    assert c.tool(peer, "submit_plan", **plan).status_code == 403
    assert c.tool(peer, "control_task", task_id=row["id"], action="cancel").status_code == 403
    assert ok(c.tool(assigned, "submit_plan", **plan))["status"] == "queued"
    assert c.tool(assigned, "submit_plan", **plan).status_code == 409
    job = c.claim()
    assert job.tid == row["id"]
    with c.db.tx(False) as db:
        stored = db.execute("SELECT content FROM plans WHERE task_id=?", (job.tid,)).fetchone()
        assert json.loads(stored[0]) == {k: v for k, v in plan.items() if k != "task_id"}


HALL_FORM = dict(component="hall", eave_ratio=.6, eave_basis="假定两侧出檐接近半个开间",
                 rise_ratio=.7, rise_basis="仅按庑殿顶示意选取", uncertainty="透视变形，缺少立面和尺寸")


def test_form_does_not_give_edit_or_photo_permissions(center):
    c = center
    assigned, peer, limited = c.grant(*MODEL), c.grant(*MODEL), c.grant("read", "tasks")
    tid = c.create(agent="mcp", assignee=assigned["id"], region=1, width_m=14, bays=5)
    plan = dict(task_id=tid, palette=[[12, 45, 67]] * 3, rationale="配色示意")
    for invalid in (
        {"width_m": 10}, {"bays": 3}, {"region": 2}, {"optimize": False}, {"path": "test"},
        {"rise_ratio": True}, {"rise_ratio": ".70"}, {"rise_ratio": .559}, {"rise_ratio": .741},
        {"eave_ratio": .459}, {"eave_ratio": .641}, {"rise_basis": "  "}, {"uncertainty": None},
        {"eave_basis": "字" * 301}, {"component": "import"},
    ):
        assert c.tool(assigned, "submit_plan", **plan, form={**HALL_FORM, **invalid}).status_code == 422
    wrong = dict(component="column", height_ratio=4.8, height_basis="取中间比例", uncertainty="未实测")
    assert c.tool(assigned, "submit_plan", **plan, form=wrong).status_code == 422
    for other in (peer, limited):
        assert c.tool(other, "submit_plan", **plan, form=HALL_FORM).status_code == 403
    assert c.tool(assigned, "read_photo", region=1).status_code == 403
    assert c.state()["tasks"][0]["status"] == "waiting"
    assert ok(c.tool(assigned, "submit_plan", **plan, form=HALL_FORM))["status"] == "queued"
    assert c.tool(assigned, "submit_plan", **plan, form=HALL_FORM).status_code == 409
    job = c.claim()
    assert (job.draft.region, job.draft.width_m, job.draft.bays) == (1, 14, 5)
    assert c.tool(assigned, "job_build", form=HALL_FORM).status_code == 403
    with pytest.raises(ValueError):
        job.invoke("build", "job_build", {"form": HALL_FORM})


@pytest.mark.parametrize("form", [
    HALL_FORM,
    dict(component="column", height_ratio=5.2, height_basis="细长造型演示", uncertainty="待测"),
    dict(component="dougong", depth_ratio=.85, depth_basis="浅进深对照", uncertainty="侧面不可见"),
])
def test_form_reaches_private_blender_job_without_free_text(center, monkeypatch, form):
    c = center
    assigned = c.grant(*MODEL)
    tid = c.create(agent="mcp", assignee=assigned["id"], component=form["component"], region=1)
    colors = [[12, 45, 67]] * 3
    ok(c.tool(assigned, "submit_plan", task_id=tid, palette=colors, rationale="配色示意", form=form))
    job = c.claim()
    c.pool.blender = "test-only"
    monkeypatch.setattr(dispatch.geometry, "_executable", lambda: "test-only")
    specs = []

    def capture(binary, work, script, checkpoint):
        specs.append(json.loads((work / "job.json").read_text("utf8"))["params"])
        raise RuntimeError("在启动 Blender 前停止")

    monkeypatch.setattr(dispatch.geometry, "_run", capture)
    monkeypatch.setattr(c.pool.adapters["blender"], "execute",
                        lambda j: j.invoke("build", "job_build", {"palette": colors}))
    with pytest.raises(HTTPException):
        job.run()
    assert job.plan["form"] == form
    assert specs == [dict(component=form["component"], width_m=12, bays=3, optimize=True, palette=colors,
                          form={key: val for key, val in form.items() if key.endswith("_ratio")})]
    assert c.state()["versions"] == []


def test_simultaneous_duplicate_requests_and_claims(center):
    c = center
    request = Create.model_validate(order())
    actor = Actor(c.pid)
    with ThreadPoolExecutor(max_workers=6) as threads:
        ids = set(threads.map(lambda _: c.db.create(actor, request)["id"], range(6)))
        assert len(ids) == 1
        assert c.post("tasks", order(key=request.key, bays=4)).status_code == 409
        second = c.create()
        claims = list(threads.map(lambda _: c.db.claim(), range(6)))
    assert [row["id"] for row in claims if row] == list(ids)
    assert len(c.state()["tasks"]) == 2
    assert c.control(ids.pop(), "cancel") == "cancelled"
    assert c.claim().tid == second


def test_interruption_resume_and_late_delivery(center):
    c = center
    tid = c.create()
    old = c.claim()
    c.db.recover()
    assert c.state()["tasks"][0]["status"] == "paused" and c.db.claim() is None
    assert c.control(tid, "resume") == "queued"
    new = c.claim()
    assert new.row["attempt"] == old.row["attempt"] + 1
    with pytest.raises(HTTPException):
        old.finish({"late": True})
    assert c.state()["tasks"][0]["status"] == "running"
    assert c.control(tid, "cancel") == "cancelled"
    with pytest.raises(HTTPException):
        new.finish({"late": True})
    state = c.state()
    assert state["tasks"][0]["result"] is None and not state["versions"]


def test_timeout_failure_and_manual_retry(center, monkeypatch):
    c = center
    tid = c.create(agent="archivist", kind="report")
    expired = c.claim()
    expired.deadline = 0
    expired.execute()
    row = c.state()["tasks"][0]
    assert row["status"] == "failed" and "时限" in row["error"]
    assert c.control(tid, "resume") == "queued"

    def fail(job):
        raise RuntimeError("diagnostics-local-only")

    with monkeypatch.context() as patch:
        patch.setattr(c.pool.adapters["archivist"], "execute", fail)
        c.claim().execute()
    row = c.state()["tasks"][0]
    assert row["status"] == "failed" and "diagnostics-local-only" not in json.dumps(c.state())
    assert c.control(tid, "resume") == "queued"
    c.claim().execute()
    row = c.state()["tasks"][0]
    assert row["status"] == "completed" and row["attempt"] == 3
    assert row["result"]["photo_id"] == c.pid


def test_sensitive_approval_is_human_and_reset_after_interruption(center):
    c = center
    g = c.grant(*MODEL)
    row = ok(c.tool(g, "create_task", **order(agent="codex", notes="本机备注")))
    tid = row["id"]
    assert row["status"] == "approval" and "本机备注" not in row["approval"]
    assert c.tool(g, "control_task", task_id=tid, action="approve").status_code == 422
    assert c.db.claim() is None
    assert c.control(tid, "approve") == "queued"
    assert c.post(f"tasks/{tid}/approve").status_code == 409
    c.db.recover()
    assert c.db.claim() is None and c.control(tid, "resume") == "approval"
    assert c.control(tid, "approve") == "queued"
    job = c.claim()
    job.external()  # Only checks/records authorization. Never call a provider.
    assert c.state()["tasks"][0]["cost"] is None
    with pytest.raises(HTTPException) as replay:
        job.external()
    assert replay.value.status_code == 409
    c.db.recover()
    assert c.control(tid, "resume") == "approval"


def test_approval_rechecks_scope_and_input(center, monkeypatch):
    c = center
    tid = c.create(agent="codex", region=1)
    with monkeypatch.context() as patch:
        patch.setattr(c.db, "approval", lambda _: "另一个服务")
        assert c.post(f"tasks/{tid}/approve").status_code == 409
    with evidence.photos.connection() as db:
        db.execute("UPDATE detail_regions SET name=? WHERE photo=? AND seq=1", ("另一选区", c.pid))
    assert c.post(f"tasks/{tid}/approve").status_code == 409
    assert c.db.claim() is None


def deliver_sample(center, passed=True):
    """仅构造版本登记所需字节，模型真实性由单独的 Blender 联调检查。"""
    center.create()
    job = center.claim()
    job.out.mkdir(parents=True)
    for name in FILES.values():
        (job.out / name).write_bytes((job.vid + name).encode())
    job.quality = {"passed": passed}
    job.hashes = job.manifest()
    job.finish({"version_id": job.vid})
    return job


def test_version_revision_and_human_decision(center):
    c = center
    first = deliver_sample(c)
    revision = c.state()["revision"]
    second = deliver_sample(c)
    assert c.post(f"versions/{first.vid}/adopt", {"revision": revision}).status_code == 409
    current = c.state()
    assert [v["number"] for v in current["versions"]] == [2, 1]
    ok(c.post(f"versions/{first.vid}/adopt", {"revision": current["revision"]}))
    assert c.state()["adopted"] == first.vid
    ok(c.post(f"versions/{second.vid}/adopt", {"revision": c.state()["revision"]}))
    assert [v["decision"] for v in c.state()["versions"]] == ["adopted", "history"]
    ok(c.post(f"versions/{first.vid}/adopt", {"revision": c.state()["revision"]}))
    assert c.state()["adopted"] == first.vid
    rejected = deliver_sample(c, passed=False)
    revision = c.state()["revision"]
    assert c.post(f"versions/{rejected.vid}/adopt", {"revision": revision}).status_code == 409
    ok(c.post(f"versions/{rejected.vid}/reject", {"revision": revision}))
    state = c.state()
    assert state["versions"][0]["decision"] == "rejected" and state["adopted"] == first.vid


@pytest.mark.parametrize("missing", [True, False])
def test_version_checksum_and_project_ownership(center, missing):
    c = center
    job = deliver_sample(c)
    version = c.state()["versions"][0]
    other = c.grant(*MODEL, pid=c.other)
    assert c.tool(other, "read_asset", version_id=job.vid, file="glb").status_code == 404
    assert c.post("tasks", order(source=job.vid, component="import"), pid=c.other).status_code == 404
    assert c.client.get(version["files"]["glb"]).status_code == 200
    path = job.out / FILES["glb"]
    if missing:
        path.rename(job.out / "missing.glb")
    else:
        path.write_bytes(b"changed")
    assert c.client.get(version["files"]["glb"]).status_code == 409
    assert c.post("tasks", order(source=job.vid, component="import")).status_code == 409
    rev = c.state()["revision"]
    assert c.post(f"versions/{job.vid}/adopt", {"revision": rev}).status_code == 409
    assert c.state()["adopted"] is None and c.state()["revision"] == rev


def test_stage_ticket_expires_with_the_running_attempt(center):
    c = center
    tid = c.create(region=1)
    job = c.claim()
    ticket = {"token": uuid4().hex}
    c.pool.tickets[ticket["token"]] = ("build", job)
    assert ok(c.tool(ticket, "job_context"))["task_id"] == tid
    assert c.tool(ticket, "list_tasks").status_code == 403
    assert c.tool(ticket, "job_inspect").status_code == 403
    assert c.tool(ticket, "read_photo").status_code == 403
    assert ok(c.tool(ticket, "read_photo", region=1))["mime"] == "image/jpeg"
    assert c.control(tid, "pause") == "paused"
    assert c.control(tid, "resume") == "queued"
    assert c.claim().tid == tid
    assert c.tool(ticket, "job_context").status_code == 409


def test_local_workflow_requires_scope_and_keeps_draft_until_run(center):
    c = center
    g = c.grant("read", "tasks", "workflows")
    draft = order(agent="archivist", kind="report", run=False)
    task = ok(c.tool(g, "create_task", **draft))
    tid = task["id"]
    assert c.db.claim() is None
    edited = {"draft": {**draft["draft"], "title": "复核屋檐"}, "expected_updated": task["updated"]}
    assert ok(c.post(f"tasks/{tid}/edit", edited))["draft"]["title"] == "复核屋檐"
    assert c.control(tid, "run") == "queued"
    assert c.post(f"tasks/{tid}/edit", edited).status_code == 409
    job = c.claim()
    with pytest.raises(HTTPException):
        job.external()
    job.execute()
    row = c.state()["tasks"][0]
    assert row["status"] == "completed" and row["cost"] == 0

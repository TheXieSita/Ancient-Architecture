"""Queue regression tests use isolated files and local stubs only."""
import asyncio
import json
from uuid import uuid4

from fastapi import HTTPException
import pytest

from backend.collab import blender_glb, dispatch, evidence, ledger
from backend.collab.contracts import Create, Grant
from backend.collab.ledger import Actor, FILES


USER = Actor("a" * 64)
REPORT = dict(kind="report", agent="archivist")


@pytest.fixture
def pool(tmp_path, monkeypatch):
    monkeypatch.setattr(evidence, "snapshot", lambda pid, region: {"photo_id": pid, "region": region})
    return dispatch.Pool(tmp_path, 18440)


def order(**draft):
    return Create.model_validate(dict(key=uuid4().hex, run=True, draft=dict(title="木构", **draft)))


def delegate(db):
    grant = db.grant(USER, Grant(label="测试", scopes=["read", "tasks", "models"], minutes=1))
    return db.authenticate(grant["token"], "tasks")


def test_expired_assignment_is_not_a_login_failure(pool):
    db = pool.db
    client = delegate(db)
    db.stop(USER, client.grant)
    with pytest.raises(HTTPException) as error:
        db.create(USER, order(agent="mcp", assignee=client.grant))
    assert error.value.status_code == 409
    with pytest.raises(HTTPException) as error:
        db.create(client, order())
    assert error.value.status_code == 401
    assert not db.state(USER.pid)["tasks"]


def test_expiry_while_hashing_rolls_back_version_and_revision(pool, monkeypatch):
    db = pool.db
    db.create(delegate(db), order())
    job = dispatch.Job(pool, db.claim())
    job.out.mkdir(parents=True)
    for file in FILES.values():
        (job.out / file).write_bytes(b"sample")
    job.quality = {"passed": True}
    job.hashes = job.manifest()
    manifest = job.manifest

    def expire():
        hashes = manifest()
        monkeypatch.setattr(ledger, "time", lambda: 10**12)
        return hashes

    monkeypatch.setattr(job, "manifest", expire)
    monkeypatch.setattr(job, "run", lambda: {"version_id": job.vid})
    job.execute()
    state = db.state(USER.pid)
    assert state["tasks"][0]["status"] == "cancelled"
    assert state["tasks"][0]["result"] is None
    assert not state["versions"] and state["revision"] == 0


@pytest.mark.parametrize("pause", [True, False])
def test_cancelled_coroutine_frees_queue_without_overwriting_pause(pool, monkeypatch, pause):
    db = pool.db
    monkeypatch.setattr(dispatch, "vision_approval", lambda: "模拟会勘")
    tid = db.create(USER, order(kind="survey", agent="archivist", region=1))["id"]
    db.control(USER, tid, "approve")
    db.create(USER, order(**REPORT))

    async def interrupted(*args, **kwargs):
        if pause:
            db.control(USER, tid, "pause")
        raise asyncio.CancelledError()

    monkeypatch.setattr(dispatch.vision_review, "run_survey", interrupted)
    monkeypatch.setattr(evidence, "report", lambda *_: {"done": True})
    dispatch.Job(pool, db.claim()).execute()
    dispatch.Job(pool, db.claim()).execute()
    second, first = db.state(USER.pid)["tasks"]
    assert first["status"] == ("paused" if pause else "failed")
    assert second["status"] == "completed"
    assert db.control(USER, tid, "resume")["status"] == "approval"
    assert db.claim() is None


def test_resume_failed_task_checks_active_limit(pool):
    db = pool.db
    tid = db.create(USER, order())["id"]
    dispatch.Job(pool, db.claim()).execute()  # No Blender configured in this pool.
    for _ in range(50):
        other = db.create(USER, order())
    with pytest.raises(HTTPException) as error:
        db.control(USER, tid, "resume")
    assert error.value.status_code == 429
    db.control(USER, other["id"], "cancel")
    assert db.control(USER, tid, "resume")["status"] == "queued"


def test_duplicate_import_refuses_corrupt_file(pool, monkeypatch):
    db = pool.db
    monkeypatch.setattr(blender_glb, "inspect_glb", lambda _: {})
    asset = db.import_glb(USER, b"sample")
    assert db.import_glb(USER, b"sample") == asset
    path = db.path(USER.pid, asset["id"], FILES["glb"])
    path.write_bytes(b"changed")
    with pytest.raises(HTTPException) as error:
        db.import_glb(USER, b"sample")
    assert error.value.status_code == 409
    assert path.read_bytes() == b"changed"


@pytest.mark.parametrize("changed", [None, "glb", "report"])
def test_build_compares_private_report_before_accepting_files(pool, monkeypatch, changed):
    def build(out, *args):
        report = {"passed": True, "files": {}}
        for key, name in FILES.items():
            if key != "report":
                (out / name).write_bytes(b"sample")
                report["files"][name] = {"sha256": evidence.sha(b"sample")}
        (out / FILES["report"]).write_text(json.dumps(report), "utf8")
        if changed:
            (out / FILES[changed]).write_bytes(b"{}")
        return report

    monkeypatch.setattr(dispatch.geometry, "build", build)
    monkeypatch.setattr(evidence, "reference", lambda *_: {"data": "YWJj"})
    pool.db.create(USER, order())
    job = dispatch.Job(pool, pool.db.claim())
    if changed:
        with pytest.raises(HTTPException) as error:
            job.invoke("build", "job_build", {})
        assert error.value.status_code == 409
        assert job.quality is None and not job.hashes
    else:
        assert job.invoke("build", "job_build", {})["quality"]["passed"]


def test_recent_history_keeps_active_items_and_adopted_version(pool):
    db = pool.db
    task = db.create(USER, order())
    owner = delegate(db)
    with db.tx() as conn:
        for i in range(201):
            conn.execute("INSERT INTO versions VALUES(?,?,?,?,?,0,?,'{}','{}','{}')",
                         (str(i), USER.pid, i, str(i), "木构", "adopted" if not i else "history"))
            if i:
                conn.execute("INSERT INTO grants VALUES(?,?,NULL,'旧授权','[]',0,1)", (str(i), USER.pid))
                conn.execute("""INSERT INTO tasks(id,pid,draft,status)
                                VALUES(?,?,'{}','completed')""", (str(i), USER.pid))
    state = db.state(USER.pid)
    assert state["grants"][-1]["id"] == owner.grant
    assert state["tasks"][-1]["id"] == task["id"]
    assert state["versions"][-1]["decision"] == "adopted"


def test_pause_and_resume_during_photo_read_discard_old_reply(pool, monkeypatch):
    db = pool.db
    tid = db.create(USER, order())["id"]
    old = dispatch.Job(pool, db.claim())

    def restart(*args):
        db.control(USER, tid, "pause")
        db.control(USER, tid, "resume")
        assert db.claim()["attempt"] == old.row["attempt"] + 1
        return {"data": "stale"}

    monkeypatch.setattr(evidence, "reference", restart)
    with pytest.raises(HTTPException) as error:
        old.invoke("build", "read_photo", {})
    assert error.value.status_code == 409
    assert db.state(USER.pid)["tasks"][0]["status"] == "running"


def test_worker_skips_incompatible_saved_draft(pool, monkeypatch):
    db = pool.db
    tid = db.create(USER, order())["id"]
    with db.tx() as conn:
        conn.execute("UPDATE tasks SET draft='{}' WHERE id=?", (tid,))
    db.create(USER, order(**REPORT))
    monkeypatch.setattr(evidence, "report", lambda *_: {"done": True})
    ticks = iter([False, False, True])
    monkeypatch.setattr(pool.shutdown, "wait", lambda _: next(ticks))
    pool.loop()
    second, first = db.state(USER.pid)["tasks"]
    assert first["status"] == "failed"
    assert second["status"] == "completed"


@pytest.mark.parametrize("sdk", [None, "2.0", "1.27.2"])
def test_worker_discovery_requires_compatible_sdk(pool, monkeypatch, sdk):
    from backend.collab import adapters

    def version(name):
        if name == "mcp":
            if sdk is None:
                raise dispatch.metadata.PackageNotFoundError("mcp")
            return sdk
        return original(name)

    original = dispatch.metadata.version
    monkeypatch.setattr(dispatch.metadata, "version", version)
    monkeypatch.setattr(adapters, "discover", lambda: [])
    monkeypatch.setattr(dispatch.geometry, "probe", lambda: "Blender 4.5")
    pool.discover()
    for agent in pool.agents[:2]:
        assert agent["available"] == (sdk == "1.27.2")
        if not agent["available"]:
            assert "MCP SDK 1.x" in agent["detail"]
    assert pool.agents[2]["available"]


def test_survey_stops_before_next_request_if_cancelled_during_first(pool, monkeypatch, tmp_path):
    from backend import store, vision_review as review

    monkeypatch.setattr(store, "DB", tmp_path / "archive.sqlite3")
    monkeypatch.setattr(dispatch, "vision_approval", lambda: "模拟会勘")
    monkeypatch.setattr(review, "get_region", lambda *_: {})
    monkeypatch.setattr(review, "inputs", lambda *_: ("whole", "crop", {"evidence_ref": "sample"}))
    db = pool.db
    tid = db.create(USER, order(kind="survey", agent="archivist", region=1))["id"]
    db.control(USER, tid, "approve")
    calls = []

    class Provider:
        name = style = "stub"

        async def describe_image(self, *args, **kwargs):
            calls.append(True)
            db.control(USER, tid, "cancel")
            return json.dumps(dict(evidence_ref="sample", facts=["一条线。"], hypotheses=[], limitations=[]))

    monkeypatch.setattr(review, "HTTPModel", lambda **kw: Provider())
    dispatch.Job(pool, db.claim()).execute()
    assert calls == [True]
    assert db.state(USER.pid)["tasks"][0]["status"] == "cancelled"
    result = review.log.current(USER.pid, 1)
    assert result["observer"] and result["reviewer"] is None
    assert len(result["calls"]) == 1 and review.before_request.get() is None

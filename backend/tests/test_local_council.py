"""Disposable teaching sessions only. Neither the executable nor a provider is invoked."""
import asyncio
from contextlib import asynccontextmanager
from hashlib import sha256
import json
from pathlib import Path
from threading import Event
import time

from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest

from backend import agents, crop_runtime, engine, jobs, local_council as local, main, store
from backend.local_council import _generate as launch_process
from backend.settings import visitor_file
from backend.tests.test_council_adapter import sample
from scripts import check_local_council as receipt


@pytest.fixture
def runtime(tmp_path, monkeypatch):
    monkeypatch.setattr(store, "DB", tmp_path / "exercise.sqlite3")
    monkeypatch.setattr(jobs, "TASKS", {})
    monkeypatch.setattr(jobs, "HTTPModel", lambda: pytest.fail("must not use a provider"))
    command = tmp_path / "runner.exe"
    command.write_bytes(b"fake native program")
    monkeypatch.setattr(local, "COMMAND", command)
    monkeypatch.setattr(local, "COMMAND_SHA256", sha256(command.read_bytes()).hexdigest())
    monkeypatch.setattr(crop_runtime, "verify_installation", lambda: {"model": "stable"})
    monkeypatch.setattr(crop_runtime, "signature", lambda: ({"model": "stable"}, {}))
    monkeypatch.setattr(local, "_generate", lambda *args: pytest.fail("unexpected model execution"))
    return local.LocalCouncil()


def client(runtime, *, public=False, visitor=False):
    app = FastAPI()
    app.add_exception_handler(engine.RuleError, main.rule_error)
    app.get("/api/sessions/{sid}/workbench")(main.workbench)
    jobs.register(app)

    @app.middleware("http")
    async def attach(request, call_next):
        request.state.local_council = runtime
        request.state.public_settings = public
        token = visitor_file.set(store.DB.with_suffix(".env") if visitor else None)
        try:
            return await call_next(request)
        finally:
            visitor_file.reset(token)
    return TestClient(app)


def create(*actions, reserve=None, paused=False):
    session = store.create()
    changes = [("action", {"action_id": name}) for name in actions]
    if reserve is not None:
        changes.append(("constraint", {"reserve": reserve}))
    if paused:
        changes.append(("pause", {"paused": True}))
    for rev, (kind, args) in enumerate(changes):
        session = store.mutate(session["id"], "mutation-" + str(rev), rev, kind, args)
    return "/api/sessions/" + session["id"], session


def wait(c, jid):
    path = "/api/consultations/" + jid
    for _ in range(150):
        job = c.get(path).json()
        if job["status"] not in {"queued", "running"}:
            return job
        time.sleep(.01)
    pytest.fail("job did not stop")


@pytest.mark.parametrize("mode", ["disabled", "public", "foreign", "host", "visitor"])
def test_only_explicit_local_request_can_access(mode, runtime):
    url, _ = create("survey")
    headers = {"Origin": "https://example.invalid"} if mode == "foreign" else {}
    if mode == "host":
        headers = {"Host": "example.invalid"}
    with client(None if mode == "disabled" else runtime,
                public=mode == "public", visitor=mode == "visitor") as c:
        reply = c.get(url + "/workbench", headers=headers)
        assert reply.status_code == 200
        assert "local_council" not in reply.json()
        assert c.post(url + "/consultations/local", json={"revision": 1}, headers=headers).status_code == 404
    assert not jobs.TASKS


@pytest.mark.parametrize("payload", [{}, {"revision": True}, {"revision": "1"},
                                     {"revision": 1, "model": "other"},
                                     {"revision": 1, "prompt": "test"}, {"revision": 1, "path": "elsewhere"}])
def test_no_arbitrary_prompts_or_models(runtime, payload):
    url, session = create("survey")
    with client(runtime) as c:
        assert c.post(url + "/consultations/local", json=payload).status_code == 422
    assert store.get(session["id"]) == session and not jobs.TASKS


@pytest.mark.parametrize("actions,settings,revision,message", [
    ([], {}, 0, "局部调查"),
    (["survey"], {}, 0, "局面已更新"),
    (["survey"], {"paused": True}, 2, "暂停"),
    (["survey"], {"reserve": 55001}, 2, "差 1 元"),
    (["survey", "protect", "roof", "timber_repair", "wall"], {}, 5, "已通过教学验收"),
])
def test_reject_unnecessary_inference(runtime, actions, settings, revision, message):
    url, session = create(*actions, **settings)
    with client(runtime) as c:
        assert c.get(url + "/workbench").json()["local_council"]
        response = c.post(url + "/consultations/local", json={"revision": revision})
        assert response.status_code == 409 and message in response.text
    assert store.get(session["id"]) == session and not jobs.TASKS


@pytest.mark.parametrize("reserve", [12750, 55000])
def test_real_rules_receipts_and_no_automatic_execution(runtime, monkeypatch, reserve):
    url, session = create("survey", "protect", reserve=reserve)
    inputs = []

    async def respond(system, prompt, schema):
        inputs.append((system, prompt))
        return json.dumps(sample(schema), ensure_ascii=False)

    monkeypatch.setattr(local, "_generate", respond)
    with client(runtime) as c:
        first = c.post(url + "/consultations/local", json={"revision": 3})
        assert first.status_code == 200 and first.json()["mode"] == "local"
        finished = wait(c, first.json()["id"])
        assert finished["status"] == "done"
        body = c.get(url + "/workbench")
        assert str(local.COMMAND.parent).replace("\\", "\\\\") not in body.text
        assert "output_schema" not in body.text and "system" not in body.text
        result = body.json()["session"]["consultations"][0]
    assert result == finished["result"] and result["mode"] == "local"
    assert len(inputs) == result["model_calls"] == 7
    assert [p["origin"] for p in result["plans"]] == ["engine", "engine" if reserve == 12750 else "model"]
    assert result["plans"][0]["constraint_check"]["result"] == "frontier"
    if reserve == 55000:
        assert result["plans"][1]["constraint_check"]["result"] == "invalid"
    assert [t["role"] for t in result["tools"]] == ["预算员", "系统检查", "系统检查"]
    turns = result["local_receipt"]["turns"]
    assert all(t["completed"] and len(t["input"]) == len(t["output"]) == 64 for t in turns)
    assert not runtime.lock.locked()
    assert store.get(session["id"])["state"] == session["state"]


def test_cancel_releases_shared_slot_and_preserves_version(runtime, monkeypatch):
    one, first = create("survey")
    two, second = create("survey")
    started = Event()

    async def hold(*args):
        started.set()
        await asyncio.Event().wait()

    monkeypatch.setattr(local, "_generate", hold)
    with client(runtime) as c:
        def begin(url):
            return c.post(url + "/consultations/local", json={"revision": 1})
        jid = begin(one).json()["id"]
        assert started.wait(3) and runtime.lock.locked()
        assert begin(one).json()["id"] == jid
        assert begin(two).status_code == 429
        assert c.get(one + "/consultations/active").json()["mode"] == "local"
        assert c.get("/api/consultations/" + jid).json()["elapsed"] >= 0
        stopped = c.post("/api/consultations/" + jid + "/cancel").json()
        assert stopped["status"] == "cancelled"
        assert not runtime.lock.locked()
        assert c.get(one + "/consultations/active").json() is None
        assert c.post("/api/consultations/" + jid + "/cancel").json() == stopped
    assert store.get(second["id"]) == second
    after = store.get(first["id"])
    assert after["state"] == first["state"] and len(after["consultations"]) == 1
    assert after["consultations"][0]["mode"] == "local"
    assert not after["consultations"][0]["local_receipt"]["turns"][0]["completed"]


def test_running_job_cannot_be_reused_by_an_updated_version(runtime, monkeypatch):
    url, first = create("survey")
    started = Event()

    async def hold(*args):
        started.set()
        await asyncio.Event().wait()

    monkeypatch.setattr(local, "_generate", hold)
    with client(runtime) as c:
        def begin(revision):
            return c.post(url + "/consultations/local", json={"revision": revision})
        jid = begin(1).json()["id"]
        assert started.wait(3)
        updated = store.mutate(first["id"], "update-reserve", 1, "constraint", {"reserve": 22000})
        assert begin(1).status_code == 409
        assert begin(2).status_code == 409
        assert c.post("/api/consultations/" + jid + "/cancel").json()["status"] == "cancelled"
    after = store.get(first["id"])
    assert after["state"] == updated["state"]
    assert after["consultations"][0]["revision"] == 1


def test_reader_and_council_cannot_share_the_model_at_once(runtime):
    _, session = create("survey")
    reader_slot = asyncio.Lock()
    service = local.LocalCouncil(reader_slot)
    run = service.prepare(session, 1)

    async def race():
        async with reader_slot:
            with pytest.raises(local.HTTPException) as busy:
                service.prepare(session, 1)
            assert busy.value.status_code == 429
            with pytest.raises(engine.RuleError, match="正忙"):
                await run.run(None)

    asyncio.run(race())
    assert not run.receipt["turns"]


def test_archived_input_digests_recompute_without_inference(runtime):
    record = json.loads(receipt.REPORT.read_text("utf8"))
    receipt.verify(record)
    record["result"]["local_receipt"]["turns"][3]["input"] = "0" * 64
    with pytest.raises(ValueError, match="输入摘要"):
        receipt.verify(record)


@pytest.mark.parametrize("stop", ["shutdown", "deadline"])
def test_running_model_exits_before_archive_is_released(runtime, monkeypatch, stop):
    url, session = create("survey")
    order = []
    started = Event()

    @asynccontextmanager
    async def app_lifespan(_):
        order.append("archive open")
        yield
        assert not runtime.lock.locked() and not jobs.TASKS
        order.append("archive close")

    async def hold(*args):
        order.append("inference")
        started.set()
        try:
            await asyncio.Event().wait()
        finally:
            order.append("inference stopped")

    if stop == "deadline":
        monkeypatch.setattr(agents, "TIMEOUT", .1)
    monkeypatch.setattr(local, "_generate", hold)
    app = FastAPI(lifespan=app_lifespan)
    runtime.install(app)
    jobs.register(app)
    with TestClient(app) as c:
        jid = c.post(url + "/consultations/local", json={"revision": 1}).json()["id"]
        assert started.wait(3)
        if stop == "deadline":
            assert "总时限" in wait(c, jid)["error"]
    assert order == ["archive open", "inference", "inference stopped", "archive close"]
    assert runtime.active is None and runtime.closing and not runtime.ready
    after = store.get(session["id"])
    assert after["state"] == session["state"] and len(after["consultations"]) == 1
    result = after["consultations"][0]
    assert result["status"] == "error" and result["mode"] == "local"
    if stop == "shutdown":
        assert "工作台已关闭" in result["error"]


@pytest.mark.parametrize("problem", ["program", "model", "damaged", "io"])
def test_unverified_files_schema_and_io_fail_closed(runtime, monkeypatch, problem):
    url, session = create("survey")

    async def failed(*args):
        if problem == "io":
            raise OSError(str(local.COMMAND))
        return '{"private-unchecked":"sensitive"}'

    if problem == "program":
        local.COMMAND.write_bytes(b"another fake program")
        with pytest.raises(ValueError):
            local.LocalCouncil()
    elif problem == "model":
        monkeypatch.setattr(crop_runtime, "signature", lambda: ({"model": "changed"}, {}))
    else:
        monkeypatch.setattr(local, "_generate", failed)
    with client(runtime) as c:
        jid = c.post(url + "/consultations/local", json={"revision": 1}).json()["id"]
        result = wait(c, jid)
        assert result["status"] == "error" and not result["result"]["plans"]
        assert "sensitive" not in str(result) and str(local.COMMAND) not in result["error"]
        assert runtime.ready == (problem in {"damaged", "io"})
        assert ("local_council" in c.get(url + "/workbench").json()) == runtime.ready
    assert not runtime.lock.locked() and store.get(session["id"])["state"] == session["state"]


@pytest.mark.parametrize("cancel", [True, False])
def test_native_process_is_offline_and_reaped_on_cancel_or_timeout(runtime, monkeypatch, cancel):
    called = []

    class FakeChild:
        def __init__(self, args, **options):
            assert args[0] == local.COMMAND and args[2] == crop_runtime.MODEL and "--offline" in args
            assert args[args.index("--device")+1] == "none" and args[args.index("-ngl")+1] == "0"
            assert not options.get("shell") and "MODEL_API_KEY" not in options["env"]
            assert options["env"]["HF_HUB_OFFLINE"] == "1"
            assert (Path(options["cwd"]) / "prompt.txt").read_text("utf-8") == "教学提示"
            assert "教学提示" not in args
            called.append("start")

        def poll(self):
            return None

        def kill(self):
            called.append("kill")

        def wait(self, timeout):
            called.append(("wait", timeout))

    monkeypatch.setenv("MODEL_API_KEY", "synthetic-no-external-provider")
    monkeypatch.setattr(local, "_generate", launch_process)
    monkeypatch.setattr(local.subprocess, "Popen", FakeChild)
    if not cancel:
        monkeypatch.setattr(local, "TURN_SECONDS", -1)

    async def run():
        pending = asyncio.create_task(runtime.generate("固定角色", "教学提示", {}))
        await asyncio.sleep(0)
        if cancel:
            pending.cancel()
        with pytest.raises(asyncio.CancelledError if cancel else engine.RuleError):
            await pending

    asyncio.run(run())
    assert called == ["start", "kill", ("wait", 4)]

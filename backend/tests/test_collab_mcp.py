"""真实 MCP 客户端与子进程，HTTP 端仅使用测试进程内的临时回环服务。"""

import asyncio
import base64
import json
import socket
import sys
from contextlib import asynccontextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from types import SimpleNamespace

import httpx
import pytest
import uvicorn
from fastapi import FastAPI
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client
from mcp.shared.exceptions import McpError
from pydantic import AnyUrl

from backend import settings, store
from backend.collab import api, evidence, guide
from backend.collab.contracts import Grant
from backend.collab.ledger import Actor, Ledger
from backend.collab.mcp_server import create_server
from backend.collab.server import create_app


ROOT = Path(__file__).resolve().parents[2]
GUIDE = "gujian://guide/AGENTS.md"
TOKEN = "test-only-local-project-token"
TASK_ID = "a" * 32


@pytest.fixture
def center():
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers["content-length"])))
            self.server.calls.append((self.path, self.headers.get("Authorization"), body))
            self.send_response(self.server.status)
            self.send_header("Content-Type", "application/json")
            if self.server.status == 307:
                self.send_header("Location", "/forbidden")
            self.end_headers()
            self.wfile.write(json.dumps(self.server.body).encode())

    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        server.status = 200
        server.body = {"name": "公开样例"}
        server.calls = []
        thread = Thread(target=server.serve_forever, args=(0.05,), daemon=True)
        thread.start()
        try:
            yield server
        finally:
            server.shutdown()
            thread.join()


@asynccontextmanager
async def session(port, worker=False, token=TOKEN, instance=""):
    params = StdioServerParameters(
        command=sys.executable,
        args=["-B", "-m", "backend.collab.mcp_server"],
        cwd=ROOT,
        env={
            "GUJIAN_AGENT_TOKEN": token,
            "GUJIAN_AGENT_INSTANCE": instance,
            "GUJIAN_AGENT_PORT": str(port),
            "GUJIAN_AGENT_WORKER": "1" if worker else "0",
            "HTTP_PROXY": "http://127.0.0.1:1",
            "NO_PROXY": "",
        },
    )
    async with asyncio.timeout(40), stdio_client(params) as (reader, writer), ClientSession(reader, writer) as client:
        info = await client.initialize()
        assert info.capabilities.tools
        if worker:
            assert not info.capabilities.resources and not info.instructions
        else:
            assert info.capabilities.resources
            assert GUIDE in info.instructions and "read_agent_guide" in info.instructions
        yield client


def test_project_stdio(center):
    async def run():
        async with session(center.server_port) as client:
            tools = (await client.list_tools()).tools
            assert {tool.name for tool in tools} == {
                "list_workbenches", "control_workbench", "get_workbench_command",
                "read_agent_guide", "project_context", "component_library", "read_photo", "list_tasks", "get_task",
                "create_task", "edit_task_draft", "control_task", "list_versions", "read_asset", "import_glb",
                "draft_advice", "submit_advice", "archive_report", "list_assignments", "submit_plan",
            }
            assert all(t.inputSchema["additionalProperties"] is False for t in tools)
            guide = next(t for t in tools if t.name == "read_agent_guide")
            assert guide.annotations.readOnlyHint and not guide.inputSchema["properties"]
            edit = next(t for t in tools if t.name == "edit_task_draft")
            assert not edit.annotations.readOnlyHint
            assert edit.inputSchema["$defs"]["DraftChanges"]["additionalProperties"] is False
            submit = next(t for t in tools if t.name == "submit_plan")
            assert set(submit.inputSchema["required"]) == {"task_id", "palette", "rationale"}
            assert submit.inputSchema["$defs"]["HallForm"]["additionalProperties"] is False
            assert submit.inputSchema["$defs"]["ColumnForm"]["properties"]["height_ratio"]["maximum"] == 5.2
            assert submit.inputSchema["$defs"]["DougongForm"]["properties"]["depth_ratio"]["minimum"] == .85
            plan = dict(task_id=TASK_ID, palette=[[80, 76, 70]] * 3, rationale="教学推测")
            form = dict(component="column", height_ratio=4.3, height_basis="略矮", uncertainty="无实测")
            for name, args in [
                ("read_agent_guide", {"path": "README.md"}),
                ("read_agent_guide", {"uri": GUIDE}),
                ("project_context", {"project": "other"}),
                ("control_workbench", {"session_id": TASK_ID, "action": "show_task"}),
                ("control_workbench", {"session_id": TASK_ID, "action": "approve"}),
                ("control_workbench", {"session_id": TASK_ID, "action": "show_report", "url": "/"}),
                ("get_workbench_command", {"command_id": "../command"}),
                ("job_build", {}),
                ("../grants", {}),
                ("get_task", {"task_id": "../file"}),
                ("control_task", {"task_id": TASK_ID, "action": "approve"}),
                ("create_task", {"key": "11111111", "draft": {"title": "样本", "command": "forbidden"}}),
                ("edit_task_draft", {"task_id": TASK_ID, "expected_updated": 1, "changes": {"run": True}}),
                ("read_asset", {"version_id": TASK_ID, "file": "../report"}),
                ("read_photo", {"region": True}),
                ("submit_plan", {**plan, "form": {**form, "height_ratio": 5.21}}),
                ("submit_plan", {**plan, "form": {**form, "width_m": 7}}),
            ]:
                assert (await client.call_tool(name, args)).isError
            assert not center.calls

            result = await client.call_tool("project_context", {})
            assert not result.isError and result.structuredContent == center.body
            assert json.loads(result.content[0].text) == center.body
            assert center.calls == [("/api/agent/tool/project_context", f"Bearer {TOKEN}", {})]

            task = {"key": "test-draft", "draft": {"title": "木柱", "component": "column"}}
            assert not (await client.call_tool("create_task", task)).isError
            assert center.calls[-1][2]["run"] is False
            for valid in (plan, {**plan, "form": form}):
                assert not (await client.call_tool("submit_plan", valid)).isError
                assert center.calls[-1][2] == valid

            center.body = {"detail": TOKEN}
            for status in (401, 403, 409, 500, 307, 200):
                center.status = status
                result = await client.call_tool("project_context", {})
                assert result.isError and TOKEN not in result.model_dump_json()
            assert len(center.calls) == 10

    asyncio.run(run())


def test_worker_stdio(center):
    async def run():
        async with session(center.server_port, worker=True) as client:
            assert {tool.name for tool in (await client.list_tools()).tools} == {
                "job_context", "job_build", "job_inspect", "read_photo",
            }
            assert (await client.call_tool("read_agent_guide", {})).isError
            with pytest.raises(McpError):
                await client.read_resource(AnyUrl(GUIDE))
            assert (await client.call_tool("list_tasks", {})).isError
            assert (await client.call_tool("job_context", {"task_id": TASK_ID})).isError
            assert (await client.call_tool("job_build", {"palette": [[256, 0, 0]] * 3})).isError
            assert not center.calls

            photo = (ROOT / "frontend/public/examples/retake/4062aa0ea120b88430c3.jpg").read_bytes()
            center.body = {"mime": "image/jpeg", "data": base64.b64encode(photo).decode()}
            result = await client.call_tool("read_photo", {"region": 1})
            assert result.structuredContent == center.body and result.content[0].type == "image"
            assert base64.b64decode(result.content[0].data) == photo

            center.body = {"quality": {"passed": True}}
            args = {"palette": [[0, 64, 255], [34, 56, 77], [101, 44, 0]]}
            result = await client.call_tool("job_build", args)
            assert result.structuredContent == center.body
            assert center.calls[-1] == ("/api/agent/tool/job_build", f"Bearer {TOKEN}", args)

    asyncio.run(run())


@asynccontextmanager
async def live_gateway(make_app):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
        app = make_app(port)
        server = uvicorn.Server(uvicorn.Config(app, access_log=False, proxy_headers=False, log_level="warning"))
        task = asyncio.create_task(server.serve(sockets=[sock]))
        try:
            async with asyncio.timeout(10):
                while not server.started:
                    if task.done():
                        task.result()
                        pytest.fail("测试网关未启动")
                    await asyncio.sleep(0.01)
            yield port
        finally:
            server.should_exit = True
            await task


def test_guide_with_live_gateway_and_revocation(tmp_path):
    """真实网关和 SQLite 授权表，仅绑定系统分配的临时端口，不启动工作台与工单。"""
    db = Ledger(tmp_path, lambda _: None)
    owner = Actor("guide-test-only")
    grant = db.grant(owner, Grant(label="临时授权", scopes=["read"], minutes=1))

    async def run(port):
        async with session(port, token=grant["token"]) as client:
            resources = (await client.list_resources()).resources
            assert len(resources) == 1 and str(resources[0].uri) == GUIDE
            assert resources[0].mimeType == "text/markdown"
            assert not (await client.list_resource_templates()).resourceTemplates
            for other in ("gujian://guide/README.md", GUIDE + "?file=other", "file:///AGENTS.md"):
                with pytest.raises(McpError) as denied:
                    await client.read_resource(AnyUrl(other))
                assert denied.value.error.code == -32002

            markdown = (ROOT / "AGENTS.md").read_bytes().decode("utf-8-sig")
            assert markdown.strip() and grant["token"] not in markdown and owner.pid not in markdown
            resource = (await client.read_resource(resources[0].uri)).contents
            assert len(resource) == 1 and resource[0].text == markdown
            assert resource[0].mimeType == "text/markdown" and str(resource[0].uri) == GUIDE
            tool = await client.call_tool("read_agent_guide", {})
            assert not tool.isError and tool.structuredContent == {"markdown": markdown, "uri": GUIDE}
            assert json.loads(tool.content[0].text) == tool.structuredContent
            with db.tx(False) as conn:
                assert conn.execute("SELECT COUNT(*) FROM events WHERE message LIKE '%read_agent_guide%'").fetchone()[0] == 2

            db.stop(owner, grant["id"])
            with pytest.raises(McpError, match="401"):
                await client.read_resource(resources[0].uri)
            tool = await client.call_tool("read_agent_guide", {})
            assert tool.isError and "401" in tool.content[0].text and not tool.structuredContent

    def make_app(port):
        app = FastAPI()
        api.install(app, SimpleNamespace(db=db, tickets={}), api.Session(tmp_path, port))
        return app

    async def serve():
        async with live_gateway(make_app) as port:
            await run(port)

    asyncio.run(serve())


def test_live_draft_edits_and_workbench_status(monkeypatch, tmp_path):
    """真实 MCP 标准输入输出、临时回环网关与隔离 SQLite，后台执行器关闭。"""
    monkeypatch.setattr(settings, "ENV_FILE", tmp_path / ".env")
    monkeypatch.setattr(store, "DB", tmp_path / "archive.sqlite3")
    monkeypatch.setattr(evidence, "LABELS", {})

    async def run():
        async with live_gateway(lambda port: create_app(tmp_path, port, worker=False, legacy=False)) as port, \
                httpx.AsyncClient(base_url=f"http://127.0.0.1:{port}/api/agent/", trust_env=False,
                                  headers={"X-Agent-UI": "1"}) as ui:
            code = (tmp_path / "pair.txt").read_text("ascii")
            (await ui.post("pair", json={"code": code})).raise_for_status()
            pid, other = (item["id"] for item in (await ui.get("projects")).json()[:2])
            access = {"label": "本次独立测试", "minutes": 5, "scopes": ["read", "workbench", "tasks", "models"]}
            grant = (await ui.post(f"p/{pid}/grants", json=access)).raise_for_status().json()
            poll = {"session_id": TASK_ID, "page": "desk", "region": None, "actions": ["show_task"]}
            prefix = f"p/{pid}/workbench/"
            (await ui.post(prefix + "poll", json=poll)).raise_for_status()
            async with session(port, token=grant["token"]) as client:
                result = await client.call_tool("create_task", {"key": "live-test", "draft": {"title": "构件"}})
                assert not result.isError
                tid = result.structuredContent["id"]
                task = (await client.call_tool("get_task", {"task_id": tid})).structuredContent
                edit = {"task_id": tid, "expected_updated": task["updated"], "changes": {"title": "柱", "width_m": 1.2}}
                saved = await client.call_tool("edit_task_draft", edit)
                assert not saved.isError and saved.structuredContent["status"] == "draft"
                assert saved.structuredContent["draft"] == {**task["draft"], **edit["changes"]}
                stale = await client.call_tool("edit_task_draft", edit)
                assert stale.isError and "409" in stale.content[0].text
                cmd = await client.call_tool("control_workbench", {
                    "session_id": TASK_ID, "action": "show_task", "task_id": tid})
                assert not cmd.isError
                cid = cmd.structuredContent["command_id"]
                dispatched = (await ui.post(prefix + "poll", json=poll)).json()["command"]
                assert dispatched["command_id"] == cid and dispatched["task_id"] == tid
                ack = {"session_id": TASK_ID, "command_id": cid, "ok": True}
                (await ui.post(prefix + "ack", json=ack)).raise_for_status()
                result = (await ui.get(prefix + "status")).raise_for_status().json()
                assert result["sessions"][0]["actions"] == ["show_task"]
                assert [(r["action"], r["status"]) for r in result["recent"][:3]] == [
                    ("show_task", "succeeded"), ("edit_task_draft", "failed"), ("edit_task_draft", "succeeded")]
                assert all(value not in json.dumps(result) for value in [grant["token"], grant["id"], tid, cid, TASK_ID])
                assert (await ui.get(f"p/{other}/workbench/status")).json() == {"sessions": [], "recent": []}
            other_grant = (await ui.post(f"p/{other}/grants", json=access)).raise_for_status().json()
            async with session(port, token=other_grant["token"]) as client:
                edit["expected_updated"] = saved.structuredContent["updated"]
                foreign = await client.call_tool("edit_task_draft", edit)
                assert foreign.isError and "404" in foreign.content[0].text

    asyncio.run(run())


def test_guide_file_is_bounded_utf8_and_regular(monkeypatch, tmp_path):
    path = tmp_path / "AGENTS.md"
    monkeypatch.setattr(guide, "GUIDE_FILE", path)
    limit = 64 * 1024
    path.write_bytes(b"x" * limit)
    assert guide.guide_markdown() == "x" * limit
    for bad in (b"y" * (limit + 1), b"\xff", b"", b"abc\0"):
        path.write_bytes(bad)
        with pytest.raises(ValueError):
            guide.guide_markdown()
    path.write_bytes(b"private")
    (tmp_path / "other").hardlink_to(path)
    with pytest.raises(ValueError):
        guide.guide_markdown()


@pytest.mark.parametrize("token,port", [("", "18437"), (TOKEN, "65536"), (TOKEN, "1@example.org")])
def test_invalid_environment(monkeypatch, token, port):
    monkeypatch.setenv("GUJIAN_AGENT_TOKEN", token)
    monkeypatch.setenv("GUJIAN_AGENT_PORT", port)
    with pytest.raises(SystemExit) as exc:
        create_server()
    assert TOKEN not in str(exc.value)


def test_desktop_instance_check_precedes_scoped_token(tmp_path):
    from clients.backend_entry import install_desktop_guard
    db = Ledger(tmp_path, lambda _: None)
    grant = db.grant(Actor("pin-fixture"), Grant(label="桌面实例验证", scopes=["read"], minutes=1))
    issued = []
    posts = []

    def make_app(port):
        app = FastAPI()
        ctx = api.Session(tmp_path, port)
        issued.append(ctx.instance)
        api.install(app, SimpleNamespace(db=db, tickets={}), ctx)
        install_desktop_guard(app, port, "desktop-test-only")

        @app.middleware("http")
        async def record(request, call_next):
            if request.method == "POST":
                posts.append(request.url.path)
            return await call_next(request)
        return app

    async def run():
        async with live_gateway(make_app) as port:
            async with session(port, token=grant["token"], instance="0"*40) as client:
                reply = await client.call_tool("read_agent_guide", {})
                assert reply.isError and "实例" in reply.content[0].text
                assert not posts
            async with session(port, token=grant["token"], instance=issued[0]) as client:
                reply = await client.call_tool("read_agent_guide", {})
                assert not reply.isError
                assert posts == ["/api/agent/tool/read_agent_guide"]

    asyncio.run(run())

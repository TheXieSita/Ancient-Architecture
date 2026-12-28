"""Run a real two-way integration on a new, private, disposable archive. No cloud calls."""
from __future__ import annotations

import argparse
import asyncio
import base64
import hashlib
import json
from pathlib import Path
import socket
import sys
import threading
import time
from uuid import uuid4

import httpx
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client
import uvicorn

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from backend.collab.server import create_app
from backend.collab.local_agent import palette


async def verify(port, root, receive):
    base = f"http://127.0.0.1:{port}"
    client = httpx.Client(base_url=base, headers={"X-Agent-UI": "1"}, trust_env=False, timeout=45)
    prefix = "/api/agent"
    def request(path, body=None, status=200):
        r = client.get(prefix + path) if body is None else client.post(prefix + path, json=body)
        assert r.status_code == status, (path, r.status_code, r.text[:100])
        return r.json()

    request("/projects", status=401)
    request("/pair", {"code": (root / "pair.txt").read_text("ascii")})
    p, other = request("/projects")[:2]
    prefix += "/p/" + p["id"]
    scope = ["read", "tasks", "workflows", "models", "photos", "advice"]
    grant = request("/grants", {"label": "外部工单验收", "minutes": 20, "scopes": scope})
    print("验收目录", root, flush=True)
    info = {}
    params = StdioServerParameters(command=sys.executable, args=["-B", "-m", "backend.collab.mcp_server"],
                                   cwd=ROOT, env={"GUJIAN_AGENT_TOKEN": grant["token"], "GUJIAN_AGENT_PORT": str(port)})
    async with stdio_client(params) as streams, ClientSession(*streams) as mcp:
        await mcp.initialize()
        info["tools"] = [tool.name for tool in (await mcp.list_tools()).tools]

        async def call(name, **args):
            result = await mcp.call_tool(name, args)
            assert not result.isError, (name, result.content[0].text[:100])
            return result.structuredContent

        guide = await call("read_agent_guide")
        assert guide["uri"] == "gujian://guide/AGENTS.md"
        assert guide["markdown"] == (ROOT / "AGENTS.md").read_bytes().decode("utf-8-sig")
        info["guide"] = {"uri": guide["uri"], "verified": True}
        print("已核对外部 Agent 指南", guide["uri"], flush=True)
        context = await call("project_context")
        assert context["project"]["id"] == p["id"]
        assert (await call("component_library"))["cards"]
        assert (await mcp.call_tool("project_context", {"project": other["id"]})).isError
        assert (await mcp.call_tool("control_task", {"task_id": "a"*32, "action": "approve"})).isError
        advice = await call("draft_advice", component="column", region=1)
        await call("submit_advice", text=advice["text"], uncertainty=advice["uncertainty"])
        report = await call("create_task", key="proof-report", draft=dict(title="档案报告", kind="report", agent="archivist"))
        assert report["status"] == "draft"
        await call("control_task", task_id=report["id"], action="run")

        async def wait(tid, stages=(), until="completed"):
            last = ""
            for _ in range(640):
                item = await call("get_task", task_id=tid)
                if item["stage"] != last:
                    last = item["stage"]
                    print(last, flush=True)
                assert item["status"] != "failed", item["error"]
                if item["status"] == until or any(word in last for word in stages):
                    return item
                await asyncio.sleep(.55)
            raise TimeoutError(tid)

        assert (await wait(report["id"]))["result"]["photo_id"] == p["id"]
        cancel = await call("create_task", key="cancel-model", draft={"title": "验证中止", "component": "column"}, run=True)
        active = await wait(cancel["id"], ("后台 Blender",))
        assert active["status"] == "running"
        await call("control_task", task_id=cancel["id"], action="cancel")
        assert (await call("get_task", task_id=cancel["id"]))["status"] == "cancelled"
        draft = dict(title="独立验收 · 斗拱", component="dougong", width_m=1.6, bays=1, region=1,
                     agent="mcp", assignee=grant["id"])
        work = request("/tasks", {"key": "assigned-model", "draft": draft, "run": True})
        assert work["status"] == "waiting"
        assignment, = (await call("list_assignments"))["assignments"]
        assert assignment["task_id"] == work["id"]
        print("MCP 工单", {k:v for k,v in assignment.items() if k != "task_id"}, flush=True)
        if receive:
            print("请将 palette 与 rationale 提交至", root / "plan.json", flush=True)
            async with asyncio.timeout(300):
                while not (root / "plan.json").is_file():
                    await asyncio.sleep(.4)
            plan = json.loads((root / "plan.json").read_text("utf-8-sig"))
        else:
            ref = await call("read_photo", region=1)
            plan = {"palette": palette(ref["data"]), "rationale": "参考图中提取的中间色，仅供示意。"}
        await call("submit_plan", task_id=work["id"], **plan)
        finished = await wait(work["id"])
        assert finished["result"]["inspection"]["passed"]
        assert finished["result"]["plan"] == plan
        assert finished["cost"] is None
        state = request("/state")
        version, = (await call("list_versions"))["versions"]
        assert version["task_id"] == work["id"] and version["decision"] == "pending"
        vid = version["id"]
        quality = version["quality"]
        assert quality["passed"] and quality["glb_reopened"] and quality["blend_reopened"]
        assert state["adopted"] is None and len(state["versions"]) == 1
        for key, url in version["files"].items():
            blob = client.get(url).raise_for_status().content
            part = await call("read_asset", version_id=vid, file=key, offset=0)
            assert len(blob) == part["total"] and blob.startswith(base64.b64decode(part["data"]))
            assert hashlib.sha256(blob).hexdigest() == part["sha256"]
            assert client.get(url.replace(p["id"], other["id"])).status_code == 404
        decision = f"/versions/{vid}/adopt"
        request(decision, {"revision": state["revision"] + 1}, status=409)
        request(decision, {"revision": state["revision"]})
        assert request("/state")["adopted"] == vid
        request("/grants/" + grant["id"] + "/revoke", {})
        assert (await mcp.call_tool("project_context", {})).isError
        assert (await mcp.call_tool("read_agent_guide", {})).isError
        info.update(task_id=work["id"], version_id=vid, adopted_in_test=True, source=p["id"],
                    result=finished["result"], files=quality["files"], audit=request("/state")["events"],
                    components=quality["components"], triangles=quality["triangles"])
        (root / "verification.json").write_text(json.dumps(info, ensure_ascii=False, indent=2), "utf8")
        print("验收通过", vid, quality["components"], quality["triangles"], flush=True)
    client.close()


def main():
    cli = argparse.ArgumentParser()
    cli.add_argument("--receive", action="store_true", help="wait for an operator-supplied plan.json in the new test directory")
    args = cli.parse_args()
    root = ROOT / "work" / ("acceptance-" + uuid4().hex[:10])
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
        app = create_app(root, port)
        server = uvicorn.Server(uvicorn.Config(app, access_log=False, proxy_headers=False, log_level="warning"))
        thread = threading.Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
        thread.start()
        try:
            for _ in range(600):
                if server.started:
                    break
                assert thread.is_alive(), "启动失败"
                time.sleep(.1)
            assert server.started
            asyncio.run(verify(port, root, args.receive))
        finally:
            server.should_exit = True
            thread.join(20)


if __name__ == "__main__":
    main()

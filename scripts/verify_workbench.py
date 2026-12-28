"""Exercise a fresh loopback workbench with the official MCP SDK and headless Playwright."""
import argparse
import asyncio
from contextlib import asynccontextmanager
import hashlib
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import threading
import time
from uuid import uuid4

import httpx
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client
import uvicorn

ROOT = Path(__file__).resolve().parents[1]
PORT = 18246
ORIGIN = f"http://127.0.0.1:{PORT}"
UI = {"X-Agent-UI": "1"}


@asynccontextmanager
async def mcp_client(token):
    params = StdioServerParameters(
        command=sys.executable, args=["-B", "-m", "backend.collab.mcp_server"], cwd=ROOT,
        env={"GUJIAN_AGENT_TOKEN": token, "GUJIAN_AGENT_PORT": str(PORT), "PYTHONUTF8": "1"},
    )
    async with stdio_client(params) as streams, ClientSession(*streams) as session:
        await session.initialize()
        names = {t.name for t in (await session.list_tools()).tools}
        assert {"list_workbenches", "control_workbench", "get_workbench_command", "edit_task_draft"} <= names

        async def call(tool, *, denied=None, **fields):
            result = await session.call_tool(tool, fields)
            if denied:
                assert result.isError and f"HTTP {denied}" in result.content[0].text, (tool, denied)
                return
            assert not result.isError, (tool, result.content[0].text[:120])
            return result.structuredContent

        yield call


@asynccontextmanager
async def browser(root):
    """Only pass the temporary pairing code on stdin, never a grant token or command-line secret."""
    node = shutil.which("node")
    if not node:
        raise RuntimeError("请安装 Node.js 并在 frontend 中安装 Playwright 依赖。")
    proc = await asyncio.create_subprocess_exec(
        node, "frontend/tests/workbench-integration.mjs", cwd=ROOT,
        stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
        env={**os.environ, "GUJIAN_AGENT_TEST_ROOT": str(root)},
    )

    async def step(name, **fields):
        proc.stdin.write((json.dumps({"step": name, **fields}) + "\n").encode())
        await proc.stdin.drain()
        line = await asyncio.wait_for(proc.stdout.readline(), 35)
        if not line:
            raise RuntimeError(f"浏览器在 {name} 阶段提前退出")
        result = json.loads(line)
        assert result == {"ok": name}, (name, result)
        print("页面验证", name, flush=True)

    try:
        yield step
    finally:
        proc.stdin.close()
        try:
            await asyncio.wait_for(proc.wait(), 10)
        except TimeoutError:
            proc.kill()
            await proc.wait()
            raise
    assert proc.returncode == 0


def seed(api):
    photo = (ROOT / "frontend/public/examples/qinian/near.jpg").read_bytes()
    pid = hashlib.sha256(photo).hexdigest()
    url = "/api/detail-photos/" + pid
    api.put(url, content=photo, headers={"Content-Type": "image/jpeg"}).raise_for_status()
    for index, name in enumerate(("近景屋檐", "近景斗拱")):
        left = .1 + index * .4
        card = api.post(url + "/regions", json={
            "key": uuid4().hex, "name": name,
            "box": {"left": left, "top": .2, "right": left + .3, "bottom": .7},
        }).raise_for_status().json()
        assert card["number"] == index + 1 and card["photo_id"] == pid
    return pid


async def build_assignment(call, browser_grant):
    assignment, = (await call("list_assignments"))["assignments"]
    tid = assignment["task_id"]
    assert assignment["component"] == "dougong" and assignment["width_m"] == 1.5
    task = await call("get_task", task_id=tid)
    draft = task["draft"]
    assert task["status"] == "waiting" and draft["region"] == 2 and draft["assignee"] == browser_grant
    assert draft["agent"] == "mcp" and draft["inspect"] and draft["kind"] == "model"
    # Deterministic demonstration palette. No outside model or photo transfer.
    palette = [[145, 83, 48], [50, 61, 69], [152, 150, 142]]
    queued = await call("submit_plan", task_id=tid, palette=palette, rationale="联调用木、瓦、石示意色，不代表实测材质。")
    assert queued == {"task_id": tid, "status": "queued"}
    async with asyncio.timeout(160):
        while True:
            task = await call("get_task", task_id=tid)
            if task["status"] == "completed":
                break
            assert task["status"] in ("queued", "running"), (task["status"], task["error"])
            await asyncio.sleep(.6)
    assert task["result"]["plan"]["palette"] == palette and task["result"]["inspection"]["passed"]
    version, = (await call("list_versions"))["versions"]
    assert version["task_id"] == tid and version["decision"] == "pending"
    assert all(version["quality"][flag] for flag in ("passed", "glb_reopened", "blend_reopened", "consistent"))
    return version


async def verify(root, api, model):
    instance = (root / "instance.txt").read_text("ascii")
    info = api.get("/api/agent/instance").raise_for_status().json()
    assert info["integrated"] and info["instance"] == instance and info["port"] == PORT
    assert info["pair_workbench"] and info["workbench_locked"]
    assert api.get("/api/archives").status_code == 401
    pair_file = root / "pair.txt"
    api.post("/api/agent/pair", json={"code": pair_file.read_text("ascii")}).raise_for_status()
    assert api.get("/api/agent/projects").raise_for_status().json() == []
    assert api.get("/api/archives").raise_for_status().json() == []
    pid = seed(api)
    prefix = f"/api/agent/p/{pid}"

    def post(path, body=None):
        return api.post(prefix + path, json=body or {}).raise_for_status().json()

    def grant(label, *scopes):
        return post("/grants", {"label": label, "scopes": ["read", *scopes], "minutes": 5})

    results, version = [], None
    try:
        reader = grant("只读对照")
        async with mcp_client(reader["token"]) as read:
            await read("list_workbenches", denied=403)
        post("/grants/" + reader["id"] + "/revoke")
        limited = grant("页面对照", "workbench")
        full = grant("联调客户端", "workbench", "tasks", "models")
        async with mcp_client(full["token"]) as call, mcp_client(limited["token"]) as restricted, browser(root) as page:
            task = await call("create_task", key="workbench-first", run=False,
                              draft={"title": "联调目标斗拱", "component": "dougong", "region": 2})
            assert task["status"] == "draft"
            await call("create_task", key="workbench-second", run=False, draft={"title": "另一工单"})
            await page("open", project=pid, instance=instance, code=pair_file.read_text("ascii"))

            # Keep the browser's connection monitor open while the real MCP
            # subprocess edits its own draft. A stale second write must fail.
            original = await call("get_task", task_id=task["id"])
            edit = {"task_id": task["id"], "expected_updated": original["updated"],
                    "changes": {"title": "联调目标斗拱 · 檐下复核", "width_m": 1.25}}
            task = await call("edit_task_draft", **edit)
            assert task["status"] == "draft" and task["draft"]["width_m"] == 1.25
            await page("draft_changed")
            await call("edit_task_draft", denied=409, **edit)

            async def pages():
                return (await call("list_workbenches"))["workbenches"]

            assert not await pages(), "手动接管前不应暴露页面"
            await page("allow")
            async with asyncio.timeout(12):
                while not (items := await pages()):
                    await asyncio.sleep(.2)
            item, = items
            sid = item["session_id"]
            assert item["page"] == "desk" and item["region"] == 1
            assert {"focus_region", "show_task", "show_report", "show_advice"} <= set(item["actions"])
            scoped, = (await restricted("list_workbenches"))["workbenches"]
            assert not {"show_task", "show_version"}.intersection(scoped["actions"])
            await restricted("control_workbench", session_id=sid, action="show_task", task_id=task["id"], denied=403)
            await call("control_workbench", session_id=sid, action="focus_region", region=999, denied=404)

            async def control(action, expected="succeeded", **target):
                pending = await call("control_workbench", session_id=sid, action=action, **target)
                assert pending["status"] == "queued" and pending["ok"] is None
                cid = pending["command_id"]
                async with asyncio.timeout(33):
                    while True:
                        receipt = await call("get_workbench_command", command_id=cid)
                        if receipt["status"] not in {"queued", "dispatched"}:
                            break
                        await asyncio.sleep(.2)
                assert receipt["session_id"] == sid and receipt["action"] == action
                assert receipt["status"] == expected and receipt["ok"] is (expected == "succeeded"), receipt
                await restricted("get_workbench_command", command_id=cid, denied=404)
                await page(action if expected == "succeeded" else "failed_report", command_id=cid, **target)
                results.append(receipt)

            await control("focus_region", region=2)
            await control("show_task", task_id=task["id"])
            await control("show_advice")
            await page("interrupt_report")
            await control("show_report", expected="failed")
            await control("show_report")
            await page("lingling", assignee=full["id"] if model else None)
            if model:
                version = await build_assignment(call, full["id"])
                await restricted("control_workbench", session_id=sid, action="show_version",
                                 version_id=version["id"], denied=403)
                await control("show_version", version_id=version["id"])
            await page("stop")
            async with asyncio.timeout(10):
                while await pages():
                    await asyncio.sleep(.2)
            await call("control_workbench", session_id=sid, action="show_report", denied=404)
            post("/grants/" + full["id"] + "/revoke")
            await call("list_workbenches", denied=401)
            await page("finish", model=model)
    finally:
        post("/stop")
    final = api.get(prefix + "/state").raise_for_status().json()
    assert all(g["revoked"] for g in final["grants"])
    assert len(final["tasks"]) == 2 + int(model)
    assert sum(t["status"] == "draft" and not t["attempt"] for t in final["tasks"]) == 2
    assert final["adopted"] is None and len(final["versions"]) == int(model)
    if model:
        assert final["versions"][0]["decision"] == "pending"
    (root / "verification.json").write_text(json.dumps({
        "project": pid, "receipts": results, "grants_revoked": len(final["grants"]),
        "verified_version": version, "no_access_before_consent": True,
        "task_scope_enforced": True, "receipt_owner_enforced": True, "stopped": True,
        "mcp_draft_change_in_browser": True, "stale_edit_blocked": True, "paired_workbench": True,
    }, ensure_ascii=False, indent=2), "utf8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--lingling", action="store_true", help="在同一个测试服务补跑灵灵只读浏览器回归")
    parser.add_argument("--model", action="store_true", help="经灵灵界面真实委派一个本地斗拱模型，核对预览并保留待审阅")
    args = parser.parse_args()
    if not __debug__:
        raise RuntimeError("验证脚本需要启用断言。")
    if not (ROOT / "frontend/dist/index.html").is_file():
        raise RuntimeError("请先构建本副本前端。")
    with socket.socket() as sock:
        if os.name == "nt":
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        sock.bind(("127.0.0.1", PORT))
        work = ROOT / "work"
        if work.resolve() != work:
            raise RuntimeError("work 不能是目录链接。")
        root = work / ("verify-workbench-" + uuid4().hex[:12])
        root.mkdir(parents=True)
        print("独立验收目录", root, flush=True)
        for key in list(os.environ):
            if key.startswith(("MODEL_", "VISION_", "OPENAI_", "ANTHROPIC_", "GUJIAN_AGENT_")):
                del os.environ[key]
        os.environ.update(GAME_DB=str(root / "archive.db"), GUJIAN_ENV_FILE=str(root / ".env"),
                          CODEX_HOME=str(root / "unused-codex"))
        sys.path.insert(0, str(ROOT))
        from backend.collab.server import create_app
        app = create_app(root, PORT, seed=False, worker=args.model, integrated=True, pair_workbench=True)
        server = uvicorn.Server(uvicorn.Config(app, access_log=False, proxy_headers=False, log_level="warning"))
        thread = threading.Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
        thread.start()
        try:
            for _ in range(250):
                if server.started or not thread.is_alive():
                    break
                time.sleep(.1)
            assert server.started, "服务未能启动"
            with httpx.Client(base_url=ORIGIN, headers=UI, trust_env=False, timeout=15) as api:
                asyncio.run(verify(root, api, args.model))
            print("工作台接管和回执验证通过。", flush=True)
            if args.lingling:
                subprocess.run(
                    ["node", "node_modules/@playwright/test/cli.js", "test",
                     "tests/lingling-dispatch.spec.ts", "tests/lingling-hover.spec.ts", "--workers=1"],
                    cwd=ROOT / "frontend", check=True, timeout=90,
                    env={**os.environ, "BASE_URL": ORIGIN, "GUJIAN_TEST_OUTPUT": str(root / "lingling")},
                )
        finally:
            server.should_exit = True
            thread.join(15)
            assert not thread.is_alive(), "服务未能退出"


if __name__ == "__main__":
    main()

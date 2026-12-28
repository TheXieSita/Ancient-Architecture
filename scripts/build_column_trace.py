"""显式重建隔离样本。只核对随包内容用 verify_column_trace.py。
运行 .venv/Scripts/python.exe -I -B -X utf8 scripts/build_column_trace.py --rebuild
需要已校验的本地视觉运行时和 BLENDER_EXE。不会改动 docs 下的任何档案。

An isolated integration test. A new run never reuses a photo database, ledger or output.
MCP streams and HTTPX's ASGI transport stay in memory. Blender and the verified crop
reader are the actual offline binaries. No provider, port, pairing or workbench session.
"""
import asyncio
import base64
from contextlib import asynccontextmanager
import hashlib
import io
import json
import os
from pathlib import Path
import secrets
import shlex
import subprocess
import sys
from unittest.mock import patch
from uuid import uuid4

if __name__ != "__main__" or sys.argv[1:] != ["--rebuild"]:
    sys.exit("只读核验用 scripts/verify_column_trace.py。重新推理和建模时请用 -I -B 并显式传入 --rebuild。")
if not (__debug__ and sys.flags.isolated and sys.dont_write_bytecode):
    sys.exit("请用项目 Python 加 -I -B 运行，并保留断言。")
ROOT = Path(__file__).resolve().parents[1]
binary = Path(os.environ.get("BLENDER_EXE", ""))
if os.name != "nt" or not (binary.is_absolute() and binary.is_file()):
    sys.exit("离线重建需要 Windows 和绝对路径 BLENDER_EXE。可直接运行 scripts/verify_column_trace.py 只读核对。")
if not (ROOT / "work/vision-runtime/bin/llama-mtmd-cli.exe").is_file():
    sys.exit("未找到本机视觉组件。可直接运行 scripts/verify_column_trace.py 只读核对。")
LAB = ROOT / "work/round3/trace-lab"
assert LAB.resolve() == LAB
LAB.mkdir(exist_ok=True, parents=True)
RUN = LAB / ("run-" + uuid4().hex[:8])
RUN.mkdir()
EMPTY = LAB / "empty.env"
if not EMPTY.exists():
    EMPTY.touch(exist_ok=False)
assert EMPTY.resolve() == EMPTY and EMPTY.is_file() and EMPTY.stat().st_size == 0
for key in tuple(os.environ):
    if key.upper() not in {"SYSTEMROOT", "WINDIR", "SYSTEMDRIVE", "BLENDER_EXE", "COMSPEC", "PATHEXT"}:
        del os.environ[key]
os.environ.update(GUJIAN_ENV_FILE=str(EMPTY), GAME_DB=str(RUN / "photos.sqlite3"),
                  GUJIAN_AGENT_ROOT=str(RUN / "agent"), CLIENT_RELEASE_DIR=str(RUN / "releases"),
                  PATH=str(Path(os.environ["SYSTEMROOT"]) / "System32"),
                  HF_HUB_OFFLINE="1", LLAMA_ARG_OFFLINE="1")
for key in ("TEMP", "TMP", "TMPDIR", "HOME", "USERPROFILE", "LOCALAPPDATA", "APPDATA"):
    os.environ[key] = str(RUN)
os.chdir(RUN)
sys.path.insert(0, str(ROOT))


def restrict(event, args):
    if event == "sqlite3.connect":
        assert Path(args[0]).resolve().is_relative_to(RUN)
    if event in {"socket.connect", "socket.bind", "socket.getaddrinfo", "socket.sendto"}:
        # The Windows asyncio event loop builds a private wake-up socketpair.
        frame = sys._getframe(1)
        if frame.f_code.co_name not in {"socketpair", "_fallback_socketpair"}:
            raise PermissionError("network disabled for integration test")
    if event == "subprocess.Popen":
        executable, argv, cwd, _ = args
        if isinstance(argv, str):  # CPython on Windows audits a serialized command line.
            argv = [part.strip('"') for part in shlex.split(argv, posix=False)]
        executable = executable or argv[0]
        assert Path(cwd).resolve().is_relative_to(RUN)
        if Path(executable) == Path(os.environ["BLENDER_EXE"]):
            assert argv[1:] == ["--version"] or "--offline-mode" in argv and "--factory-startup" in argv
        else:
            assert Path(executable) == ROOT / "work/vision-runtime/bin/llama-mtmd-cli.exe" and "--offline" in argv


sys.addaudithook(restrict)
import httpx
from mcp.shared.memory import create_client_server_memory_streams, create_connected_server_and_client_session
from PIL import Image, ImageOps
from backend import crop_reader, crop_runtime, settings, store
from backend.main import app as photos
from backend.collab import dispatch, geometry, local_agent, mcp_server
from backend.collab.contracts import Grant
from backend.collab.ledger import Actor, FILES
from backend.collab.server import archive_guard, create_app

assert settings.ENV_FILE == EMPTY and store.DB == RUN / "photos.sqlite3" and not store.DB.exists()
PORT = 18636  # Test host header only, no listener.
ORIGIN = f"http://127.0.0.1:{PORT}"
PHOTO = ROOT / "frontend/public/examples/qinian/near.jpg"
PID = "cb0560d46e5200cf4547a55b7e807fc0a087561aca372d0edf71b821fc81f8fe"
PIXELS = [1448, 1956, 1600, 2584]
NAME = "祈年殿近景 · 正门左侧红色柱身局部"
MODEL_WIDTH = 1.0  # Normalized teaching scale for the whole mesh, not a column diameter.


def sha(data):
    return hashlib.sha256(data).hexdigest()


gateway = create_app(RUN / "agent", PORT, seed=False, worker=False, legacy=False, integrated=True)
pool = gateway.state.pool
assert pool.db.root == RUN / "agent" and dispatch.worker_sdk_available()


def record(name, value):
    with (RUN / name).open("xb") as stream:
        stream.write(value if isinstance(value, bytes) else
                     json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False).encode("utf-8"))


async def save_region():
    original = PHOTO.read_bytes()
    assert sha(original) == PID
    path = f"/api/detail-photos/{PID}"
    with Image.open(io.BytesIO(original)) as image:
        view = ImageOps.exif_transpose(image)
        width, height = view.size
        expected = view.crop(PIXELS).convert("RGB")
    box = dict(zip(("left", "top", "right", "bottom"),
                   (x / scale for x, scale in zip(PIXELS, (width, height) * 2))))
    try:
        reader = crop_reader.CropReader()  # Verifies the fixed file set and every binary digest.
    except (OSError, ValueError):
        sys.exit("本机视觉组件校验未通过，未运行推理和建模。请改用脚本 verify_column_trace.py 只读核对。")

    @photos.middleware("http")
    async def supply_reader(request, call_next):
        request.state.crop_reader = reader
        return await call_next(request)

    async with httpx.AsyncClient(base_url=ORIGIN, transport=httpx.ASGITransport(app=photos), trust_env=False) as app:
        info = (await app.put(path, content=original, headers={"Content-Type": "image/jpeg"})).raise_for_status().json()
        assert info["photo_id"] == PID and (info["width"], info["height"]) == (width, height)
        assert (await app.get(path + "/original")).raise_for_status().content == original
        selection = dict(key=str(uuid4()), name=NAME, box=box)
        card = (await app.post(path + "/regions", json=selection)).raise_for_status().json()
        assert card["number"] == 1 and card["box"] == box and card["pixels"] == PIXELS
        assert card["photo_id"] == PID and card["status"] == "saved" and card["notes"] is None
        png = (await app.get(card["crop"])).raise_for_status().content
        with Image.open(io.BytesIO(png)) as crop:
            assert crop.size == expected.size and crop.convert("RGB").tobytes() == expected.tobytes()
        record("crop.png", png)
        headers = {"Content-Type": "image/png"}
        quality = (await app.post("/api/detail-photos/capture-quality", content=png, headers=headers)).raise_for_status().json()
        assert quality["local_reader"] and quality["preview_sha256"] == sha(png)
        clean, size = crop_reader.clean_preview(png)
        assert clean == png and size == expected.size
        print(RUN.name, "saved and verified crop, starting local single-crop reading", flush=True)
        original_run = crop_runtime.run_offline

        async def observe_call(images, prompt, label, schema, **kwargs):
            assert images == [("image/png", png)] and json.loads(label)["crop"] == sha(png)
            raw = await original_run(images, prompt, label, schema, **kwargs)
            record("reader-raw.txt", raw.encode("utf-8"))
            return raw

        with patch.object(crop_runtime, "run_offline", observe_call):
            response = await app.post("/api/detail-photos/crop-read", content=png,
                                      headers={**headers, "X-Preview-SHA256": sha(png)})
        reading = response.json()
        if response.is_success:
            assert reading["crop"] == sha(png) and (reading["width"], reading["height"]) == size
        else:
            assert response.status_code in (422, 503, 504)
        assert (await app.get(path + "/regions")).raise_for_status().json() == [card]
        assert (await app.get(path + "/regions/1/survey")).raise_for_status().json() is None
        summary = dict(original=info, credit="Gary Todd, 2008, CC0 1.0", source="frontend/public/examples/retake/SOURCE.md",
                       card=card, crop_sha256=sha(png), pixel_exact=True, capture=quality,
                       reader_status=response.status_code, reader=reading, survey=None,
                       note="临时局部盲读，未写入双角色会勘。仅柱身局部可见，画外柱脚、全高、用料和构造待核。")
        record("photo.json", summary)
        print("local crop reading", response.status_code, "dual-role survey absent", flush=True)
        return summary


# Keep the real MCP schema, gateway guards, queue, workers, palette and Blender checks.
# Replace only the stdio and TCP transports with paired in-process streams.
AsyncClient = httpx.AsyncClient


def gateway_client(**kwargs):
    return AsyncClient(transport=httpx.ASGITransport(app=gateway), **kwargs)


@asynccontextmanager
async def memory_stdio(options):
    assert options.env["GUJIAN_AGENT_TOKEN"] in pool.tickets
    server = mcp_server.create_server()
    async with create_client_server_memory_streams() as (client, channels):
        service = asyncio.create_task(server.run(*channels, server.create_initialization_options()))
        try:
            yield client
        finally:
            service.cancel()
            await asyncio.gather(service, return_exceptions=True)


class MemoryWorker:
    def __init__(self, role):
        self.role = role

    def execute(self, job):
        token = secrets.token_urlsafe(36)
        pool.tickets[token] = (self.role, job)
        try:
            with patch.dict(os.environ, GUJIAN_AGENT_TOKEN=token, GUJIAN_AGENT_WORKER="1"):
                result = asyncio.run(local_agent.run(self.role))
                assert result == dict(task_id=job.tid, role=self.role, accepted=True)
        finally:
            del pool.tickets[token]


async def verify(client, photo):
    tools = {tool.name for tool in (await client.list_tools()).tools}

    async def call(name, **args):
        assert name in tools
        answer = await client.call_tool(name, args)
        if answer.isError:
            raise RuntimeError(name + " " + answer.content[0].text)
        return answer.structuredContent

    context = await call("project_context")
    project, card = context["project"], photo["card"]
    assert project["id"] == PID and project["regions"] == [{k: card[k] for k in ("name", "number", "box")}]
    parts = [dict(region=card["number"], name=NAME, version=0, supported=[], open=["尚未完成初次会勘。"])]
    assert context["archive"]["photo_id"] == PID and context["archive"]["parts"] == parts
    assert context["last_selection"] is None and (await call("list_tasks"))["tasks"] == []
    assert (await call("list_versions"))["versions"] == []
    ref = await call("read_photo", region=card["number"])
    reference = base64.b64decode(ref["data"], validate=True)
    assert sha(reference) == ref["sha256"] and ref["pixels"] == PIXELS
    with Image.open(RUN / "crop.png") as crop:
        check = io.BytesIO()
        crop.convert("RGB").save(check, "JPEG")
        assert reference == check.getvalue()
    draft = dict(title="祈年殿近景柱身 · 参数化示意", kind="model", agent="blender", component="column",
                 region=card["number"], width_m=MODEL_WIDTH, bays=1, optimize=True, inspect=True,
                 notes="总宽 1 米为教学归一化参数，含柱础。仅将局部照片用于取色，柱高、柱础、柱头及细部由模板假设，未经实测。")
    saved = await call("create_task", key=uuid4().hex, run=False, draft=draft)
    tid = saved["id"]
    assert saved["status"] == "draft" and saved["attempt"] == 0 and saved["approval"] is None
    assert all(saved["draft"][k] == v for k, v in draft.items())
    stage = await call("control_task", task_id=tid, action="run")
    assert stage["status"] == "queued"
    print("queued", tid, pool.blender, flush=True)
    pool.thread.start()
    async with asyncio.timeout(375):
        while True:
            await asyncio.sleep(2)
            task = await call("get_task", task_id=tid)
            if task["stage"] != stage["stage"]:
                print(task["status"], task["stage"], flush=True)
            stage = task
            if task["status"] not in {"running", "queued"}:
                break
    assert task["status"] == "completed" and task["attempt"] == 1, (task["status"], task["error"])
    result = task["result"]
    snapshot = {"photo_id": PID, "region": card["number"], "name": NAME, "pixels": PIXELS, "box": card["box"]}
    assert result["evidence"] == snapshot and result["inspection"]["passed"]
    version, = (await call("list_versions"))["versions"]
    vid = version["id"]
    assert vid == result["version_id"] and version["task_id"] == tid
    assert version["params"] == task["draft"] == saved["draft"] and version["decision"] == "pending"
    assert version["number"] == 1
    assert pool.db.path(PID, vid, "reference.jpg").read_bytes() == reference
    quality = version["quality"]
    assert all(quality[k] for k in ("passed", "consistent", "blend_reopened", "glb_reopened"))
    assert quality["params"]["palette"] == result["palette"] == local_agent.palette(ref["data"])
    assert quality["params"]["component"] == "column" and quality["dimensions"][0] == MODEL_WIDTH
    assert quality["glb"]["passed"] and result["inspection"]["triangles"] == quality["triangles"]
    for side in (quality, quality["glb"]):
        assert side["triangles"] > 0 and side["materials"] == side["textures"] > 0
        assert all(side[k] == 0 for k in ("missing_uv", "invalid_uv_faces", "missing_textures", "zero_area_faces"))
    assert all(quality[k] == 0 for k in ("open_edges", "nonmanifold_edges", "loose_vertices", "inconsistent_edges"))
    outputs = {}
    for kind, filename in FILES.items():
        data = bytearray()
        total, digest = None, None
        while total is None or len(data) < total:
            part = await call("read_asset", version_id=vid, file=kind, offset=len(data))
            assert part["offset"] == len(data) and part["data"]
            assert total is None or (total, digest) == (part["total"], part["sha256"])
            total, digest = part["total"], part["sha256"]
            data.extend(base64.b64decode(part["data"], validate=True))
        assert len(data) == total and sha(data) == digest
        outputs[filename] = dict(bytes=total, sha256=digest)
        if kind == "report":
            assert json.loads(data) == quality
        else:
            assert outputs[filename] == quality["files"][filename]
        record(filename, bytes(data))
    assert geometry.validate_source(RUN / "model.glb")["triangles"] == quality["triangles"]
    again = await call("project_context")
    assert again["project"] == project and again["archive"]["parts"] == parts
    return dict(project=project, archive=again["archive"], photo=photo, reference_sha256=sha(reference), task=task,
                version={key: version[key] for key in ("id", "task_id", "number", "decision")},
                quality=quality, outputs=outputs, isolation="In-process MCP + ASGI, offline binaries, fresh test stores.",
                boundary="选区提供配色与追溯。模型未使用局部盲读结论，不是实景重建。双角色会勘未启动，版本未采用。")


async def main():
    photo = await save_region()
    version = subprocess.run([str(binary), "--version"], capture_output=True, check=True, timeout=10,
                             cwd=RUN, env=geometry._env(RUN), creationflags=geometry._FLAGS)
    pool.blender = version.stdout.splitlines()[0].decode("ascii")
    assert pool.blender.startswith("Blender ")
    pool.adapters = {"blender": MemoryWorker("build"), "inspector": MemoryWorker("inspect")}
    owner = Actor(PID)
    grant = pool.db.grant(owner, Grant(label="立柱隔离验证", scopes=["read", "photos", "tasks", "models"], minutes=12))
    try:
        with patch.dict(os.environ, GUJIAN_AGENT_TOKEN=grant["token"], GUJIAN_AGENT_WORKER="0",
                        GUJIAN_AGENT_PORT=str(PORT)), patch.object(httpx, "AsyncClient", gateway_client), \
                patch.object(local_agent, "stdio_client", memory_stdio):
            async with create_connected_server_and_client_session(mcp_server.create_server()) as client:
                report = await verify(client, photo)
    finally:
        pool.close()
        pool.db.stop(owner, grant["id"])
    assert not pool.tickets and not pool.thread.is_alive()
    assert not (pool.db.root / "pair.txt").exists() and not (pool.db.root / "instance.txt").exists()
    assert all(value not in json.dumps(report) for value in (grant["token"], grant["id"], str(RUN)))
    record("trace.json", report)
    print(RUN.relative_to(ROOT), "verified", report["version"], flush=True)
    print("仅供本机核对。原始渲染 PNG 的元数据可能包含临时路径，请勿整体分享运行目录。")


if __name__ == "__main__":
    with archive_guard(pool.db, store.DB, True):
        asyncio.run(main())

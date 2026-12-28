"""Explicit loopback-only, offline council for the fixed teaching scenario."""
import asyncio
from contextlib import asynccontextmanager
from hashlib import sha256
import json
import os
from pathlib import Path
import stat
import subprocess
import tempfile
import time

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, StrictInt

from . import crop_runtime, plan_search
from .council_adapter import CouncilAdapter
from .engine import RuleError
from .http_boundary import local_request
from .settings import visitor_file


MODEL = "Qwen3-VL-2B-Instruct Q4_K_M"
COMMAND = crop_runtime.RUNTIME / "bin/llama-completion.exe"
COMMAND_SHA256 = "cbbca3d2984b416e00911ee808567f64fa8092013ce920d8e5e3ad59cc52c2f8"
# Keep the experiment's limits, sampling and seed. Use a bounded CPU backend in
# the workbench so each new process need not initialize the GPU driver.
OPTIONS = ("--offline", "-cnv", "-st", "--no-warmup", "--simple-io", "--no-display-prompt",
           "--device", "none", "-ngl", "0", "-t", "8", "-c", "8192", "--seed", "42", "--temp", "0", "-n", "880",
           "--color", "off", "--no-perf")
TURN_SECONDS = 44
MAX_BYTES = 16_384


class LocalRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    revision: StrictInt = Field(ge=0)


def service_for(request):
    if (not local_request(request) or getattr(request.state, "public_settings", False)
            or visitor_file.get() is not None):
        return None
    service = getattr(request.state, "local_council", None)
    return service if service is not None and service.ready else None


def check_state(session, revision):
    state = session["state"]
    if session["paused"]:
        raise RuleError("项目已暂停，请先继续。")
    if revision != state["revision"]:
        raise RuleError("局面已更新，请刷新后重新确认。")
    check = plan_search.routes(state)
    if check["status"] == "pending":
        raise RuleError("请先完成局部调查，再让本机模型讨论已知条件。")
    if check["status"] == "finished":
        raise RuleError("已通过教学验收，无需再发起会商。")
    if check["status"] == "blocked":
        reason = f"当前预留还差 {check['gap']} 元。" if check["gap"] else "请核对工期和行动顺序。"
        raise RuleError("规则核算未找到可验收方案。" + reason + "未调用模型。")
    if check["status"] != "ready" or not check["options"]:
        raise RuleError("未能核对候选方案，本次会商未启动。")
    return check["options"]


def _validate_command():
    info = COMMAND.lstat()
    if (COMMAND.resolve() != COMMAND or not stat.S_ISREG(info.st_mode)
            or getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
            or crop_runtime.digest(COMMAND) != COMMAND_SHA256):
        raise ValueError("本机文字组件未通过校验")


def _offline_environment():
    # No provider credentials, network proxies, home-derived model settings or
    # caller-supplied llama.cpp flags reach the command.
    env = {k: v for k, v in os.environ.items() if k.upper() in {
        "SYSTEMROOT", "WINDIR", "TEMP", "TMP", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "PROGRAMDATA"}}
    env.update(HF_HUB_OFFLINE="1", LLAMA_ARG_OFFLINE="1")
    if os.name == "nt":
        env["PATH"] = str(Path(os.environ["SYSTEMROOT"]) / "System32")
    return env


async def _generate(system, prompt, schema):
    """One structured turn. Only the fixed role instruction is placed in argv."""
    with tempfile.TemporaryDirectory(prefix="gujian-school-") as tmp:
        folder = Path(tmp)
        (folder / "prompt.txt").write_text(prompt, encoding="utf-8")
        (folder / "output.json").write_text(json.dumps(schema, ensure_ascii=False), encoding="utf-8")
        argv = [COMMAND, "-m", crop_runtime.MODEL, *OPTIONS, "--json-schema-file", "output.json",
                "-sys", system, "-f", "prompt.txt"]
        with (folder / "reply").open("w+b") as stream:
            process = subprocess.Popen(argv, cwd=folder, env=_offline_environment(),
                                       stdin=subprocess.DEVNULL, stdout=stream, stderr=subprocess.DEVNULL,
                                       creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            deadline = time.monotonic() + TURN_SECONDS
            try:
                while process.poll() is None:
                    if time.monotonic() > deadline:
                        raise RuleError("本机模型单轮超时，已停止。可继续直接比较方案。")
                    await asyncio.sleep(.1)
                if process.returncode:
                    raise RuleError("本机文字模型未完成生成，可继续直接比较方案。")
                stream.seek(0)
                data = stream.read(MAX_BYTES + 1)
                if len(data) > MAX_BYTES:
                    raise RuleError("本机模型输出超出长度限制，已停止。")
                return data.decode("utf8").strip()
            finally:
                if process.poll() is None:
                    process.kill()
                    process.wait(timeout=4)


class LocalCouncil:
    """A verified, shared installation. No session data lives on this object."""

    def __init__(self, lock=None):
        self.lock = lock if lock is not None else asyncio.Lock()
        self.stamp = crop_runtime.verify_installation()
        _validate_command()
        self.ready = True
        self.closing = False
        self.active = None

    def install(self, app):
        original = app.router.lifespan_context

        @asynccontextmanager
        async def lifespan(application):
            # Shut down while the original app still owns its archive lock.
            async with original(application) as state:
                try:
                    yield state
                finally:
                    self.closing = True
                    self.ready = False
                    active = self.active
                    if active is not None:
                        active.cancel()
                        await asyncio.gather(active, return_exceptions=True)

        app.router.lifespan_context = lifespan

        @app.middleware("http")
        async def enable_local_council(request, call_next):
            request.state.local_council = self
            return await call_next(request)

    async def generate(self, system, prompt, schema):
        try:
            _validate_command()
            if not self.ready or crop_runtime.signature()[0] != self.stamp:
                raise ValueError
        except (OSError, ValueError):
            self.ready = False
            raise RuleError("本机组件已变化，会商已关闭。请重启工作台重新校验。") from None
        try:
            return await _generate(system, prompt, schema)
        except (OSError, UnicodeError, subprocess.SubprocessError):
            raise RuleError("本机模型不可用，已停止。可继续直接比较方案。") from None

    def prepare(self, session, revision):
        options = check_state(session, revision)
        if self.lock.locked():
            raise HTTPException(429, "本机模型正忙，待局部盲读或其他会商结束后再试。")
        return LocalRun(self, options)


class LocalRun:
    """One background job. Persist turn receipts, never prompts, paths or unvalidated output."""

    def __init__(self, service, options):
        self.service = service
        self.options = options
        self.receipt = {"model": MODEL, "turns": []}

    def model(self):
        return CouncilAdapter(self.invoke)

    async def invoke(self, meta, system, prompt, schema):
        turn = {**meta, "completed": False}
        self.receipt["turns"].append(turn)
        started = time.monotonic()
        try:
            raw = await self.service.generate(system, prompt, schema)
            turn.update(completed=True, output=sha256(raw.encode("utf8")).hexdigest())
            return raw
        finally:
            turn["seconds"] = round(time.monotonic() - started, 3)

    async def run(self, council):
        # Check again inside the scheduled task. A reader or second session may
        # have claimed the shared slot just after the HTTP request was admitted.
        if self.service.lock.locked():
            raise RuleError("本机模型正忙，本次会商未启动。")
        async with self.service.lock:
            self.service.active = asyncio.current_task()
            try:
                result = await council.run()
            finally:
                self.service.active = None
        for index, plan in enumerate(result["plans"]):
            if index and len(self.options) == 1:
                plan["origin"] = "model"
            else:
                route = next((i for i, row in enumerate(self.options, 1)
                              if row["actions"] == plan["preview"]["action_ids"]), None)
                if route is None or plan["constraint_check"]["result"] != "frontier":
                    raise RuleError("会商候选与当前核算不一致，本次结果未采纳。")
                plan.update(origin="engine", route="R" + str(route))
        result.update(mode="local", label="本机会商 · Qwen3-VL-2B", local_receipt=self.receipt)
        return result

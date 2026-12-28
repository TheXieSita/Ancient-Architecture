"""Local client inventory and the approved, narrowly scoped Codex planning step."""
from collections.abc import Callable
from dataclasses import dataclass
import json
import os
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from time import monotonic
from typing import Annotated

from fastapi import HTTPException
from pydantic import Field

from .contracts import Draft, RGB, Strict


class _Plan(Strict):
    palette: Annotated[list[RGB], Field(min_length=3, max_length=3)]
    rationale: str = Field(min_length=1, max_length=180)


_MODEL = "gpt-6.3-astra"
_INSTRUCTIONS = (
    "Return one JSON object only. Propose a hypothetical traditional Chinese building display palette. "
    "palette must be three sRGB integer triples (0 through 255), in wood, roof tile, stone order. "
    "rationale must be one short Simplified Chinese sentence describing this as conjecture. "
    "Do not use tools, files, external sources or other agents."
)
# A direct, text-only local tool profile. A remote model catalog can re-enable
# code mode and collaboration tools despite --disable flags on their own.
_CATALOG = {"models": [{
    "slug": _MODEL, "display_name": _MODEL, "visibility": "list", "priority": 1,
    "supported_in_api": True, "base_instructions": _INSTRUCTIONS,
    "default_reasoning_level": "ultra",
    "supported_reasoning_levels": [{"effort": v, "description": v} for v in ("max", "ultra")],
    "shell_type": "disabled", "tool_mode": "direct", "node_repl_disabled": True,
    "include_apps_usage_instructions": False, "support_verbosity": False,
    "truncation_policy": {"mode": "tokens", "limit": 2048},
    "experimental_supported_tools": [], "input_modalities": ["text"],
}]}
_DISABLED = (
    "shell_tool unified_exec shell_snapshot apps plugins hooks multi_agent multi_agent_v2 "
    "image_generation view_image browser_use computer_use in_app_browser code_mode "
    "skill_search skill_mcp_dependency_install memories exec_permission_approvals "
    "unbounded_connection_retries goals sleep_tool tool_suggest"
).split()
_OPTIONS = (
    'approval_policy="never"', 'web_search="disabled"', 'mcp_servers={}',
    "features.skip_host_skill_discovery=true", "skills.bundled.enabled=false",
    "skills.include_instructions=false", "project_doc_max_bytes=0", "project_root_markers=[]",
    "include_apps_instructions=false", "include_collaboration_mode_instructions=false",
    "include_environment_context=false", "include_environment_context_time=false",
    "include_permissions_instructions=false", "tools.update_plan.enabled=false",
    "tools.experimental_request_user_input.enabled=false", "check_for_update_on_startup=false",
    "analytics.enabled=false", 'model_reasoning_effort="ultra"', 'model_catalog_json="models.json"',
    # The reserved built-in provider cannot have its retry parameters overridden.
    'model_provider="planner"',
    'model_providers.planner={name="OpenAI",requires_openai_auth=true,'
    'request_max_retries=0,stream_max_retries=0,supports_websockets=false}',
)
_REQUIRED = (
    "--ephemeral", "--ignore-user-config", "--ignore-rules", "--strict-config",
    "--skip-git-repo-check", "--output-schema", "--output-last-message", "--sandbox",
    "--model", "--disable", "--config",
)
_HIDDEN = getattr(subprocess, "CREATE_NO_WINDOW", 0)


@dataclass(frozen=True)
class _Codex:
    detail: str
    executable: str | None = None
    home: Path | None = None


def _env(home: Path) -> dict[str, str]:
    # In particular, no API keys, approval tokens, proxy URLs or parent agent variables.
    env = {key: os.environ[key] for key in (
        "SystemRoot", "WINDIR", "TEMP", "TMP", "USERPROFILE", "HOME", "LOCALAPPDATA", "APPDATA"
    ) if key in os.environ}
    env["CODEX_HOME"] = str(home)
    return env


def _probe(exe: str, home: Path, cwd: str, *args: str) -> str:
    result = subprocess.run(
        [exe, *args], cwd=cwd, env=_env(home), stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=3, creationflags=_HIDDEN,
    )
    return result.stdout.decode("utf-8", "replace") if result.returncode == 0 else ""


def _has_global_instructions(home: Path) -> bool:
    # project_doc_max_bytes=0 does not suppress the independent global instructions.
    # Only inspect directory entries. Do not read, copy, link or edit any user file.
    for name in ("AGENTS.override.md", "AGENTS.md"):
        try:
            (home / name).lstat()
        except FileNotFoundError:
            continue
        return True
    return False


# 每个执行器只登记已在隔离环境验证不会请求工具的精确版本，新增版本须重跑回环测试。
VERIFIED_CLI = {"codex": frozenset({"codex-cli 0.166.0"})}


def _codex() -> _Codex:
    exe = shutil.which("codex.exe" if os.name == "nt" else "codex")
    if not exe or not Path(exe).is_absolute() or Path(exe).parent == Path.cwd():
        return _Codex("未在 PATH 检出独立 Codex 可执行文件")
    try:
        home = Path(os.getenv("GUJIAN_CODEX_HOME") or os.getenv("CODEX_HOME") or Path.home() / ".codex")
        if not home.is_absolute() or not home.is_dir():
            return _Codex("已安装，尚未配置本机登录目录")
        with TemporaryDirectory(prefix="gj-probe-") as cwd:
            version = _probe(exe, home, cwd, "--version")
            help_text = _probe(exe, home, cwd, "exec", "--help")
            login = _probe(exe, home, cwd, "login", "status")
        if "Logged in using ChatGPT" not in login.splitlines():
            return _Codex("已安装，未确认 ChatGPT 登录，不使用 API 密钥")
        if not all(flag in help_text for flag in (*_REQUIRED, "read-only")):
            return _Codex("本机已登录，CLI 缺少所需的隔离或结构化输出选项")
        if _has_global_instructions(home):
            return _Codex("本机已登录，检测到全局指令，已阻止外发。需独立的 Codex 登录目录")
        # Tool exposure varies across CLI versions even under identical feature flags.
        if version.strip() not in VERIFIED_CLI["codex"]:
            return _Codex("本机已登录，该 CLI 版本尚未通过无工具请求验证")
        return _Codex("本机已登录，可申请一次规划。云端连通性、模型权限及额度未验证", exe, home)
    except (OSError, ValueError, subprocess.SubprocessError):
        return _Codex("客户端探测失败或超时，暂不可调度")


def _desktop(product: str, key: str) -> Path | None:
    if os.name != "nt":
        return None
    import winreg

    roots = [Path(os.environ["LOCALAPPDATA"]) / "Programs" / product] if "LOCALAPPDATA" in os.environ else []
    for hive in (winreg.HKEY_CURRENT_USER, winreg.HKEY_LOCAL_MACHINE):
        try:
            with winreg.OpenKey(hive, "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\" + key) as reg:
                icon = winreg.QueryValueEx(reg, "DisplayIcon")[0]
                if isinstance(icon, str):
                    roots.append(Path(icon.split(",")[0].strip('"')).parent)
        except OSError:
            pass
    return next((root for root in roots if root.is_absolute() and (root / (product + ".exe")).is_file()), None)


def discover() -> list[dict]:
    """Only Codex is probed actively. A matching command name does not grant a capability."""
    codex = _codex()
    ag = _desktop("Antigravity", "121a0be4-63bd-531e-acf8-fc3924c7e984")
    dsh = _desktop("DeepSeek Harness", "1bf39983-50d0-5fe0-9ef4-cece76f67c5e")
    result = [
        dict(id="codex", name="Codex CLI", available=bool(codex.executable), detail=codex.detail,
             capabilities=["需本人审批", "构件配色"] if codex.executable else []),
        dict(id="antigravity", name="Antigravity 桌面版", available=False, capabilities=[],
             detail="检测到桌面程序，未接入调度" if ag else "常见安装位置未检出桌面程序"),
    ]
    for ident, label in (
        ("agy", "Antigravity CLI"), ("gemini", "Gemini CLI"), ("claude", "Claude Code"),
        ("deepseek", "DeepSeek"), ("dsh", "DeepSeek Harness"), ("tripo", "Tripo"),
    ):
        on_path = bool(shutil.which(ident))
        detail = f"检测到 {ident} 命令，身份与权限未验证" if on_path else f"PATH 未检出 {ident}"
        if ident == "dsh" and dsh:
            detail = "已安装桌面版" + ("，检测到 dsh 命令" if on_path else "")
            if (dsh / "resources/runtime/cli/bin/dsh.cmd").is_file():
                detail += "，含内置 dsh.cmd"
        if ident in {"deepseek", "tripo"}:
            detail += "，未检查 API 凭证"
        result.append(dict(id=ident, name=label, available=False, capabilities=[], detail=detail + "，未接入调度"))
    return result


def _command(exe: str) -> list[str]:
    args = [exe, "--no-daemon", "exec", "--ephemeral", "--ignore-user-config", "--ignore-rules",
            "--strict-config", "--skip-git-repo-check", "--sandbox", "read-only", "--model", _MODEL,
            "--output-schema", "schema.json", "--output-last-message", "answer.json"]
    for name in _DISABLED:
        args.extend(["--disable", name])
    for setting in _OPTIONS:
        args.extend(["-c", setting])
    return [*args, "-"]


def plan(draft: Draft, cancelled: Callable[[], bool]) -> dict:
    """Execute once after the dispatcher's project-specific approval check."""
    deadline = monotonic() + 120

    def guard():
        if cancelled():
            raise HTTPException(409, "规划已中止")
        if monotonic() >= deadline:
            raise HTTPException(504, "Codex 规划超时，未自动重试")

    guard()
    if draft.agent != "codex" or draft.kind != "model" or draft.component not in {"hall", "dougong", "column"}:
        raise HTTPException(409, "仅允许对参数化构件申请 Codex 配色")
    client = _codex()
    if not client.executable or not client.home:
        raise HTTPException(409, client.detail)
    try:
        payload = json.dumps({"component": draft.component, "width_m": draft.width_m,
                              "bays": draft.bays}, allow_nan=False).encode()
        with TemporaryDirectory(prefix="gj-plan-") as temp:
            cwd = Path(temp)
            (cwd / "models.json").write_text(json.dumps(_CATALOG), encoding="utf-8")
            (cwd / "schema.json").write_text(json.dumps(_Plan.model_json_schema()), encoding="utf-8")
            guard()
            if _has_global_instructions(client.home):
                raise HTTPException(409, "检测到全局指令，已阻止外发")
            with subprocess.Popen(_command(client.executable), cwd=cwd, env=_env(client.home),
                                  stdin=subprocess.PIPE, stdout=subprocess.DEVNULL,
                                  stderr=subprocess.DEVNULL, creationflags=_HIDDEN) as proc:
                try:
                    guard()
                    proc.stdin.write(payload)
                    proc.stdin.close()
                    while proc.poll() is None:
                        guard()
                        try:
                            proc.wait(timeout=.2)
                        except subprocess.TimeoutExpired:
                            pass
                    guard()
                    if proc.returncode:
                        raise HTTPException(502, "Codex 规划未完成，未自动重试")
                finally:
                    if proc.poll() is None:
                        proc.kill()
                        proc.wait(timeout=3)
            with (cwd / "answer.json").open("rb") as answer:
                data = answer.read(4097)
            if len(data) > 4096:
                raise ValueError
            return _Plan.model_validate_json(data).model_dump()
    except (OSError, ValueError, subprocess.SubprocessError):
        raise HTTPException(502, "Codex 进程或配色结果校验失败，未自动重试") from None

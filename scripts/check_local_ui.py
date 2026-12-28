"""Run built-workbench Playwright suites in throwaway, loopback-only workspaces."""
from __future__ import annotations

import argparse
from contextlib import contextmanager
from http.client import HTTPConnection, HTTPException
import json
import os
from pathlib import Path
import re
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
FRONT = ROOT / "frontend"
DIST = FRONT / "dist"
DEFAULT_GROUPS = ("center", "bridge", "ui")
# Some files mix synthetic fixtures with tests that require an existing
# archive or externally supplied photographs. Only opt in reviewed titles.
DESK_SPECS = ("shell-review", "archive-polish", "desk-settings", "page-motion", "photo-effects", "reading-desk", "survey-focus")
DESK_TITLES = {
    "case-detail": "报告进入回放，意见定位、补图独立选区、缺失状态与刷新",
    "case-retake": ("retake-(?:clear|blur) 回放保留历史、两组选区及质量限制，刷新不调用模型"
                    "|证据不足定位并针对该意见保存请求（界面隔离测试）"),
    "photo": "首页预览原图，主动观察后显示三项结果，更换文件清除旧记录",
    "regions": "[横竖]图框选、逐像素裁剪、缩放与回点高亮",
}
GROUPS = {
    "center": "agent-center",
    "bridge": "agent-ui-bridge",
    "ui": "opening|qinian-guided|hall|viewer-lifecycle|game|lingling.*|report-export",
    "desk": "|".join((*DESK_SPECS, *DESK_TITLES)),
    "media": "atmosphere|studio|workbench-ui",
    "delivery": "delivery",
    "replay": "showcase-replay",
    "evidence": "evidence-lineage",
    "field": "capture-check|field-sheet|locator|case-position",
}
# The same local-only questions are exercised by scripts/evaluate-lingling.py.
MANUAL = {
    "如何连接 Agent 协作中心？": "本机配对",
    "如何撤销授权？": "撤销",
    "怎么给外部助手授权？": "新建授权",
    "MCP 是什么？": "结构化工具",
    "在哪里开启本页接管？": "允许本页接管",
    "没装 Blender 能做什么？": "独立质检",
    "修缮建议怎么派单？": "草稿",
}
LOOPBACK = "127.0.0.1"
WINDOWS = os.name == "nt"


def environment(folder: Path, port: int, sink: int) -> dict[str, str]:
    # Do not pass through provider keys, proxies, npm credentials, Python/Node startup
    # hooks, remote Playwright endpoints, or the user's Agent and browser settings.
    allowed = {
        "PATH", "PATHEXT", "SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "COMSPEC",
        "PROGRAMFILES", "PROGRAMFILES(X86)", "PROGRAMW6432", "LANG", "LC_ALL",
        "BLENDER_EXE", "PLAYWRIGHT_BROWSERS_PATH",
    }
    env = {k: v for k, v in os.environ.items() if k.upper() in allowed}
    home = folder / "home"
    home.mkdir(mode=0o700)
    # Keep Edge's local, roaming and temporary roots distinct. Its test profile
    # must be outside the default browser-data tree, even for a throwaway user.
    temporary = folder / "temporary"
    roaming = home / "AppData/Roaming"
    local = home / "AppData/Local"
    for path in (temporary, roaming, local):
        path.mkdir(parents=True, mode=0o700)
    env.update(HOME=str(home), USERPROFILE=str(home), APPDATA=str(roaming),
               LOCALAPPDATA=str(local), TEMP=str(temporary), TMP=str(temporary), TMPDIR=str(temporary))
    ledger = folder / "work" / "test-center"
    ledger.parent.mkdir()
    url = f"http://{LOOPBACK}:{port}"
    env.update(
        GAME_DB=str(ledger) + ".db", GUJIAN_AGENT_ROOT=str(ledger),
        GUJIAN_AGENT_TEST_ROOT=str(ledger), GUJIAN_E2E_ISOLATED="1",
        GUJIAN_ENV_FILE=str(home / "empty.env"), CLIENT_RELEASE_DIR=str(home / "releases"),
        GUJIAN_CODEX_HOME=str(home / "unconfigured"), PYTHONUTF8="1",
        GUJIAN_TEST_OUTPUT=str(folder / "results"), BASE_URL=url, CASE_URL=url,
        GUJIAN_UI_SINK=f"http://{LOOPBACK}:{sink}",
        # Otherwise Playwright adds <-loopback> and ignores our local proxy bypass.
        PLAYWRIGHT_DISABLE_FORCED_CHROMIUM_PROXIED_LOOPBACK="1",
        NPM_CONFIG_USERCONFIG=str(home / "empty.npmrc"), NPM_CONFIG_OFFLINE="true",
        NPM_CONFIG_UPDATE_NOTIFIER="false", NPM_CONFIG_AUDIT="false",
        NPM_CONFIG_FUND="false", NPM_CONFIG_CACHE=str(home / "npm-cache"),
    )
    if os.environ.get("GUJIAN_BROWSER") == "headless-shell":
        env["GUJIAN_BROWSER"] = "headless-shell"
        if "PLAYWRIGHT_BROWSERS_PATH" not in env:
            if WINDOWS:
                cache = Path(os.environ["LOCALAPPDATA"])
            elif sys.platform == "darwin":
                cache = Path.home() / "Library/Caches"
            else:
                cache = Path(os.getenv("XDG_CACHE_HOME", Path.home() / ".cache"))
            env["PLAYWRIGHT_BROWSERS_PATH"] = str(cache / "ms-playwright")
    return env


def prepare(folder: Path, group: str) -> tuple[Path, set[str]]:
    # Some existing specs use ../work for screenshots and for their sandbox
    # checks. Give each suite its own cwd *and* its own sibling work directory.
    cwd = folder / "frontend"
    samples = cwd / "public/examples"
    (samples / "qinian").mkdir(parents=True)
    files = ["qinian/near.jpg", "qinian/wide.jpg"]
    if group == "ui":
        files.extend("song-hall" + variant + suffix for variant in ("", "-mobile", "-ultra")
                     for suffix in (".glb", "-case.json"))
    elif group == "media":
        files.append("song-hall.glb")
    for filename in files:
        shutil.copyfile(DIST / "examples" / filename, samples / filename)

    spec = rf"(?:{GROUPS[group]})\.spec\.ts"
    expected = {p.name for p in (FRONT / "tests").glob("*.spec.ts") if re.fullmatch(spec, p.name)}
    if not expected or (group == "ui" and "lingling.spec.ts" not in expected):
        raise RuntimeError("缺少浏览器用例，请检查 frontend/tests")
    if group not in DEFAULT_GROUPS and expected != {s + ".spec.ts" for s in GROUPS[group].split("|")}:
        raise RuntimeError(f"扩展组 {group} 的测试文件不完整")
    # npm runs at the isolated package root. The real config, tests and modules
    # still come from this checkout. No package installation or npx fallback.
    source = "../../../../frontend"
    if (cwd / source).resolve() != FRONT:
        raise RuntimeError("临时工作目录层级不符合预期")
    pkg = {"private": True, "type": "module", "scripts": {
        "test": f"node {source}/node_modules/@playwright/test/cli.js test --workers=1",
    }}
    (cwd / "package.json").write_text(json.dumps(pkg), encoding="utf-8")
    grep = ""
    if group == "desk":
        # Playwright joins the spec filename and the test title with a space.
        patterns = [rf"(?:{'|'.join(DESK_SPECS)})\.spec\.ts "]
        patterns.extend(rf"{name}\.spec\.ts (?:{titles})$" for name, titles in DESK_TITLES.items())
        grep = "  grep: new RegExp(" + json.dumps(r"(?:^| )(?:" + "|".join(patterns) + ")", ensure_ascii=False) + "),\n"
    bypass = "127.0.0.1,127.0.0.2" if group == "replay" else LOOPBACK
    config = (
        f"import base from '{source}/playwright.config.ts';\n"
        f"const proxy = {{server:process.env.GUJIAN_UI_SINK, bypass:'{bypass}'}};\n"
        "export default { ...base,\n"
        f"  testDir: '{source}/tests', testMatch: /[\\\\/]{spec}$/,\n"
        f"{grep}"
        "  use: { ...base.use, proxy },\n"
        "};\n"
    )
    (cwd / "playwright.config.ts").write_text(config, encoding="utf-8")
    return cwd, expected


def request(port: int, path: str, payload=None, *, status=200) -> bytes:
    # A direct HTTPConnection never uses the host's proxies or follows redirects.
    client = HTTPConnection(LOOPBACK, port, timeout=5)
    try:
        body = json.dumps(payload).encode() if payload is not None else None
        client.request("POST" if body else "GET", path, body, {"Content-Type": "application/json"})
        response = client.getresponse()
        if response.status != status:
            raise RuntimeError(f"{path} 应返回 {status}，实际 {response.status}")
        return response.read()
    finally:
        client.close()


def smoke(port: int, photo: str | None = None):
    for path in ("/", "/?agents=1", "/?story=qinian", "/?viewer=sample", "/?scene=tingyu"):
        html = request(port, path)
        if b'id="root"' not in html or b"gujian-agent-ui" not in html:
            raise RuntimeError(f"未载入完整工作台 {path}")
    request(port, "/api/agent/projects", status=401)
    archives = json.loads(request(port, "/api/archives"))
    if [a.get("id") for a in archives] != ([photo] if photo else []):
        raise RuntimeError("隔离库出现预期外的档案")
    if photo and [r.get("followups") for r in archives[0]["regions"]] != [2]:
        raise RuntimeError("临时档案两轮补拍未保存")
    for question, keyword in MANUAL.items():
        payload = {"history": [{"role": "user", "content": question}], "scene": ""}
        result = json.loads(request(port, "/api/lingling/knowledge", payload))
        if keyword not in result["answer"] or not result["sources"]:
            raise RuntimeError(f"手册未提供带出处的回答 {question}")
    state = "隔离三版档案" if photo else "隔离空库"
    print(f"已核对 5 个入口、{state}、未配对 401 和 {len(MANUAL)} 道只读手册题", flush=True)


def stop(proc: subprocess.Popen):
    if proc.poll() is not None:
        return
    try:
        if WINDOWS:
            proc.send_signal(signal.CTRL_BREAK_EVENT)
        else:
            proc.terminate()
        proc.wait(timeout=12)
    except (OSError, subprocess.TimeoutExpired):
        if proc.poll() is None:
            proc.kill()
            proc.wait(timeout=10)


@contextmanager
def server(folder: Path, env: dict[str, str], port: int):
    root = Path(env["GUJIAN_AGENT_TEST_ROOT"])
    marker = root / "instance.txt"
    flags = subprocess.CREATE_NEW_PROCESS_GROUP if WINDOWS else 0
    cmd = [sys.executable, "-B", "-s", "-m", "backend.local_server", "--port", str(port), "--root", str(root)]
    if env.get("GUJIAN_TEST_LOCAL_READER") == "1":
        cmd.append("--local-crop-reader")
    if env.get("GUJIAN_TEST_LOCAL_COUNCIL") == "1":
        cmd.append("--local-council")
    with (folder / "server.log").open("xb") as log:
        proc = subprocess.Popen(cmd, cwd=ROOT, env=env, stdin=subprocess.DEVNULL,
                                stdout=log, stderr=subprocess.STDOUT, creationflags=flags)
        try:
            deadline = time.monotonic() + 45
            while proc.poll() is None and time.monotonic() < deadline:
                if marker.is_file():
                    try:
                        info = json.loads(request(port, "/api/agent/instance"))
                    except (OSError, HTTPException):
                        time.sleep(.2)
                        continue
                    if (not info.get("integrated") or info.get("port") != port
                            or info.get("instance") != marker.read_text("ascii").strip()):
                        raise RuntimeError("服务与本次实例不匹配，停止测试")
                    yield
                    if proc.poll() is not None:
                        raise RuntimeError("本次隔离服务意外退出")
                    return
                time.sleep(.2)
            raise RuntimeError(f"隔离服务启动失败，请检查 {folder / 'server.log'}")
        finally:
            stop(proc)


def run_group(base: Path, group: str, npm: str, check_only: bool, local_reader=False):
    folder = base / group
    folder.mkdir()
    cwd, expected = prepare(folder, group)
    # A bound, non-listening endpoint is a dead-end proxy for non-local browser requests.
    with socket.socket() as sink, socket.socket() as candidate:
        sink.bind((LOOPBACK, 0))
        candidate.bind((LOOPBACK, 0))
        port = candidate.getsockname()[1]
        env = environment(folder, port, sink.getsockname()[1])
        if local_reader and group == "field":
            env["GUJIAN_TEST_LOCAL_READER"] = "1"
        if group == "desk":
            env["REPAIR_QA_URL"] = env["BASE_URL"]
        elif group == "media":
            env["GUJIAN_ISOLATED"] = "1"
        elif group == "evidence" and not check_only:
            seeded = subprocess.run([sys.executable, "-B", "-s", "-m", "backend.tests.seed_lineage"],
                                    cwd=ROOT, env=env, check=True, stdin=subprocess.DEVNULL,
                                    stdout=subprocess.PIPE, encoding="utf-8")
            photo = seeded.stdout.strip()
            if not re.fullmatch("[a-f0-9]{64}", photo):
                raise RuntimeError("临时照片标识无效")
            env["GUJIAN_LINEAGE_PHOTO"] = photo
        elif group == "replay" and not check_only:
            standalone = folder / "offline-replay.html"
            subprocess.run([sys.executable, "-B", ROOT / "scripts/package_replay.py", "--output", standalone],
                           cwd=folder, env=env, check=True, stdin=subprocess.DEVNULL)
            env["OFFLINE_REPLAY"] = str(standalone)
        candidate.close()  # the child will bind exclusively and prove its identity before any test
        print(f"\n[{group}] {env['BASE_URL']}  {folder}", flush=True)
        with server(folder, env, port):
            smoke(port, env.get("GUJIAN_LINEAGE_PHOTO"))
            command = [npm, "test", "--", "--list"] if check_only else [npm, "test"]
            with (folder / "playwright.log").open("x", encoding="utf-8") as output:
                with subprocess.Popen(command, cwd=cwd, env=env, stdin=subprocess.DEVNULL,
                                      stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                      text=True, encoding="utf-8", errors="replace") as runner:
                    for line in runner.stdout:
                        output.write(line)
                        output.flush()
                        if not check_only or "Total:" in line:
                            print(line, end="", flush=True)
                        if check_only:
                            expected.difference_update([name for name in expected if name + ":" in line])
                    if runner.wait():
                        raise RuntimeError(f"Playwright 未通过，请检查 {output.name}")
            if check_only and expected:
                raise RuntimeError("以下用例文件未被发现 " + ", ".join(sorted(expected)))


def main():
    cli = argparse.ArgumentParser(description="使用已构建的 frontend/dist 和独立测试库验证工作台")
    selection = cli.add_mutually_exclusive_group()
    selection.add_argument("--group", action="append", choices=tuple(GROUPS),
                           help="可重复指定。默认只运行 center、bridge 和 ui")
    selection.add_argument("--extended", action="store_true", help="运行默认三组以及 desk、media、delivery、replay、evidence、field")
    cli.add_argument("--smoke", action="store_true", help="只核验只读入口、手册和用例发现，不运行浏览器用例")
    cli.add_argument("--local-reader", action="store_true", help="field 组另用本机模型实际盲读一张公开选区")
    args = cli.parse_args()
    if args.local_reader and (args.smoke or not (args.extended or "field" in (args.group or []))):
        cli.error("--local-reader 只用于 --group field 或 --extended 实测")
    npm = shutil.which("npm.cmd" if WINDOWS else "npm")
    if not npm or not (FRONT / "node_modules/@playwright/test/cli.js").is_file():
        cli.error("请先安装 Node.js、npm 和 frontend 的锁定依赖")
    if not (DIST / "index.html").is_file():
        cli.error("缺少前端构建，请先运行 npm --prefix frontend run build")
    work = ROOT / "work"
    work.mkdir(exist_ok=True)
    if work.resolve() != work:
        cli.error("隔离测试的 work 目录不能是链接")
    base = Path(tempfile.mkdtemp(prefix="ui-", dir=work))
    print(f"本次运行目录 {base}", flush=True)
    failed = []
    groups = GROUPS if args.extended else args.group or DEFAULT_GROUPS
    for group in dict.fromkeys(groups):
        try:
            run_group(base, group, npm, args.smoke, args.local_reader)
        except (RuntimeError, OSError, HTTPException, ValueError, subprocess.SubprocessError) as exc:
            print(f"[{group}] {exc}", file=sys.stderr, flush=True)
            failed.append(group)
    if failed:
        print("未通过 " + ", ".join(failed), file=sys.stderr)
        return 1
    print("只读入口及用例发现通过，未执行浏览器用例。" if args.smoke else "所选浏览器回归组全部通过。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

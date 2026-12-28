"""Start only this checkout's local service, or pair to its existing listener."""
import argparse
import http.client
import json
from pathlib import Path
import secrets
import subprocess
import sys
import time
if __package__:
    from .browser_handoff import open_paired
else:
    from browser_handoff import open_paired

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "work" / "agent-center"
PORT = 8000
URL = f"http://127.0.0.1:{PORT}/?agents=1"


def running():
    conn = http.client.HTTPConnection("127.0.0.1", PORT, timeout=3)
    try:
        conn.request("GET", "/api/agent/instance")
        response = conn.getresponse()
        if response.status == 200 and (DATA / "instance.txt").is_file():
            state = json.loads(response.read(512))
            if not isinstance(state, dict):
                raise SystemExit("8000 端口没有返回当前工作台信息。")
            ident = state.get("instance", "")
            if (state.get("integrated") is True and state.get("port") == PORT
                    and isinstance(ident, str) and ident.isascii() and ident
                    and secrets.compare_digest(ident, (DATA / "instance.txt").read_text("ascii"))):
                return True
        raise SystemExit("8000 端口被其他服务占用，未停止任何进程，也未打开带码链接。")
    except ConnectionRefusedError:
        return False
    except (OSError, ValueError, http.client.HTTPException) as exc:
        raise SystemExit("无法核对 8000 端口的工作台，未打开带码链接。") from exc
    finally:
        conn.close()


def main():
    cli = argparse.ArgumentParser()
    mode = cli.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true", help="Check for this checkout's running service.")
    mode.add_argument("--start", action="store_true", help="Start the local service without opening a browser.")
    mode.add_argument("--home", action="store_true", help="Open the photo workbench after pairing.")
    cli.add_argument("--progress", action="store_true", help="Emit non-sensitive launch milestones to the desktop window.")
    args = cli.parse_args()
    def report(stage):
        if args.progress:
            print(stage, flush=True)

    index = ROOT / "frontend/dist/index.html"
    if not index.is_file() or "gujian-agent-ui" not in index.read_text("utf-8"):
        raise SystemExit("缺少新版前端产物，请按 docs/agent-center.md 构建前端。")
    report("check")
    if not running():
        if args.check:
            raise SystemExit("本机服务未启动。")
        report("start")
        DATA.mkdir(exist_ok=True, parents=True)
        with (DATA / "server.log").open("ab") as log:
            proc = subprocess.Popen([sys.executable, "-B", "-m", "backend.local_server"], cwd=ROOT,
                                    stdin=subprocess.DEVNULL, stdout=log, stderr=log,
                                    creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        for _ in range(100):
            if proc.poll() is not None:
                break
            if running():
                break
            time.sleep(.4)
        if not running():
            raise SystemExit("启动失败，请查看 work/agent-center/server.log。")
    report("ready")
    if not (args.check or args.start):
        target = URL + ("&home=1" if args.home else "")
        report("open")
        if not open_paired(target, DATA):
            raise SystemExit("浏览器未打开，请手动访问 " + URL + " 并使用 work/agent-center/pair.txt 配对。")
    print("本机协作中心已就绪", URL)


if __name__ == "__main__":
    main()

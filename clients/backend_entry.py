"""Desktop service, fixed local workers and the stdio MCP gateway, in one executable."""
import argparse
import asyncio
import json
import os
from pathlib import Path
import re
import secrets
import socket
import sys
import threading


def install_desktop_guard(app, port, token):
    """Only the window gets the desktop credential. MCP is checked by its own grant."""
    from fastapi.responses import JSONResponse
    from backend.http_boundary import protect
    from backend.collab.identity import challenge

    if not token or not token.isascii():
        raise RuntimeError("缺少客户端本地访问令牌")
    host = f"127.0.0.1:{port}"

    @app.middleware("http")
    async def local_only(request, call_next):
        headers = request.headers
        supplied = headers.get("x-gujian-local", "")
        tool = (request.method == "POST"
                and re.fullmatch(r"/api/agent/tool/[a-z_]+", request.scope["path"])
                and not headers.get("origin") and headers.get("authorization", "").startswith("Bearer "))
        if (not request.client or request.client.host != "127.0.0.1"
                or headers.get("host") != host
                or headers.get("origin") not in (None, "http://" + host)
                or (not tool and not challenge(request) and not (supplied.isascii() and secrets.compare_digest(supplied, token)))):
            return protect(JSONResponse({"detail": "请从桌面客户端打开本地服务"}, status_code=403), request.scope["path"])
        # A scoped bearer token never grants access to the browser or the old workbench.
        return await call_next(request)


def serve(data, watch_parent=False):
    token = os.environ.pop("GUJIAN_LOCAL_TOKEN", "")
    if not token or not token.isascii():
        raise RuntimeError("缺少客户端本地访问令牌")
    data = data.resolve()
    data.mkdir(parents=True, exist_ok=True)
    os.environ["GAME_DB"] = str(data / "game.db")
    os.environ["GUJIAN_ENV_FILE"] = str(data / ".env")
    os.environ["CLIENT_RELEASE_DIR"] = str(data / "releases")
    from backend.collab.server import create_app
    import uvicorn

    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        if os.name == "nt":
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
        app = create_app(data / "agent-center", port, integrated=True, seed=False)
        install_desktop_guard(app, port, token)
        server = uvicorn.Server(uvicorn.Config(
            app, host="127.0.0.1", port=port, log_level="warning", access_log=False, proxy_headers=False,
        ))
        if watch_parent:
            def on_close():
                # Closing the dedicated stdin pipe also handles an unexpected Electron exit.
                try:
                    os.read(0, 1)
                except OSError:
                    pass
                app.state.pool.shutdown.set()
                server.should_exit = True

            threading.Thread(target=on_close, name="desktop-lifetime", daemon=True).start()
        print("GUJIAN_READY " + str(port), flush=True)
        server.run(sockets=[sock])
        if not server.started:
            raise SystemExit(1)


def main():
    if not getattr(sys, "frozen", False):
        sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    parser = argparse.ArgumentParser(allow_abbrev=False)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--data", type=Path)
    mode.add_argument("--worker", choices=("build", "inspect"))
    mode.add_argument("--mcp", action="store_true")
    parser.add_argument("--watch-parent", action="store_true")
    args = parser.parse_args()
    if args.data is not None:
        serve(args.data, args.watch_parent)
        return
    if args.watch_parent:
        parser.error("--watch-parent requires --data")
    os.environ.pop("GUJIAN_LOCAL_TOKEN", None)
    if not os.environ.get("GUJIAN_AGENT_PORT"):
        parser.error("请使用桌面协作中心提示的 GUJIAN_AGENT_PORT")
    if args.worker:
        if os.environ.get("GUJIAN_AGENT_WORKER") != "1":
            parser.error("需要本次工单的执行授权")
        from backend.collab.local_agent import run
        print(json.dumps(asyncio.run(run(args.worker))), flush=True)
    else:
        from backend.collab.mcp_server import main as stdio_main
        asyncio.run(stdio_main())


if __name__ == "__main__":
    import multiprocessing
    multiprocessing.freeze_support()
    main()

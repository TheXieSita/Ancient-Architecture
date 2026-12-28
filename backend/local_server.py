"""Browser-only local workbench with a paired Agent Center.

Reserve the loopback port before importing the workbench. The legacy job
recovery code must run only in the process that actually owns that service.
"""
import argparse
import os
from pathlib import Path
import socket

import uvicorn

from .collab.server import ROOT, create_app


def main():
    cli = argparse.ArgumentParser()
    cli.add_argument("--port", type=int, default=8000)
    cli.add_argument("--root", type=Path, default=ROOT / "work/agent-center",
                     help="Local queue and artifacts. The photo DB still follows GAME_DB.")
    cli.add_argument("--pair-workbench", action="store_true",
                     help="Require the same paired local browser session for the workbench API.")
    cli.add_argument("--local-crop-reader", action="store_true",
                     help="Enable optional, verified offline single-crop inference on this local session.")
    cli.add_argument("--local-council", action="store_true",
                     help="Enable verified offline text inference for the school exercise only.")
    args = cli.parse_args()
    if not 1 <= args.port <= 65535:
        cli.error("port must be between 1 and 65535")
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        if os.name == "nt":
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        sock.bind(("127.0.0.1", args.port))
        app = create_app(args.root, args.port, seed=False, integrated=True, pair_workbench=args.pair_workbench)
        reader = None
        if args.local_crop_reader:
            from .crop_reader import CropReader
            try:
                reader = CropReader()
            except (OSError, ValueError):
                print("本机视觉组件缺失或校验不符，局部盲读关闭。工作台照常启动。", flush=True)
            else:
                @app.middleware("http")
                async def enable_reader(request, call_next):
                    request.state.crop_reader = reader
                    return await call_next(request)

                print("局部盲读已就绪，只在手动选择时读取一张选区预览。", flush=True)
        if args.local_council:
            from .local_council import LocalCouncil
            try:
                local = LocalCouncil(reader.lock if reader else None)
            except (OSError, ValueError):
                print("本机组件缺失或校验不符，书院本机会商关闭。工作台照常启动。", flush=True)
            else:
                local.install(app)
                print("书院本机会商已就绪，仅在调查后手动发起。", flush=True)
        server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=args.port,
                                               access_log=False, proxy_headers=False))
        server.run(sockets=[sock])
        if not server.started:
            raise SystemExit(1)


if __name__ == "__main__":
    main()

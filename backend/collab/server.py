"""Separate, loopback-only entry point. Never imported by the public or mobile server."""
from contextlib import asynccontextmanager, contextmanager
import hashlib
import os
from pathlib import Path

from fastapi import FastAPI
import uvicorn

ROOT = Path(__file__).resolve().parents[2]


@contextmanager
def exclusive(root, filename="queue.lock"):
    with (root / filename).open("a+b") as handle:
        handle.seek(0)
        if os.name == "nt":
            import msvcrt
            msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield


@contextmanager
def archive_guard(ledger, database, integrated):
    """Take both locks before importing any module that recovers legacy jobs."""
    database = Path(database).resolve()
    mode = "main" if integrated else "preview"
    identity = hashlib.sha256((mode + ":" + os.path.normcase(str(database))).encode()).hexdigest()
    with exclusive(ledger.root), exclusive(database.parent, database.name + "-workbench.lock"):
        with ledger.tx() as conn:
            conn.execute("CREATE TABLE IF NOT EXISTS archive_binding (id INTEGER PRIMARY KEY, identity TEXT NOT NULL)")
            row = conn.execute("SELECT identity FROM archive_binding WHERE id=1").fetchone()
            if row and row["identity"] != identity:
                raise RuntimeError("台账已绑定其他档案库或启动模式，请使用原档案库或指定独立的 --root")
            if not row:
                # Only the standalone preview had ledgers before binding was introduced.
                if integrated and any(conn.execute(f"SELECT 1 FROM {table} LIMIT 1").fetchone()
                                      for table in ("projects", "tasks", "grants", "versions")):
                    raise RuntimeError("不能把已有的独立预览台账接入主库，请指定空的 --root")
                conn.execute("INSERT INTO archive_binding VALUES (1, ?)", (identity,))
        yield


def create_app(root=None, port=18437, *, seed=True, worker=True, legacy=True, integrated=False, pair_workbench=False):
    # Bind this instance before initializing its local job archive.
    root = Path(root or ROOT / ("work/agent-center" if integrated else "work/center")).absolute()
    from .. import settings, store
    if integrated:
        if seed:
            raise ValueError("主工作台禁止自动写入示例档案")
    else:
        store.DB = root / "archive.sqlite3"
        settings.ENV_FILE = root / ".env"
    from . import api, dispatch, evidence
    pool = dispatch.Pool(root, port)
    session = api.Session(root, port, integrated=integrated, pair_workbench=pair_workbench)

    database = store.DB

    @asynccontextmanager
    async def lifespan(app):
        if database != store.DB:
            raise RuntimeError("档案库配置已变化，请使用独立进程")
        with archive_guard(pool.db, database, integrated):
            if legacy:
                from ..server import app as workbench
                from ..jobs import init_jobs
                init_jobs()
                app.mount("/", workbench)
            evidence.initialize(seed, prepare=not integrated)
            session.rotate()
            if worker:
                pool.start()
            (root / "instance.txt").write_text(session.instance, encoding="ascii")
            try:
                yield
            finally:
                pool.close()

    app = FastAPI(title="古建修缮局 · Agent 协作中心", lifespan=lifespan,
                  docs_url=None, redoc_url=None, openapi_url=None)
    app.state.pool = pool
    api.install(app, pool, session)
    return app


if __name__ == "__main__":
    import argparse
    cli = argparse.ArgumentParser()
    cli.add_argument("--port", type=int, default=18437)
    cli.add_argument("--root", type=Path)
    cli.add_argument("--empty", action="store_true", help="Do not add repository examples")
    args = cli.parse_args()
    import socket
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        if os.name == "nt":
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        sock.bind(("127.0.0.1", args.port))
        app = create_app(args.root, args.port, seed=not args.empty)
        uvicorn.Server(uvicorn.Config(app, access_log=False, proxy_headers=False)).run(sockets=[sock])

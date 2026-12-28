"""Single source for the paired console and the delegated MCP guide."""
import os
from pathlib import Path
import stat

GUIDE_URI = "gujian://guide/AGENTS.md"
GUIDE_FILE = Path(__file__).resolve().parents[2] / "AGENTS.md"
GUIDE_MAX_BYTES = 64 * 1024


def guide_markdown() -> str:
    # 文件位置不依赖客户端 URI、请求参数、环境变量或工作目录。
    metadata = GUIDE_FILE.lstat()
    if not stat.S_ISREG(metadata.st_mode) or metadata.st_nlink != 1 or metadata.st_size > GUIDE_MAX_BYTES:
        raise ValueError
    with GUIDE_FILE.open("rb") as stream:
        if not os.path.samestat(metadata, os.fstat(stream.fileno())):
            raise ValueError
        raw = stream.read(GUIDE_MAX_BYTES + 1)
    if len(raw) > GUIDE_MAX_BYTES:
        raise ValueError
    markdown = raw.decode("utf-8-sig")
    if not markdown.strip() or "\0" in markdown:
        raise ValueError
    return markdown

"""Pass a one-use fragment to the browser without writing the code to its command line."""
from html import escape
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import quote
import sys
import time
import webbrowser


def open_paired(target, directory):
    if not __package__:
        sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    from backend.collab.private_files import restrict

    pair = directory / "pair.txt"
    if pair.is_symlink():
        raise RuntimeError("配对文件异常")
    with TemporaryDirectory(prefix="gujian-browser-") as name:
        root = Path(name)
        restrict(root)
        path = root / "start.html"
        code = pair.read_text("ascii").strip()
        link = escape(target + "#pair=" + quote(code, safe=""), quote=True)
        with path.open("x", encoding="utf-8") as page:
            restrict(path)
            page.write('<!doctype html><meta name="referrer" content="no-referrer">'
                       f'<meta http-equiv="refresh" content="0;url={link}">')
        if not webbrowser.open(path.as_uri(), new=2):
            return False
        for _ in range(80):
            time.sleep(.25)
            if pair.read_text("ascii").strip() != code:
                return True
        return False

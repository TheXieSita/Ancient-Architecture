"""Private, per-minute aggregates for the single-process public demo."""
import asyncio
import base64
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import json
import logging
import os
from pathlib import Path
import re
from tempfile import NamedTemporaryFile
import threading
import zlib

CST = timezone(timedelta(hours=8))
BITS = 1 << 20
WRITER = ThreadPoolExecutor(max_workers=1, thread_name_prefix="visit-counter")
SLOTS = threading.BoundedSemaphore(128)
_warned = False


def device(headers):
    """Only ordinary HTML navigations. Do not send headers to the writer."""
    ua = headers.get("user-agent", "").lower()
    if ("mozilla/" not in ua or
            re.search(r"bot|crawler|spider|headless|preview|monitor|lighthouse|gujian-health", ua) or
            headers.get("sec-fetch-dest", "document") != "document" or
            "prefetch" in (headers.get("purpose", "") + headers.get("sec-purpose", "")).lower()):
        return None
    if "iphone" in ua or "ipod" in ua:
        return "iPhone"
    if "ipad" in ua:
        return "iPad"
    if "android" in ua:
        return "Android"
    return "其他移动" if "mobile" in ua else "电脑"


def bucket(day, ident, secret):
    # The bit offset changes daily. Never store a cookie, its digest or a per-visitor row.
    msg = ("visit-count-v1:" + day + ":" + ident).encode("ascii")
    digest = hmac.new(secret, msg, hashlib.sha256).digest()
    return int.from_bytes(digest[:4], "big") % BITS


def write_count(folder: Path, day, minute, category, slot):
    folder.mkdir(mode=0o700, exist_ok=True)
    target = folder / (day + ".json")
    try:
        data = json.loads(target.read_text(encoding="utf-8"))
        seen = bytearray(zlib.decompress(base64.b64decode(data["bits"])))
        if len(seen) != BITS // 8:
            raise ValueError("invalid bitmap")
    except FileNotFoundError:
        data = {"minutes": {}}
        seen = bytearray(BITS // 8)
    index, bit = divmod(slot, 8)
    counts = data["minutes"].setdefault(minute, {}).setdefault(category, [0, 0])
    counts[0] += 1
    if not seen[index] & (1 << bit):
        counts[1] += 1
        seen[index] |= 1 << bit
    data["bits"] = base64.b64encode(zlib.compress(seen, 1)).decode("ascii")
    temp = None
    try:
        with NamedTemporaryFile(dir=folder, mode="w", encoding="utf-8", delete=False) as f:
            temp = Path(f.name)
            json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
        os.replace(temp, target)
    finally:
        if temp is not None:
            temp.unlink(missing_ok=True)


async def record(root, headers, ident, secret):
    global _warned
    # Keep worker threads available for the site even if the disk is slow.
    if not SLOTS.acquire(blocking=False):
        return
    try:
        category = device(headers)
        if not category:
            return
        now = datetime.now(CST)
        day = now.date().isoformat()
        await asyncio.get_running_loop().run_in_executor(
            WRITER, write_count, root / "visit-counts", day, now.strftime("%H:%M"),
            category, bucket(day, ident, secret))
    except Exception:
        # A full disk, bad counter or read-only mount must not break a visit.
        if not _warned:
            _warned = True
            logging.getLogger("uvicorn.error").warning("Review visit counter unavailable")
    finally:
        SLOTS.release()

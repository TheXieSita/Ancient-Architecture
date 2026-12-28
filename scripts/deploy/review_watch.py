"""Local availability checks for the public review site. No AI calls or user input."""
import http.client
import json
import re
import os
import subprocess
import time
from pathlib import Path
from contextlib import closing

HOST = os.environ.get("GUJIAN_REVIEW_HOST", "127.0.0.1")
SITE = 80
APP = 18080
WEB = "gujian-review-web.service"
API = "gujian-review-internal.service"
ASSETS = ("/examples/song-hall-mobile.glb.gz", "/examples/song-hall.glb.gz",
          "/lingling/motion.webp?v=3")
MODULE = re.compile(rb'<script\b[^>]*\bsrc="(/assets/index-[a-zA-Z0-9_-]+\.js)"')
NO_REPLY = (0, b"")


def fetch(port, path, head=False):
    """Only loopback. Redirects, cookies and environment proxies are not followed."""
    try:
        with closing(http.client.HTTPConnection("127.0.0.1", port, timeout=4)) as con:
            con.request("HEAD" if head else "GET", path,
                        headers={"Host": HOST, "Connection": "close", "User-Agent": "gujian-health/1"})
            with con.getresponse() as reply:
                if head:
                    return reply.status, reply.getheader("Content-Length", "0").encode("ascii", errors="ignore")
                return reply.status, reply.read(65536)
    except (OSError, http.client.HTTPException):
        return NO_REPLY


def diagnose():
    """A response with a bad status or body is not proof that a process is hung."""
    code, html = fetch(SITE, "/")
    if code in (0, 502, 504):
        direct, _ = fetch(APP, "/")
        if not direct:
            return API, "backend-unreachable"
        if direct == 200 and not code:
            return WEB, "gateway-unreachable"
    if code != 200:
        return None, "homepage-http-%d" % code
    main = MODULE.search(html)
    if not main or b'name="gujian-http-demo" content="1"' not in html:
        return None, "homepage-content"
    code, data = fetch(SITE, "/api/health")
    try:
        valid = code == 200 and json.loads(data) == {"status": "正常"}
    except (ValueError, RecursionError):
        valid = False
    if not valid:
        return None, "health-http-%d" % code
    for path in (main.group(1).decode("ascii"),) + ASSETS:
        status, size = fetch(SITE, path, head=True)
        if status != 200 or not (size.isdigit() and 0 < len(size) <= 12 and int(size) > 0):
            return None, "asset-unavailable " + path
    return None, "healthy"


INTERVAL_MIN = 45
INTERVAL_MAX = 135
COOLDOWN = 30 * 60


def decide(old, now, target, reason, pid, recover):
    """State lives in /run. Missed ticks and manual restarts break the streak."""
    deadline = old.get("next_attempt", 0)
    state = {"time": now, "target": target, "pid": pid, "reason": reason,
             "failures": 0, "next_attempt": deadline}
    if target not in (API, WEB) or not pid:
        return state, False
    same = old.get("target") == target and old.get("pid") == pid
    interval = now - old.get("time", 0)
    count = old.get("failures", 0) if same and INTERVAL_MIN <= interval <= INTERVAL_MAX else 0
    state["failures"] = min(count + 1, 3)
    return state, bool(recover and state["failures"] == 3 and now >= deadline)


FILE = Path("/run/gujian-review-watch/status.json")
CTL = "/usr/bin/systemctl"


def running_pid(unit):
    if unit not in (API, WEB):
        return None
    output = subprocess.check_output([CTL, "show", unit, "-p", "MainPID", "-p", "ActiveState",
                                      "-p", "SubState"], timeout=5)
    kv = dict(row.split("=", 1) for row in output.decode("ascii").splitlines())
    if kv.get("ActiveState") != "active" or kv.get("SubState") != "running":
        return None
    return int(kv["MainPID"]) or None


def busy(pid):
    # Includes model requests and the link from the gateway to the application.
    rows = subprocess.check_output(["/usr/sbin/ss", "-Htnp", "state", "established"], timeout=4)
    for row in rows.decode("ascii", "replace").splitlines():
        fields = row.split()
        if len(fields) < 4 or "pid=%d," % pid in row:
            return True
        # An unrelated process can keep its own HTTPS connection open indefinitely.
        # Keep all inbound web traffic and any unowned outbound socket conservative.
        if fields[2].endswith((":80", ":443", ":18080")) or fields[3].endswith(":18080"):
            return True
        if "pid=" not in row and fields[3].endswith((":80", ":443")):
            return True
    return False


def save(state):
    stage = FILE.with_suffix(".tmp")
    stage.write_text(json.dumps(state), encoding="utf-8")
    stage.replace(FILE)


def check(recover=False):
    FILE.parent.mkdir(mode=0o700, exist_ok=True)
    try:
        old = json.loads(FILE.read_text(encoding="utf-8"))
    except (FileNotFoundError, ValueError):
        old = {}
    unit, reason = diagnose()
    pid = running_pid(unit)
    state, allowed = decide(old, int(time.monotonic()), unit, reason, pid, recover)
    if reason != old.get("reason"):
        print("review availability:", reason, flush=True)
    save(state)
    if not allowed:
        return
    # Never interrupt a visit, an intentional stop, or a process that has recovered.
    if busy(pid) or diagnose()[0] != unit or running_pid(unit) != pid or busy(pid):
        print("recovery deferred", unit, flush=True)
        return
    state.update(next_attempt=int(time.monotonic()) + COOLDOWN, failures=0)
    save(state)
    print("requesting recovery", unit, flush=True)
    subprocess.run([CTL, "--no-block", "try-restart", unit], timeout=10, check=True)


if __name__ == "__main__":
    import sys
    if sys.argv[1:] in (["--recover"], ["--monitor"]):
        check(recover=sys.argv[1:] == ["--recover"])
    else:
        print(diagnose()[1])

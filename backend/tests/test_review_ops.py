import asyncio
from datetime import datetime
import json

import pytest

from backend import review_visits as visits
from backend.tests.test_http_demo import client, upstream, configure  # noqa: F401
from scripts.deploy import review_report as report
from scripts.deploy import review_watch as watch


def test_successful_navigation_only(client, monkeypatch, tmp_path):
    headers = {"User-Agent": "Mozilla/5.0 (iPhone) Safari/99.0", "X-Forwarded-For": "192.0.2.75"}
    folder = tmp_path / "visit-counts"
    assert client.get("/", headers=headers).status_code == 200
    assert not folder.exists()
    configure(monkeypatch, VISIT_STATS="1")
    assert client.head("/", headers=headers).status_code == 200
    assert client.get("/api/health", headers=headers).status_code == 200
    assert client.get("/", headers={**headers, "Purpose": "prefetch"}).status_code == 200
    assert client.get("/", headers={**headers, "Host": "other.test"}).status_code == 403
    for name in ("gujian-health/1", "Mozilla/5.0 HeadlessChrome", "Mozilla/5.0 Googlebot/2.1"):
        assert client.get("/", headers={"User-Agent": name}).status_code == 200
    assert not folder.exists()
    cookie = client.cookies.get("gujian-http-visitor")
    for path in ("/?test=private-note", "/index.html"):
        assert client.get(path, headers=headers).status_code == 200
    client.cookies.clear()
    assert client.get("/", headers={"User-Agent": "Mozilla/5.0 Android"}).status_code == 200
    file, = folder.iterdir()
    raw = file.read_text(encoding="utf-8")
    for value in ("192.0.2.75", cookie[:48], "Safari", "private-note", "User-Agent"):
        assert value not in raw
    rows = report.rows(folder, datetime.fromisoformat(file.stem).date())
    assert sum(e[3] for e in rows) == 3 and sum(e[4] for e in rows) == 2
    assert {e[2] for e in rows} == {"iPhone", "Android"}
    for path in ("/api/visit-counts", "/api/admin/visits", "/visit-counts/" + file.name):
        response = client.get(path)
        assert response.status_code in (403, 404) and '"bits"' not in response.text


def test_counter_failure_does_not_change_page(client, monkeypatch, tmp_path):
    configure(monkeypatch, VISIT_STATS="1")
    (tmp_path / "visit-counts").write_text("blocked")
    r = client.get("/", headers={"User-Agent": "Mozilla/5.0 Android"})
    assert r.status_code == 200 and "gujian-http-demo" in r.text


def test_private_daily_report(tmp_path, capsys):
    secret = b"a" * 32
    dates = ["2026-12-27", "2026-12-28"]
    slots = [visits.bucket(day, "abcd", secret) for day in dates]
    assert slots[0] != slots[1]
    for day, slot in zip(dates, slots):
        visits.write_count(tmp_path, day, "07:03", "电脑", slot)
        visits.write_count(tmp_path, day, "07:07", "电脑", slot)
    today = datetime(2026, 12, 28, 18, tzinfo=visits.CST)
    assert [e[3:] for e in report.rows(tmp_path, today.date())] == [(1, 1), (1, 0)]
    report.report(tmp_path, today)
    displayed = capsys.readouterr().out
    assert "07:03" in displayed and "电脑 × 2" in displayed and "bits" not in displayed
    assert "2026-12-28" in displayed and "2026-12-27" in displayed


def test_concurrent_visits(tmp_path):
    async def run():
        await asyncio.gather(*(visits.record(tmp_path, {"user-agent": "Mozilla/5.0 Android"},
                                            "same", b"z" * 32) for _ in range(25)))
    asyncio.run(run())
    values = [e["Android"] for f in (tmp_path / "visit-counts").glob("*.json")
              for e in json.loads(f.read_text(encoding="utf-8"))["minutes"].values()]
    assert sum(v[0] for v in values) == 25 and sum(v[1] for v in values) == 1


HOME = (200, b'<meta name="gujian-http-demo" content="1"><script src="/assets/index-x.js"></script>')
OK = (200, json.dumps({"status": "正常"}).encode())
DEAD = watch.NO_REPLY


@pytest.mark.parametrize(("events", "target", "reason"), [
    ([HOME, OK] + [(200, b"10")] * 4, None, "healthy"),
    ([(429, b"")], None, "homepage-http-429"),
    ([(503, b"")], None, "homepage-http-503"),
    ([HOME, (429, b"")], None, "health-http-429"),
    ([HOME, OK, (404, b"")], None, "asset-unavailable"),
    ([DEAD, HOME], watch.WEB, "gateway-unreachable"),
    ([DEAD, DEAD], watch.API, "backend-unreachable"),
    ([(502, b""), DEAD], watch.API, "backend-unreachable"),
    ([(502, b""), HOME], None, "homepage-http-502"),
])
def test_local_probe(monkeypatch, events, target, reason):
    sequence = iter(events)
    monkeypatch.setattr(watch, "fetch", lambda *a, **kw: next(sequence))
    result, detail = watch.diagnose()
    assert result == target and detail.startswith(reason)


def test_recovery_safety(tmp_path, monkeypatch):
    state = tmp_path / "status.json"
    issued = []
    clock = 100
    pid = 99
    busy = False
    error = True
    monkeypatch.setattr(watch, "FILE", state)
    monkeypatch.setattr(watch, "diagnose", lambda: (watch.API, "down") if error else (None, "healthy"))
    monkeypatch.setattr(watch, "running_pid", lambda unit: pid if unit else None)
    monkeypatch.setattr(watch, "busy", lambda p: busy)
    monkeypatch.setattr(watch.time, "monotonic", lambda: clock)
    monkeypatch.setattr(watch.subprocess, "run", lambda cmd, **kw: issued.append(cmd))

    def tick(seconds=60, recover=True):
        nonlocal clock
        clock += seconds
        watch.check(recover)
    tick()
    tick()
    error = False
    tick()
    error = True
    tick()
    tick()
    pid = 101
    tick()
    tick()
    tick(220)
    tick()
    busy = True
    tick()
    busy = False
    tick(recover=False)
    assert issued == []
    tick()
    assert issued == [[watch.CTL, "--no-block", "try-restart", watch.API]]
    for _ in range(6):
        tick()
    assert len(issued) == 1


@pytest.mark.parametrize(("row", "busy"), [
    (b"0 0 127.0.0.1:18080 127.0.0.1:23455", True),
    (b"0 0 *:51234 *:22 users:((pid=99,fd=5))", True),
    (b"0 0 *:51234 *:22 users:((pid=100,fd=5))", False),
    (b"0 0 *:51234 *:443 users:((pid=100,fd=5))", False),
    (b"0 0 *:51234 *:443 users:((pid=99,fd=5))", True),
    (b"0 0 *:443 *:51234 users:((pid=100,fd=5))", True),
    (b"0 0 *:53422 *:443", True), (b"invalid", True), (b"", False)
])
def test_activity_guard(monkeypatch, row, busy):
    monkeypatch.setattr(watch.subprocess, "check_output", lambda *a, **kw: row)
    assert watch.busy(99) == busy

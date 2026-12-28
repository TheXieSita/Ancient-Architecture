import hashlib
import json
import sqlite3
from contextlib import closing
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace
from uuid import uuid4

from fastapi.testclient import TestClient

from backend import detail_regions, store
from backend.server import app
from backend.tests.test_detail_regions import patterned_image, register, select


def test_local_archive_scope_and_minimal_data(monkeypatch, tmp_path):
    monkeypatch.setattr(store, "DB", tmp_path / "index.db")
    local = TestClient(app, base_url="http://localhost", client=("127.0.0.1", 5000))
    assert local.get("/api/archives").json() == []
    root, info = register(local, patterned_image(80, 60))
    assert local.get("/api/archives").json() == []
    box = dict(left=.1, top=.2, right=.6, bottom=.8)
    assert select(local, root, box, name="檐下").status_code == 200
    second = select(local, root, box, name="柱脚").json()
    result = local.get("/api/archives")
    assert result.headers["cache-control"] == "no-store"
    row, = result.json()
    assert row["id"] == root.split("/")[-1]
    assert [r["name"] for r in row["regions"]] == ["檐下", "柱脚"]
    assert row["photo_registered_at"] == info["photo_registered_at"]
    assert row["latest"] == row["regions"][1]["region_saved_at"] == second["region_saved_at"]
    assert set(row["regions"][0]) == {"seq", "name", "followups", "state", "effects", "models", "region_saved_at"}
    assert local.get("/api/archives", headers={"origin":"https://example.org"}).status_code == 403
    remote = TestClient(app, base_url="http://localhost", client=("192.0.2.1", 5000))
    assert remote.get("/api/archives").status_code == 403


def test_first_archive_times_survive_retries_and_follow_the_selected_region(monkeypatch, tmp_path):
    monkeypatch.setattr(store, "DB", tmp_path / "dates.db")
    now = 1_750_000_000.25
    monkeypatch.setattr(detail_regions, "time", SimpleNamespace(time=lambda: now))
    local = TestClient(app, base_url="http://localhost", client=("127.0.0.1", 5000))
    image = patterned_image(80, 60)
    root, info = register(local, image)
    assert info["photo_registered_at"] == now
    now += 30
    key = uuid4()
    box = dict(left=.1, top=.2, right=.6, bottom=.8)
    first = select(local, root, box, key).json()
    assert first["region_saved_at"] == now
    now += 10
    second = select(local, root, box, name="同框第二次登记").json()
    assert second["region_saved_at"] == now
    now += 100
    assert register(local, image)[1] == info
    assert select(local, root, box, key).json() == first
    assert local.get(root + "/regions").json() == [first, second]
    record, = local.get("/api/archives").json()
    assert record["latest"] == second["region_saved_at"]
    report = local.get(root + "/report").json()
    assert report["photo_registered_at"] == record["photo_registered_at"] == info["photo_registered_at"]
    for index, card in enumerate((first, second)):
        case = local.get(f"/api/cases/{info['photo_id']}/{card['number']}").json()
        assert case["source"]["photo_registered_at"] == info["photo_registered_at"]
        assert case["source"]["region_saved_at"] == card["region_saved_at"]
        assert record["regions"][index]["region_saved_at"] == report["parts"][index]["region_saved_at"] == card["region_saved_at"]
        assert case["survey"] is None and case["follow"]["versions"] == []


def test_read_only_legacy_index_and_nullable_migration(monkeypatch, tmp_path):
    monkeypatch.setattr(store, "DB", tmp_path / "legacy.db")
    data = patterned_image(80, 60)
    photo = hashlib.sha256(data).hexdigest()
    key = uuid4()
    box = dict(left=0, top=0, right=.5, bottom=.5)
    with closing(sqlite3.connect(store.DB)) as db, db:
        db.execute("""CREATE TABLE detail_photos
            (id TEXT PRIMARY KEY, mime TEXT, data BLOB, width INTEGER, height INTEGER)""")
        db.execute("""CREATE TABLE detail_regions
            (photo TEXT, seq INTEGER, token TEXT, name TEXT, box TEXT, pixels TEXT, thumb BLOB,
             status TEXT, notes TEXT, error TEXT, started REAL DEFAULT 0,
             PRIMARY KEY(photo,seq), UNIQUE(photo,token))""")
        db.execute("INSERT INTO detail_photos VALUES(?,'image/jpeg',?,80,60)", (photo,data))
        db.execute("""INSERT INTO detail_regions(photo,seq,token,name,box,pixels,status,started)
                      VALUES(?,1,?,'屋檐',?,'[0,0,40,30]','saved',1700000000)""", (photo,str(key),json.dumps(box)))
    local = TestClient(app, base_url="http://localhost", client=("127.0.0.1", 5000))
    record, = local.get("/api/archives").json()
    assert record["latest"] is record["photo_registered_at"] is record["regions"][0]["region_saved_at"] is None
    root = "/api/detail-photos/" + photo
    assert local.get(root + "/regions").json()[0]["region_saved_at"] is None
    source = local.get(f"/api/cases/{photo}/1").json()["source"]
    assert source["photo_registered_at"] is source["region_saved_at"] is None
    assert local.get(root + "/report").json()["parts"][0]["region_saved_at"] is None
    # 决策事务会在持有写锁时另开连接读取证据，不能在该读连接迁移表结构。
    with store.connect() as writer:
        writer.execute("BEGIN IMMEDIATE")
        with detail_regions.connection() as reader:
            assert detail_regions.photo_registered_at(reader, photo) is None
    with closing(sqlite3.connect(store.DB)) as db:
        assert "registered_at" not in {r[1] for r in db.execute("PRAGMA table_info(detail_photos)")}
        assert "saved_at" not in {r[1] for r in db.execute("PRAGMA table_info(detail_regions)")}
    with ThreadPoolExecutor(max_workers=3) as workers:
        registrations = list(workers.map(lambda _: register(local, data)[1], range(3)))
    assert all(info["photo_registered_at"] is None for info in registrations)
    assert select(local, root, box, key).json()["region_saved_at"] is None
    assert local.get(root + "/original").content == data
    fresh = select(local, root, box).json()["region_saved_at"]
    assert fresh > 0
    report = local.get(root + "/report").json()
    assert report["photo_registered_at"] is None
    assert [p["region_saved_at"] for p in report["parts"]] == [None, fresh]
    source = local.get(f"/api/cases/{photo}/2").json()["source"]
    assert source["photo_registered_at"] is None and source["region_saved_at"] == fresh

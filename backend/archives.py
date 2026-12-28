"""Read-only index of local region archives. No BLOBs or provider payloads."""
import sqlite3
from contextlib import closing

from fastapi import APIRouter, HTTPException, Request, Response

from . import store
from .detail_regions import archive_columns
from .provider_settings import local

router = APIRouter()


@router.get("/api/archives")
def archives(request: Request, response: Response):
    if getattr(request.state, "public_settings", False) or not request.client or request.client.host not in ("127.0.0.1", "::1"):
        raise HTTPException(403, "仅本机工作台可查看照片目录。")
    local(request)
    response.headers["Cache-Control"] = "no-store"
    if not store.DB.exists():
        return []
    with closing(sqlite3.connect(store.DB.resolve().as_uri() + "?mode=ro", uri=True)) as db:
        db.execute("BEGIN")
        tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        if "detail_regions" not in tables:
            return []
        photos = {}
        regions = {}

        def touch(photo, stamp):
            if stamp and photo in photos:
                photos[photo]["latest"] = max(photos[photo]["latest"] or 0, stamp)

        # 目录可先于工作台打开旧库，保持只读，不在这里迁移或补写时间。
        registered, saved = archive_columns(db)
        for photo, seq, name, stamp in db.execute(f"SELECT photo,seq,name,{saved} FROM detail_regions ORDER BY rowid"):
            rec = photos.setdefault(photo, dict(id=photo, regions=[], latest=None, photo_registered_at=None))
            region = dict(seq=seq, name=name, state="已存选区", followups=0, effects=[], models=[],
                          region_saved_at=stamp)
            regions[photo, seq] = region
            rec["regions"].append(region)
            touch(photo, stamp)
        if registered != "NULL":
            for photo, stamp in db.execute("SELECT id,registered_at FROM detail_photos"):
                if photo in photos:
                    photos[photo]["photo_registered_at"] = stamp
                    touch(photo, stamp)

        if "vision_surveys" in tables:
            for photo, seq, state in db.execute("SELECT photo,region,state FROM vision_surveys"):
                if (photo, seq) in regions:
                    regions[photo, seq]["state"] = state
            if "vision_calls" in tables:
                for photo, stamp in db.execute("""SELECT s.photo, max(coalesce(c.end,c.start))
                        FROM vision_calls c JOIN vision_surveys s ON c.survey=s.id GROUP BY s.photo"""):
                    touch(photo, stamp)
        if "followup_requests" in tables:
            for photo, seq, count, stamp in db.execute("""SELECT photo,seq,count(*),max(created)
                    FROM followup_requests GROUP BY photo,seq"""):
                if (photo, seq) in regions:
                    regions[photo, seq]["followups"] = count
                    touch(photo, stamp)
        if "repair_versions" in tables:
            for photo, seq, vid, stamp in db.execute("SELECT photo,region,id,created FROM repair_versions ORDER BY created"):
                if (photo, seq) in regions:
                    regions[photo, seq]["effects"].append(vid)
                    touch(photo, stamp)
            if "repair_jobs" in tables:
                for photo, seq, job, stamp, ready in db.execute("""SELECT v.photo,v.region,j.id,j.updated,
                        j.state='已完成' AND length(j.glb)>0
                        FROM repair_jobs j JOIN repair_versions v ON j.version=v.id ORDER BY j.rowid"""):
                    touch(photo, stamp)
                    if ready and (photo, seq) in regions:
                        regions[photo, seq]["models"].append(job)
        return list(reversed(photos.values()))

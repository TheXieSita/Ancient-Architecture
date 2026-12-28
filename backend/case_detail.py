"""只读取已有档案，不执行会勘、编辑或建模。"""
import json
from fastapi import APIRouter, HTTPException
from .detail_regions import connection,get_region,photo_registered_at
from .followup import database,history
from .repair_preview import history as repairs,archive
from . import review_store
router=APIRouter(prefix="/api/cases")

@router.get("/{photo}/{seq}")
def detail(photo:str,seq:int):
    with connection() as db:
        r=get_region(db,photo,seq)
        source={"photo_id":photo,"box":json.loads(r["box"]),"pixels":json.loads(r["pixels"]),
                "photo_registered_at":photo_registered_at(db,photo),
                "region_saved_at":r["saved_at"] if "saved_at" in r.keys() else None,
                "original":f"/api/detail-photos/{photo}/original","crop":f"/api/detail-photos/{photo}/regions/{seq}/crop"}
        name=r["name"]
    with review_store.connect() as db:
        survey=review_store.snapshot(db,db.execute("SELECT * FROM vision_surveys WHERE photo=? AND region=?",(photo,seq)).fetchone())
    with database() as db:
        follow=history(db,photo,seq)
    versions=repairs(photo,seq)
    with archive() as db:
        for v in versions:
            v["needs_reconfirmation"]=[{"version":f["version"],"claim_id":i["id"]} for f in follow["versions"] if f.get("mode")=="观察纠正" and f.get("created",0)>v["created"] for i in f["items"] if i.get("outcome")=="修正原判断" and not i.get("carried_forward")]
            for job in v["jobs"]:
                job["inputs"]=[{"slot":r["slot"],"sha256":r["sha"],"url":f"/api/repair/jobs/{job['id']}/inputs/{r['slot']}"} for r in db.execute("SELECT slot,sha FROM repair_inputs WHERE job=? ORDER BY slot",(job["id"],))]
                # updated 是最后状态时间，不能当作提交时间。
                job["updated"]=db.execute("SELECT updated FROM repair_jobs WHERE id=?",(job["id"],)).fetchone()[0]
    return {"name":name,"photo":photo,"region":seq,"source":source,"survey":survey,"follow":follow,"repairs":versions}

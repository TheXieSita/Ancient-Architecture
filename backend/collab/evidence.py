"""A project is anchored to one existing photo archive. Never expose provider payloads."""
import base64
import hashlib
import io
import json
from pathlib import Path
from uuid import NAMESPACE_URL, uuid5

from fastapi import HTTPException
from PIL import Image, ImageOps

from .. import detail_regions as photos, followup, review_store
from ..engine import KNOWLEDGE

ROOT = Path(__file__).resolve().parents[2]
UNKNOWN = "构件形制、尺度及材质均为推测示意，不可作为实测或施工依据。"
EXAMPLES = [
    ("jintang/original.jpg", "金塘岛老屋", "全幅参考 · 金塘岛老屋"),
    ("qinian/wide.jpg", "祈年殿远景", "全幅参考 · 祈年殿"),
]
LABELS = {}


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def initialize(seed=False, *, prepare=True):
    if prepare:
        with photos.connection(), review_store.connect(), followup.database():
            pass
    for filename, name, region in EXAMPLES:
        path = ROOT / "frontend" / "public" / "examples" / filename
        if path.is_file():
            data = path.read_bytes()
            pid = sha(data)
            LABELS[pid] = name
            if seed:
                photos.save_photo(pid, data, "image/jpeg")
                photos.create_region(pid, photos.Selection(
                    key=uuid5(NAMESPACE_URL, "gujian-demo:" + pid), name=region,
                    box=photos.Box(left=0, top=0, right=1, bottom=1)))


def projects(pid=None):
    with photos.connection() as db:
        rows = db.execute("SELECT id FROM detail_photos WHERE id=? ORDER BY rowid DESC", (pid,)) if pid else db.execute(
            "SELECT id FROM detail_photos ORDER BY rowid DESC")
        results = []
        for row in rows:
            key = row["id"]
            regions = [dict(number=r["seq"], name=r["name"], box=json.loads(r["box"])) for r in db.execute(
                "SELECT seq, name, box FROM detail_regions WHERE photo=? ORDER BY seq", (key,))]
            results.append(dict(id=key, name=LABELS.get(key) or
                                ((regions[0]["name"] if regions else "照片档案") + " · " + key[:8]),
                                photo=f"/api/detail-photos/{key}/original",
                                page=f"/?photo={key}", regions=regions))
        return sorted(results, key=lambda p: 0 if LABELS.get(p["id"]) == EXAMPLES[0][1] else 1)


def project(pid):
    data = projects(pid)
    if not data:
        raise HTTPException(404, "照片档案不存在")
    return data[0]


def reference(pid, region=None):
    with photos.connection() as db:
        row = photos.get_photo(db, pid)
        if sha(row["data"]) != pid:
            raise HTTPException(409, "原始照片已变化，请重新建立证据档案")
        if region is not None:
            card = photos.get_region(db, pid, region)
            pixels = json.loads(card["pixels"])
            if photos.Box.model_validate_json(card["box"]).pixels(row["width"], row["height"]) != pixels:
                raise HTTPException(409, "选区边界不一致")
            image = photos.crop_pixels(row["data"], pixels)
        else:
            with Image.open(io.BytesIO(row["data"])) as src:
                image = ImageOps.exif_transpose(src)
            pixels = [0, 0, row["width"], row["height"]]
        image.thumbnail((1280, 1280), Image.Resampling.LANCZOS)
        image = image.convert("RGB")
        image.info.clear()
        data = photos.encode_image(image, "JPEG")
        return {"mime": "image/jpeg", "pixels": pixels, "sha256": sha(data),
                "data": base64.b64encode(data).decode("ascii")}


def snapshot(pid, region):
    with photos.connection() as db:
        photo = photos.get_photo(db, pid)
        if sha(photo["data"]) != pid:
            raise HTTPException(409, "照片校验失败")
        snap = {"photo_id": pid, "region": region}
        if region:
            r = photos.get_region(db, pid, region)
            snap.update(pixels=json.loads(r["pixels"]), box=json.loads(r["box"]), name=r["name"])
        return snap


def library():
    entries = json.loads((ROOT / "backend/data/lingling.v1.json").read_text("utf-8-sig"))
    return {"cards": [entry for entry in entries if entry["id"].startswith("hall.")],
            "principles": KNOWLEDGE, "components": ["hall", "column", "dougong", "import"],
            "limits": {"width_m": [0.2, 50], "bays": [1, 7]}, "notice": UNKNOWN}


def report(pid, region=None):
    # Never include cross-photo follow-up URLs, image blobs, or raw model responses.
    raw = followup.archive_summary(pid)
    parts = [{k: part[k] for k in ("region", "name", "version", "supported", "open")}
             for part in raw["parts"] if region is None or part["region"] == region]
    return {"photo_id": pid, "parts": parts, "unknowns": raw["unknowns"], "generated": raw["generated"]}


def advice(pid, component, region):
    card_id, step = {
        "hall": ("hall.roof", "补拍正脊转折和相邻瓦垄，逐段标注可见边缘与遮挡。"),
        "dougong": ("hall.dougong", "对照柱头、斗与栱的交搭位置，补拍正侧两面，保留对应关系。"),
        "column": ("hall.columns", "记录柱脚与石础交界处的可见缝隙和表面痕迹，补拍带尺度参照的近景。"),
    }[component]
    if region:
        snapshot(pid, region)
    parts = report(pid, region)["parts"]
    card = next(entry for entry in library()["cards"] if entry["id"] == card_id)
    prefix = f"选区 R{region}" if region else "当前照片"
    count = sum(len(p["supported"]) for p in parts)
    return {"text": f"{prefix}已有 {count} 条获支持的观察。{step}参见《{card['title']}》。",
            "uncertainty": "仅为资料补采建议，未识别构件或判定病害，修缮方案须现场复核。",
            "source": card, "status": "草稿，尚未提交"}


def review(pid, region):
    findings = report(pid, region)
    with followup.database() as db:
        for part in findings["parts"]:
            versions = followup.history(db, pid, part["region"])["versions"]
            part["pending"] = [
                {k: item[k] for k in ("id", "kind", "judgment", "status", "evidence")}
                for item in followup.screened_latest(versions)
                if item["kind"] != "事实" or item["status"] != "支持"]
    findings["decision"] = "仅整理待核事项，须人工回看原图，不修改会勘记录。"
    return findings

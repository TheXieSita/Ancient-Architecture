"""从公开楼阁照片重建两张明确标注来源的示范卡。运行：python -m scripts.detail_example 图片路径"""
import argparse
import hashlib
import json
from pathlib import Path
from uuid import NAMESPACE_URL, uuid5

from backend.detail_regions import Box, Selection, connection, create_region, save_photo
from backend.observation import validate_photo

# 来源和示范观察记录见 docs/verification.md。本脚本只在用户显式运行时写入示范。
PHOTO_ID = "8378025ad2519d649d02e32bd98990db4ab572357d9f09841c2fbfbb4fefad29"
EXAMPLES = [
    ("右侧屋檐", (215,64,326,124),
     "橙色瓦面上可见成排的瓦垄。斜向的绿色边饰延伸至檐角，轮廓在右端上翘。",
     "远景只分辨得出轮廓，无法看清瓦片是否松动，也无法看到瓦下构造。"),
    ("上层墙面与窗格", (112,112,192,150),
     "檐下可见红色竖向分隔，浅色矩形窗格并列排列，上方有一条较深的装饰带。",
     "窗格和墙面的纹理像素很少，无法判断涂层是否剥落，也无法确定墙体内部状况。"),
]


def prepare(filename):
    data = filename.read_bytes()
    if hashlib.sha256(data).hexdigest() != PHOTO_ID:
        raise SystemExit("这份示范解读仅适用于验证记录中的楼阁原图，文件标识不匹配。")
    validate_photo(data, "image/jpeg")
    image = save_photo(PHOTO_ID, data, "image/jpeg")
    w,h = image["width"], image["height"]
    for name, edges, visible, uncertain in EXAMPLES:
        with connection() as db:
            matches = db.execute("SELECT pixels FROM detail_regions WHERE photo=? AND name=? AND status='example'",
                                 (PHOTO_ID,name))
            if any(tuple(json.loads(row["pixels"])) == edges for row in matches):
                continue
        x0,y0,x1,y1 = edges
        card = create_region(PHOTO_ID, Selection(
            key=uuid5(NAMESPACE_URL, PHOTO_ID+name), name=name,
            box=Box(left=x0/w,top=y0/h,right=x1/w,bottom=y1/h),
        ))
        notes = {"visible":visible, "uncertain":uncertain, "source":"conversation_example"}
        with connection() as db:
            db.execute("UPDATE detail_regions SET status='example',notes=? WHERE photo=? AND seq=? AND status='saved'",
                       (json.dumps(notes,ensure_ascii=False),PHOTO_ID,card["number"]))
    print("http://127.0.0.1:8000/?photo="+PHOTO_ID)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("photo",type=Path)
    prepare(parser.parse_args().photo)

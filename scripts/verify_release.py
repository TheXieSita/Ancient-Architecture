"""从已解压的项目根目录运行。只使用临时档案和仓库随附的公开照片。"""
import hashlib
from io import BytesIO
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory

from fastapi.testclient import TestClient
from PIL import Image, ImageOps


def require(condition, detail):
    if not condition:
        raise RuntimeError(detail)


def check_case(client, variant):
    data = client.get(f"/examples/retake/{variant}.json").raise_for_status().json()
    latest = data["follow"]["versions"][-1]
    require(latest["version"] == (2 if variant == "retake-clear" else 3), f"{variant} 缺少最终版本")
    reference = ("photo_id", "pixels", "box", "crop", "original")
    require(len(latest["images"]) == 2 and all(
        latest["images"][0][key] == data["source"][key] for key in reference), f"{variant} 照片关联不符")
    hashes = []
    for record in latest["images"]:
        original = client.get(record["original"]).raise_for_status().content
        require(hashlib.sha256(original).hexdigest() == record["photo_id"], f"{variant} 原图摘要不符")
        crop = record["crop"]
        png = client.get(crop).raise_for_status().content
        hashes.extend([hashlib.sha256(original).hexdigest(), hashlib.sha256(png).hexdigest()])
        require(hashes[-1].startswith(Path(crop).stem), f"{variant} 裁剪摘要不符")
        with Image.open(BytesIO(original)) as image, Image.open(BytesIO(png)) as patch:
            expected = ImageOps.exif_transpose(image).convert("RGB").crop(record["pixels"])
            require(expected.size == patch.size and expected.tobytes() == patch.convert("RGB").tobytes(),
                    f"{variant} 裁剪像素与原图不符")
    require(hashes == latest["image_sha256"], f"{variant} 完整四图摘要及顺序不一致")
    print(f"OK    {variant} V{latest['version']} 原图、像素框、裁剪内容和四图摘要一致")
    if variant == "retake-clear":
        review = data["retake_calls"][0][1]["response"]["changes"]["F1"]
        require("遮挡物" in review["reason"], "历史反例 F1 缺失")
        print("历史误判 F1   ", review["status"], review["reason"])


def main():
    root = Path.cwd()
    if not (root / "frontend/dist/index.html").is_file():
        raise SystemExit("请先在解压的项目根目录按 README.md 完成构建。")
    sys.path.insert(0, str(root))
    with TemporaryDirectory() as tmp:
        os.environ.update(GAME_DB=str(Path(tmp) / "review.db"), GUJIAN_ENV_FILE=str(Path(tmp) / "empty.env"),
                          GUJIAN_AGENT_ROOT=str(Path(tmp) / "center"), CLIENT_RELEASE_DIR=str(Path(tmp) / "downloads"))
        from backend.collab.server import create_app
        app = create_app(Path(tmp) / "center", port=19012, seed=False, worker=False, integrated=True)
        with TestClient(app, base_url="http://127.0.0.1:19012", client=("127.0.0.1", 50900)) as client:
            info = client.get("/api/agent/instance").raise_for_status().json()
            require(info.get("integrated") is True and info.get("instance"), "协作服务未挂载")
            require(client.get("/api/agent/projects").status_code == 401, "缺少配对保护")
            print("OK    集成式协作服务已挂载，未配对时项目接口返回 401")
            for url in ("/", "/?story=qinian", "/?case=retake-clear", "/?viewer=sample", "/?agents=1"):
                page = client.get(url).raise_for_status().text
                require('id="root"' in page and "gujian-agent-ui" in page, f"{url} 缺少工作台入口")
            print("OK    5 个入口返回前端页面")
            for variant in ("retake-clear", "retake-blur"):
                check_case(client, variant)
    print("完成。上述核验读取已保存的回放。未请求外部模型。")


if __name__ == "__main__":
    main()

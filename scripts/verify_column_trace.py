"""只读复核公开柱身样本。用项目 Python 运行，不启动应用、模型或 Blender。"""
import hashlib
import io
import json
import math
from pathlib import Path
import struct
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from PIL import Image, ImageOps
from backend.collab.blender_glb import inspect_glb

PUBLIC = ROOT / "docs/column-trace"
PHOTO = "frontend/public/examples/qinian/near.jpg"
PID = "cb0560d46e5200cf4547a55b7e807fc0a087561aca372d0edf71b821fc81f8fe"
TRACE = "e5a03c4139a51371c0b83faddb172da8e6385c6d07705dca0405735acd00704d"


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def read(name):
    path = PUBLIC / name
    require(path.resolve() == path, "证据文件路径有重定向")
    raw = path.read_bytes()
    # 上游工具在 Windows 写入 CRLF。还原检入 Git 前的字节，保留原始工具摘要。
    if name in {"mesh.json", "quality.json", "reader-raw.txt"}:
        return raw.replace(b"\r\n", b"\n").replace(b"\n", b"\r\n")
    return raw


def check_photo(trace, files):
    photo, project = trace["photo"], trace["project"]
    card, reader = photo["card"], photo["reader"]
    original = (ROOT / PHOTO).read_bytes()
    require(photo["file"] == PHOTO and digest(original) == PID == project["id"]
            == photo["original"]["photo_id"] == card["photo_id"] == trace["archive"]["photo_id"], "原图标识不符")
    source = (ROOT / "frontend/public/examples/retake/SOURCE.md").read_text("utf-8")
    require("Gary Todd" in source and "CC0 1.0" in source and photo["licence_url"] in source, "公开许可记录不符")
    require(project["regions"] == [{key: card[key] for key in ("number", "name", "box")}], "登记选区不符")
    require(card["status"] == "saved" and card["notes"] is None and photo["survey"] is None, "选区状态不符")
    part, = trace["archive"]["parts"]
    require(part["region"] == card["number"] == 1 and part["version"] == 0 and not part["supported"],
            "不得把局部盲读列为会勘意见")
    with Image.open(io.BytesIO(original)) as source_image, Image.open(io.BytesIO(files["crop.png"])) as crop:
        view = ImageOps.exif_transpose(source_image)
        w, h = view.size
        box = card["box"]
        pixels = [round(box[k] * size) for k, size in zip(("left", "top", "right", "bottom"), (w, h, w, h))]
        require(pixels == card["pixels"] == [1448, 1956, 1600, 2584], "选区坐标不符")
        expected = view.crop(pixels).convert("RGB")
        require(crop.size == expected.size == (reader["width"], reader["height"])
                and crop.convert("RGB").tobytes() == expected.tobytes(), "裁片与原图像素不符")
        jpg = io.BytesIO()
        crop.convert("RGB").save(jpg, "JPEG")
        require(digest(jpg.getvalue()) == trace["reference_sha256"], "建模取色参考与裁片不符")
    sha = digest(files["crop.png"])
    require(sha == photo["crop_sha256"] == photo["capture"]["preview_sha256"] == reader["crop"], "裁片摘要不符")
    raw = json.loads(files["reader-raw.txt"])
    require(reader["ran"] and photo["reader_status"] == 200 and raw["evidence_ref"] == "crop/" + sha[:12],
            "盲读引用不符")
    for source_key, field in (("facts", "statements"), ("hypotheses", "guesses"), ("limitations", "limits")):
        require(raw[source_key] == reader[field], "盲读原话或分类不符")
    print(f"原片 {photo['credit']}，{w} × {h}。R-01 像素框 {pixels}，裁片逐像素一致。")
    print("局部盲读原话", *reader["statements"], sep="\n  ")
    print("未采信的推测", *reader["guesses"])
    print("模型说明的限制", *reader["limits"])
    print("会勘记录", *part["open"])


def glb_dimensions(data, names):
    """读取实际顶点及节点位移。这个样本的平级节点没有缩放或旋转。"""
    size, = struct.unpack_from("<I", data, 12)
    doc = json.loads(data[20:20 + size])
    require([n["name"] for n in doc["nodes"]] == names, "模型部件与复验报告不符")
    points = []
    for node in doc["nodes"]:
        require(set(node) <= {"name", "mesh", "translation"}, "出现不属于本样本的变换")
        for primitive in doc["meshes"][node["mesh"]]["primitives"]:
            acc = doc["accessors"][primitive["attributes"]["POSITION"]]
            view = doc["bufferViews"][acc["bufferView"]]
            offset = 28 + size + view.get("byteOffset", 0) + acc.get("byteOffset", 0)
            for vertex in struct.iter_unpack("<3f", data[offset:offset + acc["count"] * 12]):
                points.append(tuple(a + b for a, b in zip(vertex, node.get("translation", (0, 0, 0)))))
    x, y, z = (max(axis) - min(axis) for axis in zip(*points))
    return x, z, y  # glTF 以 Y 为竖轴，原始报告按宽、深、高排列。


def check_model(trace, files):
    task, version = trace["task"], trace["version"]
    draft, result = task["draft"], task["result"]
    card = trace["photo"]["card"]
    require(result["evidence"] == dict(photo_id=PID, region=card["number"], name=card["name"],
                                       box=card["box"], pixels=card["pixels"]), "工单没有绑定此原片和选区")
    require(task["status"] == "completed" and task["id"] == version["task_id"]
            and result["version_id"] == version["id"] and version["decision"] == "pending", "交付或审阅状态不符")
    quality, audit = json.loads(files["quality.json"]), json.loads(files["mesh.json"])
    require(quality["files"] == {k: trace["outputs"][k] for k in ("preview.png", "model.glb", "model.blend")}
            and all(trace["outputs"][k] == trace["public"][k] for k in ("model.glb", "quality.json")), "交付摘要不符")
    require(quality["params"]["component"] == draft["component"] == "column" and draft["region"] == 1
            and quality["params"]["palette"] == result["palette"] and draft["width_m"] == 1, "建模参数不符")
    require(all(quality[k] for k in ("passed", "consistent", "glb_reopened", "blend_reopened"))
            and result["inspection"]["passed"], "原始重开记录未通过")
    require(audit["source_sha256"] == quality["files"]["model.blend"]["sha256"] and audit["pass"]
            and not (audit["errors"] or audit["skipped"]), "独立网格复查记录不符")
    glb = inspect_glb(files["model.glb"])
    for key in ("triangles", "components", "materials"):
        require(glb[key] == quality["glb"][key] == quality[key], "模型统计不符 " + key)
    require(glb["images"] == quality["textures"] and glb["vertices"] == quality["glb"]["vertices"],
            "模型纹理或顶点数不符")
    dims = glb_dimensions(files["model.glb"], [obj["name"] for obj in quality["parts"]])
    for side in (quality, quality["glb"]):
        require(all(math.isclose(a, b, abs_tol=1e-5) for a, b in zip(dims, side["dimensions"])), "模型边界不符")
    with Image.open(io.BytesIO(files["preview.png"])) as preview:
        require(not preview.info and digest(preview.convert("RGBA").tobytes()) == trace["preview_rgba_sha256"],
                "公开预览像素或元数据不符")
    print(f"工单 {task['id']} → V{version['number']} {version['id']}，待人工审阅。")
    print(f"GLB 实查 {glb['components']} 部件、{glb['triangles']} 三角面、{glb['images']} 内嵌纹理。")
    print(f"示意模型宽、深、高分别为 {dims[0]:g}、{dims[1]:g}、{dims[2]:g} 米，未经实测。")
    print("重开结果来自原始报告。UV 重复铺贴，接触处有隐藏面。未重跑推理或 Blender。")


def main():
    trace = json.loads(read("trace.json"))
    canonical = json.dumps(trace, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode()
    require(digest(canonical) == TRACE, "公开记录已变化")
    files = {}
    for name, expected in trace["public"].items():
        data = files[name] = read(name)
        require(dict(bytes=len(data), sha256=digest(data)) == expected, name + " 文件长度或摘要不符")
    check_photo(trace, files)
    check_model(trace, files)
    print("公开样本核对通过。照片提供选区和参考色，参数化形制来自模板。")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, TypeError, IndexError, struct.error) as exc:
        sys.exit(f"核对失败 · {exc}")

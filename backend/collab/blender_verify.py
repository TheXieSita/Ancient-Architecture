"""Reopen only the two freshly generated artifacts in a second, empty Blender."""
import json
from pathlib import Path

import bpy
import bmesh
import numpy as np
from mathutils import Vector

work = Path.cwd()
job = json.loads((work / "job.json").read_text("utf8"))
spec = job["params"]


def array(collection, name, width, dtype):
    data = np.empty(len(collection)*width, dtype=dtype)
    collection.foreach_get(name, data)
    return data.reshape(-1, width)


def measure_form(objects, dimensions):
    """Recover proportions from reopened geometry, never from saved custom properties."""
    if spec["component"] == "column":
        return {"height_ratio": float(dimensions[2] / dimensions[0])}
    if spec["component"] == "dougong":
        return {"depth_ratio": float(dimensions[1] / dimensions[0])}
    columns = [ob.matrix_world.translation.x for ob in objects if ob.name.startswith("檐柱 · 梭形柱身")]
    if len(columns) != 2 * (spec["bays"] + 1) + 2:
        raise ValueError("Column count does not match the assignment")
    span = max(columns) - min(columns)
    bay = span / spec["bays"]
    deck, = [ob for ob in objects if ob.name == "庑殿顶 · 板瓦"]
    pts = np.asarray([deck.matrix_world @ v.co for v in deck.data.vertices])
    # On the long side select the upper surface closest to the eave centre,
    # avoiding the raised corners and the underside of the boards.
    edge = pts[np.isclose(pts[:, 1], pts[:, 1].max(), rtol=1e-5)]
    mid = edge[np.isclose(abs(edge[:, 0]), abs(edge[:, 0]).min(), atol=bay * 1e-5)]
    return {"eave_ratio": float((np.ptp(pts[:, 0]) - span) / 2 / bay),
            "rise_ratio": float((pts[:, 2].max() - mid[:, 2].max()) / bay)}


def inspect(original):
    scene = bpy.context.scene
    objects = [ob for ob in scene.objects if ob.type == "MESH"]
    if not objects:
        raise RuntimeError("Empty mesh")
    coords = np.asarray([ob.matrix_world @ Vector(pt) for ob in objects for pt in ob.bound_box])
    dimensions = np.ptp(coords, axis=0)
    good = (np.isfinite(coords).all() and min(dimensions) > 1e-6 and
            np.isclose(dimensions[0], spec["width_m"], rtol=1e-4)
            and np.isclose(scene.unit_settings.scale_length, 1))
    mats, images, rows = set(), set(), []
    triangles = vertices = zero_area = uv_invalid = uv_missing = 0
    open_edges = bad_edges = inconsistent = loose = 0
    for obj in objects:
        mesh = obj.data
        mesh.calc_loop_triangles()
        tris = mesh.loop_triangles
        rows.append({"name": obj.name, "triangles": len(tris)})
        triangles += len(tris)
        vertices += len(mesh.vertices)
        pts = array(mesh.vertices, "co", 3, np.float32)
        good = good and np.isfinite(pts).all() and len(tris) > 0
        area = array(tris, "area", 1, np.float32)
        zero_area += int(np.count_nonzero(area <= 1e-14*dimensions[0]**2))
        if not mesh.uv_layers.active:
            uv_missing += 1
        else:
            uvs = array(mesh.uv_layers.active.data, "uv", 2, np.float32)
            uvs = uvs[array(tris, "loops", 3, np.int32)]
            a, b = uvs[:, 1]-uvs[:, 0], uvs[:, 2]-uvs[:, 0]
            uv_area = abs(a[:, 0]*b[:, 1]-a[:, 1]*b[:, 0])
            uv_invalid += int(np.count_nonzero((uv_area < 1e-12) | ~np.isfinite(uv_area)))
        if original:
            # Export splits vertices at UV and normal seams, so count edges on BLEND only.
            bm = bmesh.new()
            bm.from_mesh(mesh)
            open_edges += sum(e.is_boundary for e in bm.edges)
            bad_edges += sum(not (e.is_manifold or e.is_boundary) for e in bm.edges)
            inconsistent += sum(e.is_manifold and not e.is_contiguous for e in bm.edges)
            loose += sum(not v.link_faces for v in bm.verts)
            bm.free()
        for index in np.unique(array(mesh.polygons, "material_index", 1, np.int32)):
            if not 0 <= index < len(mesh.materials) or not mesh.materials[int(index)]:
                good = False
                continue
            mats.add(mesh.materials[int(index)])
    missing = 0
    for material in mats:
        if material.use_nodes:
            for node in material.node_tree.nodes:
                if node.type == "TEX_IMAGE":
                    image = node.image
                    if not image or not image.packed_file or min(image.size) == 0:
                        missing += 1
                    else:
                        images.add(image)
    good = good and bool(mats) and not any((missing, zero_area, uv_missing, uv_invalid, loose))
    if spec["component"] != "import":
        good = good and len(images) == len(mats) and not any((open_edges, bad_edges, inconsistent))
    result = {"passed": bool(good), "components": len(objects), "vertices": vertices,
              "triangles": triangles, "dimensions": np.round(dimensions, 6).tolist(),
              "materials": len(mats), "textures": len(images), "missing_textures": missing,
              "missing_uv": uv_missing, "zero_area_faces": zero_area, "invalid_uv_faces": uv_invalid}
    if original:
        result.update(open_edges=open_edges, nonmanifold_edges=bad_edges, loose_vertices=loose,
                      inconsistent_edges=inconsistent, parts=rows)
    if "form" in spec:
        measured = measure_form(objects, dimensions)
        result["measured_form"] = {k: round(v, 6) for k, v in measured.items()}
        result["passed"] = result["passed"] and all(
            np.isclose(measured[k], target, rtol=1e-4) for k, target in spec["form"].items())
    return result


def main():
    if bpy.ops.wm.open_mainfile(filepath=str(work / "model.blend"), load_ui=False,
                                use_scripts=False) != {"FINISHED"}:
        raise RuntimeError("Failed to reopen BLEND")
    native = inspect(True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    if bpy.ops.import_scene.gltf(filepath=str(work / "model.glb"),
                                 import_pack_images=True) != {"FINISHED"}:
        raise RuntimeError("Failed to reimport GLB")
    glb = inspect(False)
    matches = (all(native[k] == glb[k] for k in ("triangles", "components", "materials", "textures"))
               and np.allclose(native["dimensions"], glb["dimensions"], rtol=1e-4, atol=1e-5))
    warnings = ["尺度按设定总宽等比换算，未经实测。不得用于施工、工程量或结构安全鉴定。"]
    if spec["component"] == "import":
        warnings.append("静态模型按宽度归一，已保留可用贴图。请复核源模型的构件命名、法向、接缝与比例。")
        if native["open_edges"] or native["nonmanifold_edges"] or native["inconsistent_edges"]:
            warnings.append("导入网格存在开放边、非流形边或面朝向不一致，详见计数。仅检查可展示性。")
        if job["uv_repaired_faces"]:
            warnings.append("缺失或退化的 UV 已按面投影补齐，纹理方向需人工检查。")
        if not native["textures"]:
            warnings.append("源模型采用纯色材质，无图像贴图。")
    else:
        warnings.append("形制、背面、隐蔽节点与纹理为教学推测，未进行实景三维重建或榫卯验算。")
        if "form" in spec:
            labels = {"height_ratio": "柱高宽比", "depth_ratio": "斗拱深宽比",
                      "rise_ratio": "脊檐高差与柱距比", "eave_ratio": "山面出檐与柱距比"}
            summary = "、".join(f"{labels[k]} {v:g}" for k, v in spec["form"].items())
            warnings.append(f"外部规划的推测参数，待人工审阅。{summary}。分项依据与不确定性见工单。")
        if spec.get("palette") or job["photo_rgb"]:
            warnings.append("参考色与基材按比例混色，不代表原始漆色。")
        if "source" in job:
            warnings.append("按修改后的参数重新生成，未继承上版手工网格编辑。")
    warnings.append("UV 用于重复铺贴，未检测图集重叠、构件穿插及内部空隙。")
    report = {**job, **native, "passed": bool(native["passed"] and glb["passed"] and matches),
              "warnings": warnings, "engine": bpy.app.version_string, "unit": "m",
              "axes": ["宽 X", "深 Y", "高 Z"], "blend_reopened": True, "glb_reopened": True,
              "glb": glb, "consistent": bool(matches)}
    (work / "quality.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), "utf8")


if __name__ == "__main__":
    main()

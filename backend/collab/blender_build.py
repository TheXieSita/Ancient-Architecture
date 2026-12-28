"""Fixed Blender entry point. Only job.json and preflighted source.glb are inputs."""
import json
from pathlib import Path
import sys

import bpy
import bmesh
from mathutils import Matrix, Vector
import numpy as np

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from blender_parts import hall, dougong, column

work = Path.cwd()
job = json.loads((work / "job.json").read_text("utf8"))
spec = job["params"]
mode = spec["component"]
optimized = spec["optimize"]


def check(status):
    if status != {"FINISHED"}:
        raise RuntimeError("Blender operation failed")


def packed_material(name, rgb, roughness=.74, kind="stone", metal=0.0):
    """Periodic grain and subtle age variation, baked directly to a portable PNG."""
    n = 256
    rng = np.random.default_rng(1729 + sum(map(ord, name)))
    y, x = np.mgrid[0:n, 0:n] * (2*np.pi / n)
    noise = rng.normal(0, .032, x.shape)
    wave = np.sin(x + 2*y) + .6*np.sin(4*x - 3*y)
    if kind == "wood":
        grain = y*30 + 1.4*wave + .6*np.sin(5*x + y)
        noise += .078*np.sin(grain) + .044*np.cos(grain*2) + .04*wave
    else:
        noise += .028*wave + .014*np.sin(x*9 + 4*y + np.sin(y*13))
    color = np.array(rgb) / 255
    material = bpy.data.materials.new(name)
    material.diffuse_color = (*color**2.2, 1)
    material.use_nodes = True
    tree = material.node_tree
    bsdf = next(node for node in tree.nodes if node.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metal
    tex = tree.nodes.new("ShaderNodeTexImage")
    tex.location = (-480, 140)
    image = bpy.data.images.new(name + ".png", n, n, alpha=False, float_buffer=False)
    pixels = np.ones((n, n, 4), dtype=np.float32)
    pixels[:, :, :3] = np.clip(color * (1+noise[:, :, None]), 0, 1)
    image.pixels.foreach_set(pixels.ravel())
    image.update()
    image.pack()
    tex.image = image
    tree.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    return material


def finishes():
    reference = spec.get("palette") or [job["photo_rgb"]]*3

    def tone(base, slot, influence):
        if not reference[slot]:
            return base
        return [round(a*(1-influence) + b*influence) for a, b in zip(base, reference[slot])]

    return {
        "wood": packed_material("朱漆 · 木理", tone((156, 53, 29), 0, .30), .55, "wood"),
        "amber": packed_material("栗木 · 赭石", tone((156, 89, 46), 0, .22), .69, "wood"),
        "tile": packed_material("板瓦 · 玄青", tone((42, 58, 66), 1, .23), .72),
        "glaze": packed_material("脊瓦 · 苍灰", tone((71, 91, 97), 1, .27), .54),
        "stone": packed_material("柱础 · 云石", tone((166, 161, 149), 2, .28), .86),
        "jade": packed_material("石绿 · 青碧", (45, 113, 103), .58, "wood"),
        "dark": packed_material("乌木 · 檀棕", (64, 39, 29), .58, "wood"),
        "paper": packed_material("隔扇 · 纱绢", (218, 187, 136), .88),
        "plaster": packed_material("墙体 · 石灰", (222, 213, 185), .85),
        "gold": packed_material("鎏金 · 铜饰", (229, 166, 77), .36, "metal", .56),
    }


def meshes():
    return [ob for ob in bpy.context.scene.objects if ob.type == "MESH"]


def points(objects):
    return [ob.matrix_world @ Vector(p) for ob in objects for p in ob.bound_box]


def bounds(objects):
    coords = np.asarray(points(objects))
    if not np.isfinite(coords).all():
        raise ValueError("Invalid coordinates")
    return coords.min(axis=0), coords.max(axis=0)


def project_uv(mesh, density=1):
    """Tile color textures by each face's dominant plane. Preserve valid imported UVs."""
    uv = mesh.uv_layers.active
    if uv is None:
        uv = mesh.uv_layers.new(name="UVMap", do_init=False)
    layer = uv.data
    repaired = 0
    for face in mesh.polygons:
        indices = face.loop_indices
        if mode == "import":
            a, b, c = (layer[j].uv for j in indices[:3])
            if abs((b-a).cross(c-a)) > 1e-10:
                continue
        drop = max(range(3), key=lambda i: abs(face.normal[i]))
        u, v = [i for i in range(3) if i != drop]
        if ("柱身" in mesh.name or "檐柱" in mesh.name) and v == 2:
            u, v = v, u
        for j in indices:
            p = mesh.vertices[mesh.loops[j].vertex_index].co
            layer[j].uv = p[u]*density, p[v]*density
        repaired += 1
    return repaired


def prepare_import():
    check(bpy.ops.import_scene.gltf(filepath=str(work / "source.glb"), import_pack_images=True,
                                    merge_vertices=False))
    objects = meshes()
    low, high = bounds(objects)
    span = high-low
    if min(span) < 1e-6 or max(span)/span[0] > 50 or max(span) > 100000:
        raise ValueError("Unsupported dimensions")
    transforms = [(ob, ob.matrix_world.copy()) for ob in objects]
    for ob, matrix in transforms:
        ob.parent = None
        ob.data.transform(matrix)
        if matrix.determinant() < 0:
            ob.data.flip_normals()
        ob.matrix_world = Matrix.Identity(4)
    for ob in list(bpy.context.scene.objects):
        if ob.type != "MESH":
            bpy.data.objects.remove(ob, do_unlink=True)
    welded = removed = preserved = 0
    for ob in objects:
        mesh = ob.data
        if optimized:
            bm = bmesh.new()
            bm.from_mesh(mesh)
            before = len(bm.verts)
            unusual = sum(len(e.link_faces) > 2 for e in bm.edges)
            bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=span[0]*1e-7)
            bmesh.ops.dissolve_degenerate(bm, edges=bm.edges[:], dist=span[0]*1e-8)
            # Contact between two closed shells can look like a weldable UV seam.
            # Keep the source seam instead of manufacturing new non-manifold edges.
            if sum(len(e.link_faces) > 2 for e in bm.edges) > unusual:
                bm.clear()
                bm.from_mesh(mesh)
                preserved += 1
            loose = [v for v in bm.verts if not v.link_faces]
            bmesh.ops.delete(bm, geom=loose, context="VERTS")
            welded += before - len(bm.verts)
            removed += len(mesh.polygons) - len(bm.faces)
            bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
            bm.to_mesh(mesh)
            bm.free()
        if not mesh.materials:
            mesh.materials.append(packed_material("补配 · 青石", (153, 143, 126)))
        for idx, material in enumerate(mesh.materials):
            if material is None:
                mesh.materials[idx] = packed_material("补配 · 云灰", (149, 142, 134))
    job["optimization"] = {"removed_vertices": welded, "removed_faces": removed,
                           "preserved_seams_objects": preserved}


def normalize():
    objects = meshes()
    bpy.context.view_layer.update()
    low, high = bounds(objects)
    if "form" in spec and mode in ("column", "dougong"):
        # Keep contact between fitted parts by changing the entire assembly about its origin.
        axis, key = (2, "height_ratio") if mode == "column" else (1, "depth_ratio")
        stretch = [1., 1., 1.]
        stretch[axis] = spec["form"][key] * (high[0]-low[0]) / (high[axis]-low[axis])
        transform = Matrix.Diagonal((*stretch, 1.))
        for obj in objects:
            obj.data.transform(transform)
            obj.data.update()
        bpy.context.view_layer.update()
        low, high = bounds(objects)
    factor = spec["width_m"] / (high[0]-low[0])
    center = (low+high)*.5
    center[2] = low[2]
    repairs = 0
    for obj in objects:
        mesh = obj.data
        repairs += project_uv(mesh, 5/(high[0]-low[0]) if mode == "import" else 1.2)
        # Editable local pivots. Recenter the assembly and apply a uniform scale.
        pivot = sum((Vector(p) for p in obj.bound_box), Vector())/8
        mesh.transform(Matrix.Scale(factor, 4) @ Matrix.Translation(-pivot))
        obj.location = (pivot - Vector(center))*factor
        mesh.update()
    if mode == "import":
        job["uv_repaired_faces"] = repairs
    bpy.context.view_layer.update()
    return objects


def studio(scene, objects):
    low, high = bounds(objects)
    center = Vector((low+high)/2)
    extent = max(high-low)
    cam = bpy.data.objects.new("审查视角", bpy.data.cameras.new("正交"))
    scene.collection.objects.link(cam)
    scene.camera = cam
    view = Vector((.57, -1, .31 if mode == "hall" else (.19 if mode == "column" else .4))).normalized()
    cam.location = center + view*(extent*3)
    cam.rotation_euler = (-view).to_track_quat("-Z", "Y").to_euler()
    cam.data.type = "ORTHO"
    cam.data.clip_start = extent*.002
    cam.data.clip_end = extent*15
    bpy.context.view_layer.update()
    inv = cam.matrix_world.inverted()
    coords = np.asarray([inv @ v for v in points(objects)])
    w, h, _ = np.ptp(coords, axis=0)
    cam.data.ortho_scale = max(w, h*1.5)*1.08
    scene.world = bpy.data.worlds.new("素白背景")
    scene.world.use_nodes = True
    bg = scene.world.node_tree.nodes.get("Background")
    bg.inputs[0].default_value = (.83, .87, .95, 1)
    bg.inputs[1].default_value = .53
    for name, xyz, energy, color, size in [
            ("主光", (-.74, -1.2, 1.55), 76, (1, .88, .73), .78),
            ("补光", (1.3, -.8, .53), 29, (.86, .92, 1), 1.1),
            ("轮廓光", (.5, 1, 1.18), 53, (1, .93, .83), .9)]:
        light = bpy.data.lights.new(name, "AREA")
        light.energy = energy*extent**2
        light.shape = "DISK"
        light.size = extent*size
        light.color = color
        ob = bpy.data.objects.new(name, light)
        scene.collection.objects.link(ob)
        ob.location = center + Vector(xyz)*extent
        ob.rotation_euler = (center-ob.location).to_track_quat("-Z", "Y").to_euler()
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 6
    scene.cycles.max_bounces = 3
    scene.cycles.use_denoising = True
    scene.render.resolution_x, scene.render.resolution_y = 960, 640
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.filepath = "//preview.png"
    scene.view_settings.look = "AgX - Medium High Contrast"
    return extent


def main():
    check(bpy.ops.wm.read_factory_settings(use_empty=True))
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1
    if mode == "import":
        prepare_import()
    else:
        materials = finishes()
        if mode == "hall":
            hall(materials, optimized, spec["bays"], spec.get("form"))
        else:
            (dougong if mode == "dougong" else column)(materials, optimized)
    objects = normalize()
    for image in bpy.data.images:
        if image.users and image.source == "FILE" and not image.packed_file:
            image.pack()
    check(bpy.ops.export_scene.gltf(filepath=str(work / "model.glb"), export_format="GLB",
                                    export_animations=False, export_cameras=False, export_lights=False,
                                    export_yup=True, export_texcoords=True, export_materials="EXPORT"))
    extent = studio(scene, objects)
    scene["推测与复核"] = "教学推测模型，尺度与隐蔽部位待现场复核，不可用于施工。"
    scene["参数"] = json.dumps(spec, ensure_ascii=False)
    for area in bpy.context.screen.areas:
        if area.type == "VIEW_3D":
            area.spaces.active.region_3d.view_perspective = "CAMERA"
            area.spaces.active.shading.color_type = "MATERIAL"
            area.spaces.active.overlay.show_overlays = False
    check(bpy.ops.wm.save_as_mainfile(filepath=str(work / "model.blend"), compress=True))
    # The neutral floor belongs only to the preview, never to either model file.
    check(bpy.ops.mesh.primitive_plane_add(size=extent*80, location=(0, 0, -extent*.0001)))
    floor = bpy.data.materials.new("纸白")
    floor.diffuse_color = (.59, .56, .48, 1)
    bpy.context.object.data.materials.append(floor)
    scene.render.filepath = str(work / "preview.png")
    check(bpy.ops.render.render(write_still=True))
    (work / "job.json").write_text(json.dumps(job), "utf8")


if __name__ == "__main__":
    main()

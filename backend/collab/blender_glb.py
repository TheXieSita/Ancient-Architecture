"""Bounded static GLB subset. Only validated in-memory bytes reach the importer."""
from __future__ import annotations

import io
import json
import math
import struct

from PIL import Image

MAX_BYTES = 24 * 1024 * 1024


def _require(ok: bool):
    if not ok:
        raise ValueError("GLB 超出静态三角网格、内嵌贴图或资源限制。")


def _entry(items, n):
    _require(type(n) is int and 0 <= n < len(items))
    return items[n]


def _check_keys(obj, allowed):
    _require(isinstance(obj, dict) and set(obj) <= set(allowed.split()))
    if "name" in obj:
        name = obj["name"]
        _require(isinstance(name, str) and len(name) <= 180 and name.isprintable())


def _vector(values, n, limit=10000):
    _require(isinstance(values, list) and len(values) == n and
             all(type(v) in (int, float) and math.isfinite(v) and abs(v) <= limit for v in values))


def _natural(n):
    _require(type(n) is int and n >= 0)
    return n


def _inspect(data: bytes) -> dict:
    _require(32 <= len(data) <= MAX_BYTES)
    magic, version, length, js, kind = struct.unpack_from("<4s4I", data)
    _require((magic, version, length, kind) == (b"glTF", 2, len(data), 0x4E4F534A))
    _require(js % 4 == 0 and js <= 2 * 1024**2)
    size, chunk = struct.unpack_from("<II", data, 20 + js)
    _require(size % 4 == 0 and chunk == 0x004E4942 and 28 + js + size == len(data))
    raw = memoryview(data)[28 + js:]
    doc = json.loads(data[20:20 + js].decode("utf8"))
    _check_keys(doc, "asset scene scenes nodes meshes materials textures samplers "
                     "images accessors bufferViews buffers")
    _check_keys(doc["asset"], "version generator copyright minVersion")
    _require(doc["asset"]["version"] == "2.0")
    for key, cap in (("scenes", 1), ("buffers", 1), ("nodes", 1200), ("meshes", 1200),
                     ("materials", 128), ("textures", 128), ("samplers", 128),
                     ("images", 64), ("accessors", 12000), ("bufferViews", 12064)):
        items = doc.setdefault(key, [])
        _require(isinstance(items, list) and len(items) <= cap)
    buffers, views = doc["buffers"], doc["bufferViews"]
    _check_keys(buffers[0], "byteLength name")
    bsize = _natural(buffers[0]["byteLength"])
    _require(0 <= size - bsize <= 3)
    for v in views:
        _check_keys(v, "buffer byteLength byteOffset target name")
        _require(_natural(v["buffer"]) == 0 and
                 _natural(v.get("byteOffset", 0)) + _natural(v["byteLength"]) <= bsize)

    # Only embedded, bounded PNG/JPEG. No URIs, compression extensions or scripts.
    pixels = 0
    for img in doc["images"]:
        _check_keys(img, "name mimeType bufferView")
        v = _entry(views, img["bufferView"])
        offset = v.get("byteOffset", 0)
        with Image.open(io.BytesIO(raw[offset:offset + v["byteLength"]]), formats=["PNG", "JPEG"]) as im:
            _require(img["mimeType"] == Image.MIME[im.format] and max(im.size) <= 4096)
            pixels += im.width * im.height
            _require(pixels <= 16_777_216 and getattr(im, "n_frames", 1) == 1)
            im.verify()
    for sampler in doc["samplers"]:
        _check_keys(sampler, "name magFilter minFilter wrapS wrapT")
    for tex in doc["textures"]:
        _check_keys(tex, "name source sampler")
        _entry(doc["images"], tex["source"])
        if "sampler" in tex:
            _entry(doc["samplers"], tex["sampler"])
    for mat in doc["materials"]:
        _check_keys(mat, "name pbrMetallicRoughness doubleSided")
        pbr = mat.get("pbrMetallicRoughness", {})
        _check_keys(pbr, "baseColorTexture baseColorFactor metallicFactor roughnessFactor")
        if "baseColorTexture" in pbr:
            tex = pbr["baseColorTexture"]
            _check_keys(tex, "index texCoord")
            _require(tex.get("texCoord", 0) == 0)
            _entry(doc["textures"], tex["index"])
        if "baseColorFactor" in pbr:
            _vector(pbr["baseColorFactor"], 4, 1)
        _vector([pbr.get(k, 1) for k in ("metallicFactor", "roughnessFactor")], 2, 1)

    # One rooted static forest, no duplicate instances or unreachable payloads.
    scene = _entry(doc["scenes"], doc.get("scene", 0))
    _check_keys(scene, "nodes name")
    seen, used = set(), set()

    def walk(index, depth):
        node = _entry(doc["nodes"], index)
        _require(depth <= 16 and index not in seen)
        seen.add(index)
        _check_keys(node, "name mesh children translation rotation scale matrix")
        for key, length in (("translation", 3), ("rotation", 4), ("scale", 3), ("matrix", 16)):
            if key in node:
                _vector(node[key], length)
        if "mesh" in node:
            _entry(doc["meshes"], node["mesh"])
            _require(node["mesh"] not in used)
            used.add(node["mesh"])
        for child in node.get("children", []):
            walk(child, depth + 1)

    for index in scene["nodes"]:
        walk(index, 0)
    _require(len(seen) == len(doc["nodes"]) and 0 < len(used) == len(doc["meshes"]))

    checked = {}
    total = 0
    for i, acc in enumerate(doc["accessors"]):
        _check_keys(acc, "name bufferView byteOffset count type componentType min max")
        v = _entry(views, acc["bufferView"])
        shape, kind, count = acc["type"], acc["componentType"], _natural(acc["count"])
        fmt = {"SCALAR": {5121: "B", 5123: "H", 5125: "I"},
               "VEC2": {5126: "ff"}, "VEC3": {5126: "fff"}}[shape][kind]
        off = _natural(acc.get("byteOffset", 0))
        size = struct.calcsize("<" + fmt) * count
        total += size
        _require(count > 0 and off + size <= v["byteLength"] and total <= MAX_BYTES * 2)
        off += v.get("byteOffset", 0)
        _require(off % struct.calcsize("<" + fmt[0]) == 0)
        values = struct.iter_unpack("<" + fmt, raw[off:off + size])
        maximum = None
        if shape == "SCALAR":
            maximum = max(values)[0]
        else:
            _require(all(abs(x) <= 100000 for row in values for x in row))
        checked[i] = (shape, count, maximum)

    def array(index, shape):
        _entry(doc["accessors"], index)
        actual, count, maximum = checked[index]
        _require(actual == shape)
        return count, maximum

    vertices = triangles = 0
    for mesh in doc["meshes"]:
        _check_keys(mesh, "primitives name")
        _require(0 < len(mesh["primitives"]) <= 128)
        for part in mesh["primitives"]:
            _check_keys(part, "mode indices attributes material")
            _require(part.get("mode", 4) == 4)
            attrs = part["attributes"]
            _check_keys(attrs, "POSITION NORMAL TEXCOORD_0")
            n, _ = array(attrs["POSITION"], "VEC3")
            for key, shape in (("NORMAL", "VEC3"), ("TEXCOORD_0", "VEC2")):
                if key in attrs:
                    _require(array(attrs[key], shape)[0] == n)
            count = n
            if "indices" in part:
                count, maximum = array(part["indices"], "SCALAR")
                _require(maximum < n)
            if "material" in part:
                _entry(doc["materials"], part["material"])
            _require(count % 3 == 0)
            vertices += n
            triangles += count // 3
            _require(vertices <= 600000 and triangles <= 250000)
    return {"bytes": len(data), "triangles": triangles, "vertices": vertices,
            "components": len(used), "materials": len(doc["materials"]), "images": len(doc["images"])}


def inspect_glb(data: bytes) -> dict:
    try:
        return _inspect(data)
    except (KeyError, IndexError, TypeError, ValueError, OverflowError, AttributeError, RuntimeError,
            RecursionError, OSError, SyntaxError, struct.error, Image.DecompressionBombError) as exc:
        raise ValueError("仅支持 24 MiB 内的静态 GLB 2.0 三角网格和内嵌 PNG/JPEG，请先检查文件。") from exc

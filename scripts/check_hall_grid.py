"""离线复核听雨轩教学模型。默认只读，--write 仅首次创建证据文件。"""
import argparse
import ast
import hashlib
import json
import math
import operator
from pathlib import Path
import re
import struct

ROOT = Path(__file__).resolve().parents[1]
EXAMPLES = ROOT / "frontend/public/examples"
VIEWER = ROOT / "frontend/src/features/viewer"
OUTPUT = ROOT / "backend/data/hall_grid.v1.json"
SHAFT = "柱网·朱漆梁柱"
TILE = "屋面·黛瓦"


def require(ok, message):
    if not ok:
        raise ValueError(message)


def design():
    """只解析生成器的柱网参数，不导入或执行建模脚本。"""
    tree = ast.parse((ROOT / "scripts/build_song_hall.py").read_text("utf-8"))
    values = {}

    def number(expr):
        if isinstance(expr, ast.Name):
            return values[expr.id]
        if isinstance(expr, ast.BinOp):
            op = {ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul}[type(expr.op)]
            return op(number(expr.left), number(expr.right))
        return ast.literal_eval(expr)

    for stmt in tree.body:
        if isinstance(stmt, ast.Assign) and isinstance(stmt.targets[0], ast.Name):
            key = stmt.targets[0].id
            if key in ("Y_FLOOR", "Y_COL_BOT", "Y_EAVE"):
                values[key] = number(stmt.value)
    body, = [s.body for s in tree.body if isinstance(s, ast.FunctionDef) and s.name == "build_body_and_veranda"]
    start = [ast.unparse(s) for s in body].index("part('Columns')")
    front, rows, sides = body[start + 1:start + 4]
    require(ast.unparse(front.targets[0]) == ast.unparse(rows.iter) == "front_xs", "前廊参数已改变")
    xs = ast.literal_eval(front.value)
    expected = {}
    for loop, coords in ((rows, xs), (sides, ast.literal_eval(sides.iter))):
        for coord in coords:
            values[loop.target.id] = coord
            for stmt in loop.body:
                call = stmt.value
                if call.func.id == "column_base":
                    continue
                require(call.func.id == "cylinder" and number(call.args[0]) == 5, "柱身构造已改变")
                x, z, y0, y1, r0, r1 = (round(number(a), 6) for a in call.args[1:7])
                require((x, z) not in expected, "生成脚本有重合柱心")
                expected[x, z] = [(y0, r0), (y1, r1)]
    return expected, list(xs)


def indexed_points(raw):
    """仅支持这四份 GLB 的静态原位、紧密排列顶点和 16 位柱身索引。"""
    magic, version, total, size, tag = struct.unpack_from("<4sIII4s", raw)
    require((magic, version, total, tag) == (b"glTF", 2, len(raw), b"JSON"), "GLB 文件头错误")
    doc = json.loads(raw[20:20 + size])
    length, tag = struct.unpack_from("<I4s", raw, 20 + size)
    data = memoryview(raw)[28 + size:]
    require(tag == b"BIN\0" and length == len(data) and doc["buffers"] == [{"byteLength": length}],
            "GLB 二进制段错误")

    def primitive(path, material):
        children = doc["scenes"][doc["scene"]]["nodes"]
        for name in path.split("/"):
            matches = [doc["nodes"][i] for i in children if doc["nodes"][i]["name"] == name]
            require(len(matches) == 1, f"{path} 的 {name} 节点缺失或重复")
            node = matches[0]
            require(set(node) <= {"name", "mesh", "children"}, f"{name} 出现未处理的节点变换")
            children = node.get("children", [])
        parts = doc["meshes"][node["mesh"]]["primitives"]
        matches = [p for p in parts if doc["materials"][p["material"]]["name"] == material]
        require(len(matches) == 1, f"{path} 的 {material} 材质槽缺失或重复")
        part = matches[0]
        require(part.get("mode", 4) == 4 and doc["accessors"][part["indices"]]["count"] > 0
                and doc["accessors"][part["attributes"]["POSITION"]]["count"] > 0, f"{material} 缺少网格")
        return part

    def read(index, kind, component, fmt):
        acc = doc["accessors"][index]
        view = doc["bufferViews"][acc["bufferView"]]
        step = struct.calcsize(fmt)
        require(acc["type"] == kind and acc["componentType"] == component and "sparse" not in acc
                and view["buffer"] == 0 and view.get("byteStride", step) == step, "顶点或索引格式改变")
        base = view.get("byteOffset", 0)
        start = base + acc.get("byteOffset", 0)
        end = start + acc["count"] * step
        require(0 <= base <= start < end <= base + view["byteLength"] <= length, "顶点或索引越界")
        return struct.iter_unpack(fmt, data[start:end])

    primitive("SongHall/Roof/Tiles", TILE)
    part = primitive("SongHall/Architecture/Columns", SHAFT)
    positions = list(read(part["attributes"]["POSITION"], "VEC3", 5126, "<fff"))
    return {positions[i] for i, in read(part["indices"], "SCALAR", 5123, "<H")}


def groups(points, axis):
    # 这些模型的最大柱径为 0.192 m，最近两排柱面间仍相隔 0.61 m 以上。
    result = []
    for point in sorted(points, key=lambda p: p[axis]):
        if not result or point[axis] - result[-1][-1][axis] > 0.3:
            result.append([])
        result[-1].append(point)
    return result


def measure(points):
    """先沿 Z 分排，再沿 X 分柱。由轮廓两端取中点，避免接缝重复顶点影响柱心。"""
    measured = {}
    for row in groups(points, 2):
        for column in groups(row, 0):
            xs, ys, zs = zip(*column)
            x, z = (round((min(v) + max(v)) / 2, 6) for v in (xs, zs))
            profile = {(round(b, 6), round(math.hypot(a - x, c - z), 6)) for a, b, c in column}
            require(len(column) >= 16 and len(profile) == 2 and min(ys) < max(ys), f"柱身异常 {(x, z)}")
            measured[x, z] = sorted(profile)
    return measured


def labels():
    hall = (VIEWER / "hall.ts").read_text("utf-8")
    state = (VIEWER / "viewerState.ts").read_text("utf-8")
    parts = ast.literal_eval(hall.split("export const parts =", 1)[1].split("as const", 1)[0].strip())
    roof, = [p for p in parts if p[0] == "歇山屋顶"]
    drip, = [p for p in parts if p[0] == "瓦当与滴水"]
    require(roof[5] == drip[5] == "Roof" and "屋面·" + roof[3] == TILE, "歇山屋顶材质标注不符")
    tiles = ["筒瓦", "板瓦"]
    require(all(t in drip[4] for t in tiles) and "歇山屋顶" in state
            and re.search(r"黛瓦\s*:\s*['\"]屋面筒板瓦", state), "瓦件讲解标注不符")
    return roof[0], [roof[3], *tiles]


def evidence():
    expected, front = design()
    sources = []
    for quality in ("standard", "mobile", "ultra", "blender"):
        stem = "song-hall" + ("" if quality == "standard" else "-" + quality)
        path = EXAMPLES / (stem + ".glb")
        case = json.loads((EXAMPLES / (stem + "-case.json")).read_bytes())
        raw = path.read_bytes()
        source = dict(quality=quality, file=path.name, bytes=len(raw), sha256=hashlib.sha256(raw).hexdigest())
        title = "听雨轩 · 宋式园林书斋" + ("（Blender 精修）" if quality == "blender" else "")
        require(case["title"] == title and all(case[k] == v for k, v in source.items()),
                f"{stem} 清单不符")
        grid = measure(indexed_points(raw))
        require(grid == expected, f"{stem} 柱心、柱身标高或半径与生成脚本不符")
        sources.append(source)

    # hall.ts 的正面朝 +Z。只取前廊相邻柱心间距，不把山墙中柱算进开间。
    rows = [dict(z_m=z, x_m=sorted(x for x, depth in grid if depth == z))
            for z in sorted({depth for _, depth in grid}, reverse=True)]
    xs = rows[0]["x_m"]
    require(xs == front, "前廊柱心不符")
    heights, = {tuple(y for y, radius in profile) for profile in grid.values()}
    roof, tiles = labels()
    return dict(version=1, columns=len(grid), front_x_m=xs, front_z_m=rows[0]["z_m"],
                bays=len(xs) - 1, bay_widths_m=[round(b - a, 6) for a, b in zip(xs, xs[1:])],
                rows=rows, shaft_y_m=list(heights), column_material=SHAFT, roof_label=roof,
                tile_material=TILE, tile_labels=tiles, source=sources)


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--write", action="store_true", help="首次生成，文件已存在时拒绝覆盖")
    args = parser.parse_args()
    result = evidence()
    data = json.dumps(result, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8")
    if args.write:
        with OUTPUT.open("xb") as out:
            out.write(data)
    require(OUTPUT.read_bytes() == data, "证据文件与本次实测结果不一致")
    print(f"听雨轩四版核验通过，共 {result['columns']} 根立柱，前廊柱心 {result['front_x_m']} m，"
          f"正面 {result['bays']} 开间，{result['roof_label']}，{'、'.join(result['tile_labels'])}。")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, IndexError, TypeError, AttributeError, SyntaxError, struct.error) as error:
        raise SystemExit(f"核验失败：{error}") from error

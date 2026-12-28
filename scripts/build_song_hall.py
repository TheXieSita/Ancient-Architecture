"""
典藏古建版 · 宋式歇山飞檐古建「听雨轩」程序化 3D 模型生成器（原创教学模型，非照片重建）
直接输出标准 glTF 2.0 二进制文件（.glb），内置程序化 PBR 纹理与「听雨轩」鎏金匾额贴图。
"""

import io
import json
import math
import random
import struct
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

# ---------------- 材质库 ----------------
# (名称, 主色RGB, 粗糙度, 金属度, 纹理模式, 自发光RGB或None)
MAT_SPECS = [
    ("黛瓦", (64, 72, 76), 0.72, 0.04, "tile", None),  # 0
    ("瓦脊灰陶", (88, 92, 90), 0.82, 0.02, "tile", None),  # 1
    ("粉墙", (215, 208, 189), 0.94, 0.00, "plaster", None),  # 2
    ("青石台基", (138, 139, 132), 0.90, 0.00, "stone", None),  # 3
    ("深青石", (102, 105, 101), 0.88, 0.00, "stone", None),  # 4
    ("朱漆梁柱", (123, 48, 33), 0.68, 0.01, "wood", None),  # 5
    ("栗木构架", (96, 66, 46), 0.74, 0.02, "wood", None),  # 6
    ("乌木收边", (56, 42, 33), 0.68, 0.02, "wood", None),  # 7
    ("青绿彩画", (54, 102, 92), 0.70, 0.04, "painted", None),  # 8
    ("素窗纸", (180, 162, 130), 0.88, 0.00, "paper", (0.028, 0.018, 0.01)),  # 9 微微透暖光
    ("窗内暗面", (42, 46, 44), 0.92, 0.00, "plain", None),  # 10
    ("鎏金铜饰", (196, 152, 72), 0.34, 0.78, "metal", None),  # 11
    ("朱砂灯绢", (160, 67, 39), 0.65, 0.00, "paper", (0.42, 0.13, 0.05)),  # 12 暖光宫灯
    ("听雨轩匾额", (34, 42, 44), 0.46, 0.08, "plaque", None),  # 13 专用匾额贴图
    ("庭院浅青石", (164, 162, 151), 0.92, 0.00, "stone", None),  # 14
    ("庭院深青石", (144, 143, 134), 0.92, 0.00, "stone", None),  # 15
    ("青瓷花缸", (112, 142, 132), 0.36, 0.05, "glaze", None),  # 16 宋瓷釉面
    ("苍竹绿叶", (66, 102, 62), 0.78, 0.00, "leaf", None),  # 17
    ("嫩竹浅叶", (96, 128, 74), 0.80, 0.00, "leaf", None),  # 18
    ("古梅枝干", (72, 56, 46), 0.88, 0.00, "wood", None),  # 19
    ("红梅花簇", (196, 76, 86), 0.76, 0.00, "paper", None),  # 20
    ("太湖石", (154, 152, 142), 0.86, 0.00, "stone", None),  # 21
    ("盆土苔藓", (76, 74, 54), 0.96, 0.00, "stone", None),  # 22
]

MAT_SPECS.extend(
    [("雨青瓦当", (70, 79, 81), 0.86, 0, "tile", None), ("梅蕊", (239, 189, 105), 0.75, 0, "plain", None)]
)
parts = {}
pivots = {}
quality = 1


def part(path):
    global faces
    if "/" not in path:
        path = "Architecture/" + path
    faces = parts.setdefault(path, [[] for _ in MAT_SPECS])


# ---------------- 几何构建原语 ----------------
def face(mat: int, pts, toward, uvs=None):
    if len(pts) < 3:
        return
    a, b, c = pts[:3]
    u = (b[0] - a[0], b[1] - a[1], b[2] - a[2])
    v = (c[0] - a[0], c[1] - a[1], c[2] - a[2])
    n = (u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0])
    mag = math.hypot(*n)
    if mag < 1e-10:
        return
    if n[0] * toward[0] + n[1] * toward[1] + n[2] * toward[2] < 0:
        pts = pts[::-1]
        if uvs is not None:
            uvs = uvs[::-1]
        n = (-n[0], -n[1], -n[2])
    nx, ny, nz = n[0] / mag, n[1] / mag, n[2] / mag
    if uvs is None and MAT_SPECS[mat][4] == "wood":
        axes = sorted(range(3), key=lambda i: max(p[i] for p in pts) - min(p[i] for p in pts), reverse=True)
        uvs = [(p[axes[1]] * 1.4, p[axes[0]] * 0.65) for p in pts]
    for k in range(1, len(pts) - 1):
        for idx in (0, k, k + 1):
            x, y, z = pts[idx]
            if uvs is not None:
                uu, vv = uvs[idx]
            else:
                uu, vv = (
                    (z * 0.9, y * 0.9) if abs(nx) > 0.82 else (x * 0.9, (z if abs(ny) > 0.55 else y) * 0.9)
                )
            faces[mat].append((x, y, z, nx, ny, nz, uu, vv))


def quad_smooth(mat: int, p0, p1, p2, p3, n0, n1, n2, n3):
    def norm(v):
        m = math.hypot(*v)
        return (v[0] / m, v[1] / m, v[2] / m) if m > 1e-10 else (0.0, 1.0, 0.0)

    pts = [p0, p1, p2, p3]
    ns = [norm(n0), norm(n1), norm(n2), norm(n3)]
    # 旋转体与任意轴线管的环绕顺序不同。法线和三角形正面必须一致。
    a, b = [tuple(pt[k] - p0[k] for k in range(3)) for pt in (p1, p2)]
    cross = (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])
    reverse = sum(c * d for c, d in zip(cross, n0)) < 0
    for tri in ((0, 1, 2), (0, 2, 3)):
        if reverse:
            tri = tri[::-1]
        for idx in tri:
            x, y, z = pts[idx]
            nx, ny, nz = ns[idx]
            uv = (x * 0.8, z * 0.8) if abs(ny) > 0.55 else (x * 0.8 + z * 0.8, y * 0.8)
            faces[mat].append((x, y, z, nx, ny, nz, uv[0], uv[1]))


def box(mat: int, x0, y0, z0, x1, y1, z1):
    x0, x1 = sorted((x0, x1))
    y0, y1 = sorted((y0, y1))
    z0, z1 = sorted((z0, z1))
    for x, s in ((x0, -1), (x1, 1)):
        face(mat, [(x, y0, z0), (x, y1, z0), (x, y1, z1), (x, y0, z1)], (s, 0, 0))
    for z, s in ((z0, -1), (z1, 1)):
        face(mat, [(x0, y0, z), (x1, y0, z), (x1, y1, z), (x0, y1, z)], (0, 0, s))
    for y, s in ((y0, -1), (y1, 1)):
        face(mat, [(x0, y, z0), (x1, y, z0), (x1, y, z1), (x0, y, z1)], (0, s, 0))


def bevel_box(mat: int, x0, y0, z0, x1, y1, z1, b=0.014):
    b = min(b, (x1 - x0) * 0.22, (y1 - y0) * 0.22, (z1 - z0) * 0.22)
    if b < 0.003:
        box(mat, x0, y0, z0, x1, y1, z1)
        return

    def ring(y, inset):
        a, c, d, e = x0 + inset, x1 - inset, z0 + inset, z1 - inset
        k = b * 0.65
        return [
            (a + k, y, d),
            (c - k, y, d),
            (c, y, d + k),
            (c, y, e - k),
            (c - k, y, e),
            (a + k, y, e),
            (a, y, e - k),
            (a, y, d + k),
        ]

    r0, r1, r2 = ring(y0, 0), ring(y1 - b, 0), ring(y1, b)
    face(mat, r0, (0, -1, 0))
    face(mat, r2, (0, 1, 0))
    cx, cz = (x0 + x1) * 0.5, (z0 + z1) * 0.5
    for lo, hi in ((r0, r1), (r1, r2)):
        for i in range(8):
            j = (i + 1) % 8
            mx = (lo[i][0] + lo[j][0]) * 0.5 - cx
            mz = (lo[i][2] + lo[j][2]) * 0.5 - cz
            face(mat, [lo[i], lo[j], hi[j], hi[i]], (mx, 0.25 if lo is r1 else 0.0, mz))


def cylinder(mat: int, cx, cz, y0, y1, r0, r1=None, segs=18, cap_top=True, cap_bot=True):
    if r1 is None:
        r1 = r0
    bot, top, dirs = [], [], []
    for i in range(segs):
        a = math.tau * i / segs
        dx, dz = math.cos(a), math.sin(a)
        dirs.append((dx, dz))
        bot.append((cx + dx * r0, y0, cz + dz * r0))
        top.append((cx + dx * r1, y1, cz + dz * r1))
    slope = (r0 - r1) / max(1e-6, y1 - y0)
    for i in range(segs):
        j = (i + 1) % segs
        n0 = (dirs[i][0], slope, dirs[i][1])
        n1 = (dirs[j][0], slope, dirs[j][1])
        quad_smooth(mat, bot[i], bot[j], top[j], top[i], n0, n1, n1, n0)
    if cap_bot and r0 > 1e-4:
        face(mat, bot, (0, -1, 0))
    if cap_top and r1 > 1e-4:
        face(mat, top, (0, 1, 0))


def lathe(mat: int, cx, cz, profile, segs=24, cap_bot=True, cap_top=True):
    """旋转体（柱础、花缸、灯笼、望柱莲花头）。profile = [(y, r), ...]"""
    rings = []
    for y, r in profile:
        rings.append(
            [
                (cx + r * math.cos(math.tau * i / segs), y, cz + r * math.sin(math.tau * i / segs))
                for i in range(segs)
            ]
        )
    for k in range(len(profile) - 1):
        y0, r0 = profile[k]
        y1, r1 = profile[k + 1]
        dy, dr = y1 - y0, r1 - r0
        for i in range(segs):
            j = (i + 1) % segs
            a0, a1 = math.tau * i / segs, math.tau * j / segs
            n0 = (math.cos(a0) * dy, -dr, math.sin(a0) * dy)
            n1 = (math.cos(a1) * dy, -dr, math.sin(a1) * dy)
            quad_smooth(mat, rings[k][i], rings[k][j], rings[k + 1][j], rings[k + 1][i], n0, n1, n1, n0)
    if cap_bot and profile[0][1] > 1e-4:
        face(mat, rings[0], (0, -1, 0))
    if cap_top and profile[-1][1] > 1e-4:
        face(mat, rings[-1], (0, 1, 0))


def tube(mat: int, p0, p1, r0, r1=None, segs=8):
    """任意方向圆管（檐椽、竹竿、梅枝、脊梁）。"""
    if r1 is None:
        r1 = r0
    dx, dy, dz = p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]
    L = math.hypot(dx, dy, dz)
    if L < 1e-6:
        return
    ax = (dx / L, dy / L, dz / L)
    up = (1, 0, 0) if abs(ax[0]) < 0.75 else (0, 0, 1)
    ux = ax[1] * up[2] - ax[2] * up[1]
    uy = ax[2] * up[0] - ax[0] * up[2]
    uz = ax[0] * up[1] - ax[1] * up[0]
    um = math.hypot(ux, uy, uz)
    u = (ux / um, uy / um, uz / um)
    v = (ax[1] * u[2] - ax[2] * u[1], ax[2] * u[0] - ax[0] * u[2], ax[0] * u[1] - ax[1] * u[0])
    ring0, ring1, dirs = [], [], []
    for i in range(segs):
        ang = math.tau * i / segs
        ca, sa = math.cos(ang), math.sin(ang)
        d = (u[0] * ca + v[0] * sa, u[1] * ca + v[1] * sa, u[2] * ca + v[2] * sa)
        dirs.append(d)
        ring0.append((p0[0] + d[0] * r0, p0[1] + d[1] * r0, p0[2] + d[2] * r0))
        ring1.append((p1[0] + d[0] * r1, p1[1] + d[1] * r1, p1[2] + d[2] * r1))
    for i in range(segs):
        j = (i + 1) % segs
        quad_smooth(mat, ring0[i], ring0[j], ring1[j], ring1[i], dirs[i], dirs[j], dirs[j], dirs[i])
    face(mat, ring0, (-ax[0], -ax[1], -ax[2]))
    face(mat, ring1, ax)


# ---------------- 1. 庭院与青石须弥台基 ----------------
Y_COURT = 0.06
Y_FLOOR = 0.58


def build_courtyard_and_plinth():
    # 庭院基层底板
    box(4, -4.35, 0.0, -2.95, 4.35, 0.04, 3.55)
    # 庭院铺石格（轻微分色，留细缝）
    xs = [-4.25 + i * 0.85 + (0.11 * math.sin(i * 4) if 0 < i < 10 else 0) for i in range(11)]
    zs = [-2.85 + j * 0.79 for j in range(9)]
    for ix in range(len(xs) - 1):
        for iz in range(len(zs) - 1):
            x0, x1 = xs[ix], xs[ix + 1]
            z0, z1 = zs[iz], zs[iz + 1]
            # 跳过被台基完整覆盖的内部区域，减面数
            if x0 >= -3.05 and x1 <= 3.05 and z0 >= -1.85 and z1 <= 2.05:
                continue
            mat = 14 if (ix * 13 + iz * 17) % 5 == 0 else 15
            bevel_box(mat, x0 + 0.008, 0.035, z0 + 0.008, x1 - 0.008, Y_COURT, z1 - 0.008, 0.008)
    # 四周青石压边石缘
    bevel_box(4, -4.38, 0.0, -2.98, 4.38, 0.10, -2.85, 0.012)
    bevel_box(4, -4.38, 0.0, 3.47, 4.38, 0.10, 3.60, 0.012)
    bevel_box(4, -4.38, 0.0, -2.85, -4.25, 0.10, 3.47, 0.012)
    bevel_box(4, 4.25, 0.0, -2.85, 4.38, 0.10, 3.47, 0.012)

    part("Foundation")
    # 须弥座台基
    bevel_box(3, -3.22, Y_COURT, -2.02, 3.22, 0.18, 2.22, 0.016)
    box(4, -3.10, 0.168, -1.90, 3.10, 0.452, 2.10)
    # 束腰四周浮雕石柱分隔
    for x in (-2.55, -1.75, -0.95, 0.0, 0.95, 1.75, 2.55):
        box(3, x - 0.055, 0.19, 2.09, x + 0.055, 0.43, 2.13)
        box(3, x - 0.055, 0.19, -1.93, x + 0.055, 0.43, -1.89)
    for z in (-1.35, -0.22, 0.92, 1.85):
        box(3, -3.13, 0.19, z - 0.055, -3.09, 0.43, z + 0.055)
        box(3, 3.09, 0.19, z - 0.055, 3.13, 0.43, z + 0.055)
    bevel_box(3, -3.20, 0.44, -2.00, 3.20, Y_FLOOR, 2.20, 0.018)

    # 正面四级垂带石阶
    part("Stairs")
    steps = 4
    for s in range(steps):
        y_top = Y_FLOOR - s * ((Y_FLOOR - Y_COURT) / steps)
        y_bot = Y_COURT - 0.008
        z_front = 2.08 + (s + 1) * 0.23
        z_back = 2.05 + s * 0.23
        bevel_box(14, -0.92, y_bot, z_back, 0.92, y_top, z_front, 0.010)
    # 两侧斜坡垂带石与抱鼓小石柱
    for side in (-1, 1):
        x0, x1 = (side * 0.92, side * 1.07) if side > 0 else (-1.07, -0.92)
        pts_l = [
            (x0, Y_COURT - 0.008, 2.06),
            (x0, Y_FLOOR + 0.04, 2.06),
            (x0, Y_COURT + 0.14, 3.04),
            (x0, Y_COURT - 0.008, 3.04),
        ]
        pts_r = [
            (x1, Y_COURT - 0.008, 2.06),
            (x1, Y_FLOOR + 0.04, 2.06),
            (x1, Y_COURT + 0.14, 3.04),
            (x1, Y_COURT - 0.008, 3.04),
        ]
        face(3, pts_l, (-1, 0, 0))
        face(3, pts_r, (1, 0, 0))
        face(3, [pts_l[1], pts_r[1], pts_r[2], pts_l[2]], (0, 1, 0.5))
        face(3, [pts_l[2], pts_r[2], pts_r[3], pts_l[3]], (0, 0, 1))
        lathe(
            3,
            (x0 + x1) * 0.5,
            2.98,
            [
                (Y_COURT + 0.13, 0.062),
                (Y_COURT + 0.18, 0.072),
                (Y_COURT + 0.24, 0.056),
                (Y_COURT + 0.27, 0.012),
            ],
            segs=16,
        )

    part("Railings")

    # 寻杖青石栏杆与莲花望柱
    def post(px, pz):
        bevel_box(3, px - 0.068, Y_FLOOR - 0.006, pz - 0.068, px + 0.068, Y_FLOOR + 0.50, pz + 0.068, 0.010)
        lathe(
            3,
            px,
            pz,
            [
                (Y_FLOOR + 0.50, 0.064),
                (Y_FLOOR + 0.535, 0.044),
                (Y_FLOOR + 0.585, 0.068),
                (Y_FLOOR + 0.635, 0.048),
                (Y_FLOOR + 0.675, 0.008),
            ],
            segs=16,
        )

    def rail_seg(ax, az, bx, bz):
        dx, dz = bx - ax, bz - az
        if abs(dx) >= abs(dz):
            x0, x1 = min(ax, bx), max(ax, bx)
            z = (az + bz) * 0.5
            bevel_box(
                3, x0 + 0.062, Y_FLOOR - 0.004, z - 0.052, x1 - 0.062, Y_FLOOR + 0.07, z + 0.052, 0.008
            )  # 地袱
            bevel_box(
                3, x0 + 0.062, Y_FLOOR + 0.42, z - 0.046, x1 - 0.062, Y_FLOOR + 0.48, z + 0.046, 0.010
            )  # 寻杖
            box(14, x0 + 0.064, Y_FLOOR + 0.062, z - 0.025, x1 - 0.064, Y_FLOOR + 0.428, z + 0.025)  # 栏板
            box(4, x0 + 0.14, Y_FLOOR + 0.13, z - 0.032, x1 - 0.14, Y_FLOOR + 0.36, z + 0.032)
            if quality:
                mid = (x0 + x1) / 2
                for k in range(12):

                    def node(j):
                        return (
                            mid + 0.113 * math.cos(j * math.tau / 12),
                            0.825 + 0.061 * math.sin(j * math.tau / 12),
                            z + math.copysign(0.042, z),
                        )

                    tube(3, node(k), node(k + 1), 0.009, segs=5)
            box(14, x0 + 0.17, Y_FLOOR + 0.16, z - 0.035, x1 - 0.17, Y_FLOOR + 0.33, z + 0.035)
        else:
            z0, z1 = min(az, bz), max(az, bz)
            x = (ax + bx) * 0.5
            bevel_box(
                3, x - 0.052, Y_FLOOR - 0.004, z0 + 0.062, x + 0.052, Y_FLOOR + 0.07, z1 - 0.062, 0.008
            )
            bevel_box(
                3, x - 0.046, Y_FLOOR + 0.42, z0 + 0.062, x + 0.046, Y_FLOOR + 0.48, z1 - 0.062, 0.010
            )
            box(14, x - 0.025, Y_FLOOR + 0.062, z0 + 0.064, x + 0.025, Y_FLOOR + 0.428, z1 - 0.064)
            box(4, x - 0.032, Y_FLOOR + 0.13, z0 + 0.14, x + 0.032, Y_FLOOR + 0.36, z1 - 0.14)
            box(14, x - 0.035, Y_FLOOR + 0.16, z0 + 0.17, x + 0.035, Y_FLOOR + 0.33, z1 - 0.17)

    # 前廊左右栏杆（留中间踏跺口）与左右侧栏杆
    for side in (-1, 1):
        xs_r = [side * 0.995, side * 2.04, side * 3.08]
        for px in xs_r:
            post(px, 2.08)
        for a, b in zip(xs_r, xs_r[1:]):
            rail_seg(a, 2.08, b, 2.08)
        zs_r = [2.08, 0.76, -0.56, -1.88]
        for pz in zs_r[1:]:
            post(side * 3.08, pz)
        for a, b in zip(zs_r, zs_r[1:]):
            rail_seg(side * 3.08, a, side * 3.08, b)

    # 背面完整青石栏杆
    back_xs = [-3.08, -1.85, -0.62, 0.62, 1.85, 3.08]
    for px in back_xs[1:-1]:
        post(px, -1.88)
    for a, b in zip(back_xs, back_xs[1:]):
        rail_seg(a, -1.88, b, -1.88)


# ---------------- 2. 柱网、柱础、雀替、墙体与隔扇门窗 ----------------
Y_COL_BOT = Y_FLOOR + 0.14
Y_BEAM = 2.52
Y_EAVE = 2.74


def column_base(cx, cz):
    cylinder(4, cx, cz, 0.697, 0.71, 0.144, segs=(16, 28, 48)[quality])
    bevel_box(4, cx - 0.165, Y_FLOOR, cz - 0.165, cx + 0.165, Y_FLOOR + 0.055, cz + 0.165, 0.010)
    lathe(
        3,
        cx,
        cz,
        [
            (Y_FLOOR + 0.055, 0.145),
            (Y_FLOOR + 0.090, 0.152),
            (Y_FLOOR + 0.125, 0.132),
            (Y_FLOOR + 0.145, 0.106),
        ],
        segs=18,
    )


def queti(cx, cz, dx_sign):
    """额枋下雕饰雀替。"""
    for step, (w, h) in enumerate(((0.24, 0.07), (0.17, 0.07), (0.10, 0.065))):
        x0 = cx + (0.08 if dx_sign > 0 else -0.08 - w)
        x1 = cx + (0.08 + w if dx_sign > 0 else -0.08)
        y1 = Y_BEAM - step * 0.068
        box(8 if step == 1 else 6, x0, y1 - h, cz - 0.042, x1, y1, cz + 0.042)


def palace_lantern(cx, cz, y_hang):
    """精致八瓣宫灯：实心挑梁铁钩锚固于额枋 + 顺弧贴腹鎏金灯筋 + 朱砂流苏。"""
    # 挑出灯钩横臂
    box(7, cx - 0.016, y_hang + 0.135, 1.92, cx + 0.016, y_hang + 0.168, cz + 0.024)
    box(11, cx - 0.018, y_hang + 0.128, cz - 0.018, cx + 0.018, y_hang + 0.172, cz + 0.018)
    # 垂直吊杆（从灯钩横臂下垂至灯顶）
    cylinder(7, cx, cz, y_hang - 0.01, y_hang + 0.145, 0.011, 0.011, 10)
    profile = [
        (y_hang - 0.36, 0.042),
        (y_hang - 0.34, 0.074),
        (y_hang - 0.31, 0.090),
        (y_hang - 0.25, 0.128),
        (y_hang - 0.18, 0.136),
        (y_hang - 0.11, 0.124),
        (y_hang - 0.05, 0.082),
        (y_hang - 0.02, 0.064),
        (y_hang, 0.036),
    ]
    lathe(12, cx, cz, profile[2:7], segs=20, cap_bot=False, cap_top=False)
    lathe(11, cx, cz, profile[0:3], segs=20)
    lathe(11, cx, cz, profile[6:9], segs=20)
    # 8 条多段顺弧鎏金灯筋
    rib_pts = [
        (y_hang - 0.31, 0.092),
        (y_hang - 0.25, 0.131),
        (y_hang - 0.18, 0.139),
        (y_hang - 0.11, 0.127),
        (y_hang - 0.05, 0.084),
    ]
    for k in range(8):
        a = k * math.tau / 8
        ca, sa = math.cos(a), math.sin(a)
        for (ya, ra), (yb, rb) in zip(rib_pts, rib_pts[1:]):
            tube(11, (cx + ca * ra, ya, cz + sa * ra), (cx + ca * rb, yb, cz + sa * rb), 0.0055, 0.0055, 6)
    # 底部流苏与金穗环
    lathe(11, cx, cz, [(y_hang - 0.39, 0.018), (y_hang - 0.36, 0.024)], segs=12)
    tube(12, (cx, y_hang - 0.385, cz), (cx, y_hang - 0.51, cz), 0.013, 0.006, 10)


def lattice_window(cx, cy, z, width, height, normal_z=1):
    """直棂与内套框格窗。"""
    hw, hh = width * 0.5, height * 0.5
    off = normal_z * 0.02
    # 窗内暗背与透光窗纸
    box(10, cx - hw + 0.02, cy - hh + 0.02, z - 0.025, cx + hw - 0.02, cy + hh - 0.02, z + 0.025)
    box(9, cx - hw + 0.03, cy - hh + 0.03, z + off - 0.012, cx + hw - 0.03, cy + hh - 0.03, z + off + 0.012)
    # 石窗台
    bevel_box(
        3, cx - hw - 0.08, cy - hh - 0.06, z - 0.05, cx + hw + 0.08, cy - hh, z + normal_z * 0.085, 0.010
    )
    # 外木框
    z_f = z + normal_z * 0.042
    t = 0.038
    box(6, cx - hw - t, cy - hh - 0.01, z - 0.03, cx - hw, cy + hh + t, z_f)
    box(6, cx + hw, cy - hh - 0.01, z - 0.03, cx + hw + t, cy + hh + t, z_f)
    box(6, cx - hw, cy + hh, z - 0.03, cx + hw, cy + hh + t, z_f)
    box(6, cx - hw, cy - hh - 0.01, z - 0.03, cx + hw, cy - hh + 0.03, z_f)
    # 直棂与内框
    zl = z + normal_z * 0.034
    box(7, cx - hw, cy - 0.011, zl - 0.010, cx + hw, cy + 0.011, zl + 0.010)
    for frac in (-0.405, -0.25, -0.125, 0, 0.125, 0.25, 0.405):
        xx = cx + frac * width
        box(7, xx - 0.011, cy - hh, zl - 0.012, xx + 0.011, cy + hh, zl + 0.012)
    # 内套框增加层次
    box(6, cx - hw * 0.72, cy - hh * 0.66, zl - 0.014, cx - hw * 0.72 + 0.022, cy + hh * 0.66, zl + 0.014)
    box(6, cx + hw * 0.72 - 0.022, cy - hh * 0.66, zl - 0.014, cx + hw * 0.72, cy + hh * 0.66, zl + 0.014)
    box(
        6,
        cx - hw * 0.72 + 0.022,
        cy + hh * 0.66 - 0.022,
        zl - 0.014,
        cx + hw * 0.72 - 0.022,
        cy + hh * 0.66,
        zl + 0.014,
    )
    box(
        6,
        cx - hw * 0.72 + 0.022,
        cy - hh * 0.66,
        zl - 0.014,
        cx + hw * 0.72 - 0.022,
        cy - hh * 0.66 + 0.022,
        zl + 0.014,
    )


def side_window(x, cy, cz, width, height, normal_x=1):
    """山墙侧窗（与前后窗同规格：青石台 + 暗背 + 透光窗纸 + 直棂双套框）。"""
    hw, hh = width * 0.5, height * 0.5
    off = normal_x * 0.020
    box(10, x - 0.022, cy - hh + 0.02, cz - hw + 0.02, x + 0.022, cy + hh - 0.02, cz + hw - 0.02)
    box(9, x + off - 0.011, cy - hh + 0.03, cz - hw + 0.03, x + off + 0.011, cy + hh - 0.03, cz + hw - 0.03)
    bevel_box(
        3, x - 0.04, cy - hh - 0.055, cz - hw - 0.07, x + normal_x * 0.082, cy - hh, cz + hw + 0.07, 0.010
    )
    xf = x + normal_x * 0.042
    t = 0.036
    box(6, x - 0.02, cy - hh - 0.01, cz - hw - t, xf, cy + hh + t, cz - hw)
    box(6, x - 0.02, cy - hh - 0.01, cz + hw, xf, cy + hh + t, cz + hw + t)
    box(6, x - 0.02, cy + hh, cz - hw, xf, cy + hh + t, cz + hw)
    box(6, x - 0.02, cy - hh - 0.01, cz - hw, xf, cy - hh + 0.028, cz + hw)
    xl = x + normal_x * 0.034
    box(7, xl - 0.010, cy - 0.011, cz - hw, xl + 0.010, cy + 0.011, cz + hw)
    for f in (-0.41, -0.24, -0.12, 0, 0.12, 0.24, 0.41):
        box(7, xl - 0.012, cy - hh, cz + f * width - 0.010, xl + 0.012, cy + hh, cz + f * width + 0.010)
    # 直棂内套框
    box(6, xl - 0.014, cy - hh * 0.65, cz - hw * 0.70, xl + 0.014, cy + hh * 0.65, cz - hw * 0.70 + 0.022)
    box(6, xl - 0.014, cy - hh * 0.65, cz + hw * 0.70 - 0.022, xl + 0.014, cy + hh * 0.65, cz + hw * 0.70)
    box(
        6,
        xl - 0.014,
        cy + hh * 0.65 - 0.022,
        cz - hw * 0.70 + 0.022,
        xl + 0.014,
        cy + hh * 0.65,
        cz + hw * 0.70 - 0.022,
    )
    box(
        6,
        xl - 0.014,
        cy - hh * 0.65,
        cz - hw * 0.70 + 0.022,
        xl + 0.014,
        cy - hh * 0.65 + 0.022,
        cz + hw * 0.70 - 0.022,
    )


def build_body_and_veranda():
    part("Walls")
    for mat, y, h in [(4, 0.58, 1.04), (2, 1.04, 2.52)]:
        box(mat, -2.51, y, -1.49, 2.51, h, -1.42)
        for sign in (-1, 1):
            lo, hi = sorted((sign * 2.44, sign * 2.51))
            box(mat, lo, y, -1.42, hi, h, 1.05)
            lo, hi = sorted((sign * 0.83, sign * 2.44))
            box(mat, lo, y, 0.97, hi, h, 1.05)
    box(6, -0.83, 2.38, 0.97, 0.83, 2.52, 1.05)
    part("Beams")
    # 墙顶木檐枋收口
    # 四周檐枋和次梁留出中间采光井，揭顶后能从上方读出书斋分区。
    for z in (-1.49, 1.04):
        box(6, -2.50, Y_BEAM, z - 0.064, 2.50, Y_EAVE - 0.01, z + 0.064)
    for x in (-2.48, -0.95, 0.95, 2.48):
        bevel_box(6, x - 0.061, 2.54, -1.426, x + 0.061, 2.70, 0.976, 0.008)

    part("Roof/Lining")
    # 檐下封闭木天花（平棋顶），完全覆盖殿身与前廊
    box(6, -2.64, Y_EAVE - 0.004, -1.58, 2.64, Y_EAVE + 0.048, 1.94)

    part("Columns")
    # 柱网：前廊 4 根朱柱 + 檐墙 4 根 + 后墙 4 根 + 山墙中柱 2 根
    front_xs = (-2.55, -0.95, 0.95, 2.55)
    for x in front_xs:
        column_base(x, 1.88)
        cylinder(5, x, 1.88, Y_COL_BOT, Y_EAVE - 0.014, 0.096, 0.088, (18, 32, 56)[quality])
        column_base(x, 1.08)
        cylinder(5, x, 1.08, Y_COL_BOT, Y_EAVE - 0.014, 0.090, 0.084, (16, 28, 48)[quality])
        column_base(x, -1.52)
        cylinder(5, x, -1.52, Y_COL_BOT, Y_EAVE - 0.014, 0.090, 0.084, (16, 28, 48)[quality])
    for side in (-1, 1):
        column_base(side * 2.55, -0.22)
        cylinder(5, side * 2.55, -0.22, Y_COL_BOT, Y_EAVE - 0.014, 0.090, 0.084, (16, 28, 48)[quality])

    # 四周贯通大额枋 + 宋式青绿彩画带 + 普柏枋
    # 前廊额枋与彩画
    part("Beams")
    box(5, -2.66, Y_BEAM, 1.80, 2.66, Y_BEAM + 0.156, 1.96)
    box(8, -2.62, Y_BEAM + 0.035, 1.79, 2.62, Y_BEAM + 0.125, 1.97)
    box(7, -2.68, Y_BEAM + 0.160, 1.78, 2.68, Y_EAVE - 0.006, 1.98)
    # 背面额枋与彩画
    box(5, -2.66, Y_BEAM, -1.60, 2.66, Y_BEAM + 0.156, -1.44)
    box(8, -2.62, Y_BEAM + 0.035, -1.61, 2.62, Y_BEAM + 0.125, -1.43)
    box(7, -2.68, Y_BEAM + 0.160, -1.62, 2.68, Y_EAVE - 0.006, -1.42)
    # 左右山墙及廊侧额枋与彩画
    for side in (-1, 1):
        sx = side * 2.55
        box(5, sx - 0.08, Y_BEAM + 0.003, -1.44, sx + 0.08, Y_BEAM + 0.153, 1.80)
        box(8, sx - 0.088, Y_BEAM + 0.036, -1.42, sx + 0.088, Y_BEAM + 0.124, 1.78)
        box(7, sx - 0.095, Y_BEAM + 0.162, -1.42, sx + 0.095, Y_EAVE - 0.008, 1.78)
    # 中间两排廊穿插枋（连接前廊内柱与檐墙柱）
    for x in (-0.95, 0.95):
        box(6, x - 0.065, Y_BEAM + 0.018, 1.11, x + 0.065, Y_EAVE - 0.022, 1.80)
        box(8, x - 0.070, Y_BEAM + 0.048, 1.14, x + 0.070, Y_BEAM + 0.118, 1.77)
    # 雀替（对称点缀前廊柱头两侧）
    queti(-2.55, 1.88, 1)
    queti(-0.95, 1.88, -1)
    queti(-0.95, 1.88, 1)
    queti(0.95, 1.88, -1)
    queti(0.95, 1.88, 1)
    queti(2.55, 1.88, -1)

    # 明间四扇隔扇门（z = 1.08，镂空外框 + 内退暗背，使上部窗纸温润透光）
    part("Doors")
    door_w = 1.66
    # 三边外木框
    box(6, -door_w / 2 - 0.065, Y_FLOOR, 1.03, -door_w / 2, 2.42, 1.145)
    box(6, door_w / 2, Y_FLOOR, 1.03, door_w / 2 + 0.065, 2.42, 1.145)
    box(6, -door_w / 2, 2.34, 1.03, door_w / 2, 2.42, 1.145)
    # 门枕石与门槛
    bevel_box(3, -door_w / 2 - 0.08, Y_FLOOR, 1.04, door_w / 2 + 0.08, Y_FLOOR + 0.08, 1.18, 0.008)
    for k in range(4):
        lx0 = -door_w / 2 + k * (door_w / 4) + 0.010
        lx1 = lx0 + (door_w / 4) - 0.020
        path = "DoorLeft" if k == 1 else "DoorRight"
        if k in (1, 2):
            hinge = lx0 if k == 1 else lx1
            path = "Architecture/Doors/" + path
            part(path)
            pivots[path] = (hinge, 0.66, 1.10)
            cylinder(11, hinge, 1.10, 0.66, 2.34, 0.018, segs=12)
        else:
            part("Doors")
        # 门边梃与下段裙板（带内凹乌木线框）
        box(6, lx0, Y_FLOOR + 0.08, 1.088, lx1, 1.23, 1.128)
        box(7, lx0 + 0.042, Y_FLOOR + 0.14, 1.126, lx1 - 0.042, 1.16, 1.138)
        box(6, lx0 + 0.062, Y_FLOOR + 0.17, 1.136, lx1 - 0.062, 1.13, 1.144)
        # 门扇上段温润透光素窗纸（显露于木棂之后）
        box(9, lx0 + 0.028, 1.255, 1.094, lx1 - 0.028, 2.305, 1.116)
        # 门扇外框边梃
        box(6, lx0, 1.23, 1.090, lx0 + 0.034, 2.34, 1.136)
        box(6, lx1 - 0.034, 1.23, 1.090, lx1, 2.34, 1.136)
        box(6, lx0 + 0.034, 2.30, 1.090, lx1 - 0.034, 2.34, 1.136)
        box(6, lx0 + 0.034, 1.23, 1.090, lx1 - 0.034, 1.265, 1.136)
        # 细密格心木棂（横竖棂微错 2mm）
        for ry in (1.46, 1.68, 1.90, 2.12):
            box(7, lx0 + 0.034, ry - 0.009, 1.116, lx1 - 0.034, ry + 0.009, 1.132)
        mx = (lx0 + lx1) * 0.5
        box(7, mx - 0.009, 1.265, 1.118, mx + 0.009, 2.30, 1.135)
        for kx in (-0.086, 0.086):
            box(7, mx + kx - 0.006, 1.265, 1.117, mx + kx + 0.006, 2.30, 1.134)
        for gy in (1.37, 2.21):
            box(6, lx0 + 0.034, gy - 0.007, 1.119, lx1 - 0.034, gy + 0.007, 1.139)
        # 中央两扇加鎏金铜铺首拉环
        if k in (1, 2):
            rx = lx1 - 0.06 if k == 1 else lx0 + 0.06
            box(11, rx - 0.022, 1.16, 1.134, rx + 0.022, 1.22, 1.154)
            for i in range(14):

                def ring(t):
                    return rx + 0.038 * math.sin(t), 1.145 + 0.038 * math.cos(t), 1.157

                tube(11, ring(i * math.tau / 14), ring((i + 1) * math.tau / 14), 0.006, segs=6)

    # 两侧前窗与后窗、侧窗
    part("Windows")
    for sx in (-1.75, 1.75):
        lattice_window(sx, 1.68, 1.08, 1.06, 0.96, normal_z=1)
        lattice_window(sx, 1.68, -1.52, 0.96, 0.88, normal_z=-1)
    lattice_window(0.0, 1.68, -1.52, 1.18, 0.88, normal_z=-1)
    for side in (-1, 1):
        side_window(side * 2.55, 1.68, 0.36, 0.86, 0.88, normal_x=side)
        side_window(side * 2.55, 1.68, -0.82, 0.86, 0.88, normal_x=side)

    # 「听雨轩」鎏金楷宋匾额（微前倾悬挂于明间额枋正中，略降高度使 45° 俯视亦可清晰辨认）
    part("Plaque")
    pw = 1.26
    z_top, z_bot = 2.04, 1.97
    y_top, y_bot = 2.66, 2.24
    # 匾额背板与鎏金厚框
    face(
        13,
        [(-pw / 2, y_bot, z_bot), (pw / 2, y_bot, z_bot), (pw / 2, y_top, z_top), (-pw / 2, y_top, z_top)],
        (0, -0.16, 1),
        uvs=[(0, 1), (1, 1), (1, 0), (0, 0)],
    )
    # 背面暗板
    face(
        7,
        [
            (-pw / 2, y_bot, z_bot - 0.04),
            (pw / 2, y_bot, z_bot - 0.04),
            (pw / 2, y_top, z_top - 0.04),
            (-pw / 2, y_top, z_top - 0.04),
        ],
        (0, 0, -1),
    )
    # 按匾额所在的斜面放置内框，上角各有一组短折线
    for side in (-1, 1):
        for j in range(2):
            x = side * (0.575 - 0.022 * j)
            y = 2.60 - 0.018 * j

            def pin(a, h):
                return (a, h, z_bot + (h - y_bot) / 6 + 0.004)

            tube(11, pin(x, y), pin(x - side * 0.078, y), 0.005, segs=6)
            tube(11, pin(x, y), pin(x, y - 0.058), 0.005, segs=6)
    # 四周鎏金边框
    bw = 0.036
    box(11, -pw / 2 - bw, y_top - 0.01, z_top - 0.045, pw / 2 + bw, y_top + bw, z_top + 0.018)
    box(11, -pw / 2 - bw, y_bot - bw, z_bot - 0.045, pw / 2 + bw, y_bot + 0.01, z_bot + 0.018)
    for side in (-1, 1):
        xx = side * (pw / 2)
        x0, x1 = (xx, xx + bw) if side > 0 else (xx - bw, xx)
        face(
            11,
            [
                (x0, y_bot - bw, z_bot + 0.016),
                (x1, y_bot - bw, z_bot + 0.016),
                (x1, y_top + bw, z_top + 0.016),
                (x0, y_top + bw, z_top + 0.016),
            ],
            (0, 0, 1),
        )
        face(
            11,
            [
                (x1 if side > 0 else x0, y_bot - bw, z_bot - 0.045),
                (x1 if side > 0 else x0, y_bot - bw, z_bot + 0.016),
                (x1 if side > 0 else x0, y_top + bw, z_top + 0.016),
                (x1 if side > 0 else x0, y_top + bw, z_top - 0.045),
            ],
            (side, 0, 0),
        )

    for sign in (-1, 1):
        x = 0.425 * sign
        bevel_box(7, x - 0.027, 2.43, 1.94, x + 0.027, 2.72, 1.98, 0.006)
        for j in range(3):
            tube(
                11,
                (0.634 * sign, 2.59 - j * 0.13, 2.01 - 0.021 * j),
                (0.634 * sign, 2.59 - j * 0.13, 2.06 - 0.021 * j),
                0.012,
            )
    # 前廊两侧暖光宫灯
    part("Lanterns")
    palace_lantern(-1.02, 2.02, 2.48)
    palace_lantern(1.02, 2.02, 2.48)


# ---------------- 3. 斗拱铺作与飞檐椽望 ----------------
def study():
    part("Interior/Floor")
    for j in range(16):
        z = -1.42 + 0.154 * j
        box(6, -2.445, 0.58, z, 2.445, 0.605, z + 0.152)
    part("Interior/Desk")
    for x in (-0.76, 0.76):
        for z in (-0.46, 0.03):
            bevel_box(6, x - 0.038, 0.605, z - 0.038, x + 0.038, 1.32, z + 0.038, 0.005)
        box(7, x - 0.032, 0.76, -0.46, x + 0.032, 0.808, 0.03)
    bevel_box(7, -0.92, 1.31, -0.56, 0.92, 1.37, 0.14)
    box(6, -0.79, 1.21, 0.012, 0.79, 1.31, 0.06)
    box(9, -0.40, 1.371, -0.38, 0.32, 1.377, 0.02)
    for x in (-0.4, 0.32):
        tube(9, (x, 1.395, -0.39), (x, 1.395, 0.03), 0.025)
    lathe(16, 0.59, -0.2, [(1.37, 0.064), (1.46, 0.104), (1.57, 0.033), (1.61, 0.052)])
    for i in range(4):
        tube(6, (0.59, 1.60, -0.2), (0.46 + 0.084 * i, 1.83 + i * 0.036, -0.21), 0.007)
    lathe(4, -0.57, -0.12, [(1.37, 0.085), (1.40, 0.105), (1.41, 0.08)])
    part("Interior/Seat")
    for x in (-0.19, 0.19):
        for z in (-1.006, -0.676):
            tube(6, (x, 0.602, z), (x * 0.88, 1.016, z), 0.026, 0.021)
    bevel_box(7, -0.228, 1.012, -1.05, 0.228, 1.063, -0.624, 0.01)
    bevel_box(8, -0.20, 1.062, -1.027, 0.20, 1.081, -0.65, 0.008)
    part("Interior/Screen")
    for x in (-0.62, 0.62):
        box(6, x - 0.04, 0.61, -1.27, x + 0.04, 2.36, -1.18)
    box(16, -0.59, 0.82, -1.26, 0.59, 2.33, -1.20)
    box(9, -0.39, 1, -1.2, 0.39, 2.23, -1.19)
    for i in range(12):
        x = -0.22 + i * 0.023
        tube(6, (x, 1.14 + 0.075 * i, -1.18), (x + 0.023, 1.215 + 0.075 * i, -1.18), 0.009)
        for sign in (-1, 1):
            leaf_x = x + sign * (0.083 if i % 2 else 0.124)
            y = 1.16 + 0.075 * i
            face(
                17,
                [
                    (x, y, -1.175),
                    (leaf_x, y + 0.01, -1.17),
                    (leaf_x + sign * 0.05, y - 0.061, -1.176),
                    (leaf_x, y - 0.029, -1.176),
                ],
                (0, 0, 1),
            )
    # 轴头和横杆
    for h in (1, 2.23):
        tube(7, (-0.43, h, -1.178), (0.43, h, -1.178), 0.017)
    part("Interior/Books")
    for s in (-1, 1):
        for k in range(5):
            y = 0.61 + k * 0.36
            box(6, 1.1 * s - 0.39, y, -1.38, 1.1 * s + 0.39, y + 0.04, -1.02)
            for j in range(5):
                tube(
                    9,
                    (1.1 * s - 0.27 + j * 0.13, y + 0.095, -1.33),
                    (1.1 * s - 0.27 + j * 0.13, y + 0.095, -1.01),
                    0.053,
                )
        for x in (1.1 * s - 0.39, 1.1 * s + 0.39):
            box(7, x - 0.026, 0.605, -1.38, x + 0.026, 2.1, -1.02)


def dougong(cx, cy, cz, dx, dz):
    corner = abs(cx) == 2.55 and cz in (-1.52, 1.88)
    pillar = abs(cx) == 0.95 or (dx and cz in (-0.22, 1.15))
    part("Dougong/" + ("CornerSets" if corner else "ColumnSets" if pillar else "IntermediateSets"))

    def pos(a, b, y):
        return cx + dz * a + dx * b, cy + y, cz - dx * a + dz * b

    def block(m, a, b, y, w, h):
        x, t, z = pos(a, b, y)
        bevel_box(m, x - w, t, z - w, x + w, t + h, z + w, 0.007)

    def arm(m, y, b, w, along=False):
        # 栱底分段上卷，栱端承散斗
        def at(u, v, h):
            return pos(v, b + u, h) if along else pos(u, b + v, h)

        for i in range(6):
            a, c = w * (i / 3 - 1), w * ((i + 1) / 3 - 1)

            def ring(t):
                low = y + 0.058 * (abs(t) / w) ** 2
                return [
                    at(t, v, h)
                    for v, h in [(-0.034, low), (0.034, low), (0.034, y + 0.092), (-0.034, y + 0.092)]
                ]

            l, r = ring(a), ring(c)
            for j in range(4):
                q = (j + 1) % 4
                face(m, [l[j], l[q], r[q], r[j]], [(0, -1, 0), (dx, 0, dz), (0, 1, 0), (-dx, 0, -dz)][j])
            if i == 0:
                face(m, l, (-dz, 0, dx))
            if i == 5:
                face(m, r, (dz, 0, -dx))

    if not (corner and dx):
        block(6, 0, 0, -0.03, 0.075, 0.082)
        block(8, 0, 0, 0.043, 0.099, 0.052)
        arm(6, 0.08, 0, 0.255)
        for a in (-0.204, 0.204):
            block(6, a, 0, 0.167, 0.05, 0.058)
    arm(5, 0.085, 0.085, 0.215, True)
    block(6, 0, 0.227, 0.158, 0.055, 0.049)
    arm(8, 0.18, 0.235, 0.246)
    for a in (-0.183, 0, 0.183):
        block(6, a, 0.235, 0.257, 0.041, 0.052)
    # 补齐里层承托，令栱与檐枋之间以散斗相接
    if not (corner and dx):
        arm(8, 0.214, 0, 0.295)
        for a in (-0.246, 0.246):
            block(6, a, 0, 0.30, 0.044, 0.052)
    if corner and dz:
        tube(
            6,
            (cx, cy + 0.10, cz),
            (cx + math.copysign(0.27, cx), cy + 0.29, cz + 0.27 * dz),
            0.055,
            0.043,
            8,
        )


def build_dougong_and_rafters():
    # 四周柱头铺作与补间铺作
    y_dg = Y_EAVE + 0.042
    front_xs = (-2.55, -1.75, -0.95, 0.0, 0.95, 1.75, 2.55)
    for x in front_xs:
        dougong(x, y_dg, 1.88, 0, 1)
        dougong(x, y_dg, -1.52, 0, -1)
    for z in (-1.52, -0.87, -0.22, 0.43, 1.15, 1.88):
        dougong(-2.55, y_dg, z, -1, 0)
        dougong(2.55, y_dg, z, 1, 0)

    part("Dougong/Purlins")
    # 撩檐枋（承接屋檐椽子，端头收敛于角柱斗拱之内，四角互不重叠）
    y_purlin = y_dg + 0.30
    box(6, -2.72, y_purlin, 2.06, 2.72, y_purlin + 0.085, 2.18)
    box(6, -2.72, y_purlin, -1.82, 2.72, y_purlin + 0.085, -1.70)
    box(6, -2.84, y_purlin + 0.004, -1.70, -2.72, y_purlin + 0.081, 2.06)
    box(6, 2.72, y_purlin + 0.004, -1.70, 2.84, y_purlin + 0.081, 2.06)

    for z in (-1.52, 1.88):
        box(6, -2.65, 3.127, z - 0.045, 2.65, 3.19, z + 0.045)
    for x in (-2.55, 2.55):
        box(6, x - 0.045, 3.127, -1.47, x + 0.045, 3.19, 1.83)
    part("Roof/Lining")
    # 贴合曲屋面内轮廓的封闭阁楼护板
    y_base_core = Y_EAVE + 0.040
    ux_core = 2.60 / ROOF_HALF_X
    uz_core = 1.72 / ROOF_HALF_Z
    segs_x, segs_z = 24, 16
    for sign in (-1, 1):
        zz = ZC + sign * 1.72
        for i in range(segs_x):
            u0 = -ux_core + (2.0 * ux_core) * i / segs_x
            u1 = -ux_core + (2.0 * ux_core) * (i + 1) / segs_x
            p0 = roof_point(u0, sign * uz_core)
            p1 = roof_point(u1, sign * uz_core)
            x0c = max(-2.60, min(2.60, p0[0]))
            x1c = max(-2.60, min(2.60, p1[0]))
            face(
                7,
                [
                    (x0c, y_base_core, zz),
                    (x1c, y_base_core, zz),
                    (x1c, p1[1] - 0.10, zz),
                    (x0c, p0[1] - 0.10, zz),
                ],
                (0, 0, sign),
            )
    for sign in (-1, 1):
        xx = sign * 2.60
        for i in range(segs_z):
            v0 = -uz_core + (2.0 * uz_core) * i / segs_z
            v1 = -uz_core + (2.0 * uz_core) * (i + 1) / segs_z
            p0 = roof_point(sign * ux_core, v0)
            p1 = roof_point(sign * ux_core, v1)
            z0c = max(-1.54, min(1.90, p0[2]))
            z1c = max(-1.54, min(1.90, p1[2]))
            face(
                7,
                [
                    (xx, y_base_core, z0c),
                    (xx, y_base_core, z1c),
                    (xx, p1[1] - 0.10, z1c),
                    (xx, p0[1] - 0.10, z0c),
                ],
                (sign, 0, 0),
            )

    # 四周顺曲面贴合望板的圆木檐椽
    part("Roof/Eaves")
    for i in range(25):
        ux = -0.76 + 1.52 * i / 24
        for sign in (-1, 1):
            p_in = roof_point(ux, sign * 0.65)
            p_out = roof_point(ux, sign * 0.925)
            tube(
                6,
                (p_in[0], p_in[1] - 0.125, p_in[2]),
                (p_out[0], p_out[1] - 0.118, p_out[2]),
                0.022,
                0.020,
                6,
            )
    for i in range(15):
        uz = -0.72 + 1.44 * i / 14
        for sign in (-1, 1):
            p_in = roof_point(sign * 0.70, uz)
            p_out = roof_point(sign * 0.925, uz)
            tube(
                6,
                (p_in[0], p_in[1] - 0.125, p_in[2]),
                (p_out[0], p_out[1] - 0.118, p_out[2]),
                0.022,
                0.020,
                6,
            )

    # 四角两段顺弧放射状翼角飞椽与老角梁
    for sx in (-1, 1):
        for sz in (-1, 1):
            u_anc, v_anc = sx * 0.72, sz * 0.66
            p_anc = roof_point(u_anc, v_anc)
            anchor = (p_anc[0], p_anc[1] - 0.145, p_anc[2])
            # 居中粗壮老角梁（2 段顺弧直抵翼角内缘）
            p_mid_c = roof_point(sx * 0.85, sz * 0.82)
            p_tip_c = roof_point(sx * 0.945, sz * 0.945)
            mid_c = (p_mid_c[0], p_mid_c[1] - 0.130, p_mid_c[2])
            tip_c = (p_tip_c[0], p_tip_c[1] - 0.118, p_tip_c[2])
            tube(7, anchor, mid_c, 0.036, 0.030, 8)
            tube(7, mid_c, tip_c, 0.030, 0.022, 8)
            # 两侧扇形展开 4 根翼角飞椽
            for u_c, v_c in ((0.81, 0.925), (0.88, 0.935), (0.935, 0.86), (0.925, 0.78)):
                pm = roof_point(sx * (0.72 + u_c) * 0.5, sz * (0.66 + v_c) * 0.5)
                pt = roof_point(sx * u_c, sz * v_c)
                mid = (pm[0], pm[1] - 0.128, pm[2])
                tip = (pt[0], pt[1] - 0.118, pt[2])
                tube(6, anchor, mid, 0.020, 0.018, 6)
                tube(6, mid, tip, 0.018, 0.016, 6)


# ---------------- 4. 真正的曲线反宇飞檐歇山顶 ----------------
ZC = 0.18  # 屋顶南北中心（前廊偏前，所以屋脊在 z = 0.18）
ROOF_HALF_X = 3.55  # 东西挑檐半宽
ROOF_HALF_Z = 2.62  # 南北挑檐半深

# 归一化坡长 t。上段两坡止于博风板，下段四坡共用戗脊边界。
GABLE = 0.48
RIDGE_HALF_X = 2.24


def span(t):
    return RIDGE_HALF_X + (3.65 - RIDGE_HALF_X) * max(0, (t - GABLE) / (1 - GABLE))


def surface(side, sign, u, t, offset=0):
    x, z = (sign * span(t), u * t * 2.65) if side else (u * span(t), sign * t * 2.65)
    y = 4.60 - 1.69 * (1.41 * t - 0.41 * t * t) + 0.36 * (abs(x * z) / (3.65 * 2.65)) ** 3
    return x, y + offset, ZC + z


def roof_point(u_x, u_z):
    x, z = u_x * ROOF_HALF_X, u_z * ROOF_HALF_Z
    t = max(
        abs(z) / 2.65,
        GABLE + (1 - GABLE) * (abs(x) - RIDGE_HALF_X) / (3.65 - RIDGE_HALF_X)
        if abs(x) > RIDGE_HALF_X
        else 0,
    )
    return x, 4.60 - 1.69 * (1.41 * t - 0.41 * t * t) + 0.36 * (abs(x * z) / (3.65 * 2.65)) ** 3, ZC + z


def build_xieshan_roof():
    for side in (False, True):
        for sign in (-1, 1):

            def p(u, t, h=0):
                return surface(side, sign, u, t, h)

            n = 30 if side else 44
            rows = (6, 14, 24)[quality]
            ts = [GABLE + (1 - GABLE) * i / rows for i in range(rows + 1)]
            if not side:
                ts = [i * GABLE / rows for i in range(rows)] + ts
            normal = (sign, 0, 0) if side else (0, 0, sign)
            part("Roof/Tiles")
            for i in range(n):
                a, b = 2 * i / n - 1, 2 * (i + 1) / n - 1
                part("Roof/Tiles")
                for r, (t, v) in enumerate(zip(ts, ts[1:])):
                    # 板瓦向檐口压出一道短唇，深色望板连续封底
                    h = 0.013 if quality else 0.004
                    m = 23 if (r * 17 + i * 7) % 11 < 3 else 0
                    cuts = (1, 3, 7)[quality]

                    # 凹板瓦在上端被盖瓦遮住，檐端保留层叠断面
                    def pan(j, s, rise):
                        u = j / cuts
                        return p(a + (b - a) * u, s, rise - 0.016 * math.sin(math.pi * u))

                    for j in range(cuts):
                        face(m, [pan(j, t, 0), pan(j + 1, t, 0), pan(j + 1, v, h), pan(j, v, h)], (0, 1, 0))
                        face(m, [pan(j, v, 0), pan(j + 1, v, 0), pan(j + 1, v, h), pan(j, v, h)], normal)
                    face(6, [p(a, t, -0.09), p(b, t, -0.09), p(b, v, -0.09), p(a, v, -0.09)], (0, -1, 0))
                    # 筒瓦沿坡搭接，圆截面从上到下微展
                    slices = (3, 6, 10)[quality]

                    def arc(j, s):
                        angle = j * math.pi / slices
                        radius = 0.042 + (0.004 if s == v else 0)
                        width = span(s) if not side else 2.65 * s
                        return p(
                            a + min(0.54 / n, radius / width) * math.cos(angle),
                            s,
                            0.004 + radius * math.sin(angle),
                        )

                    for j in range(slices):
                        face(m, [arc(j, t), arc(j + 1, t), arc(j + 1, v), arc(j, v)], (0, 1, 0))
                face(7, [p(a, 1), p(b, 1), p(b, 1, -0.09), p(a, 1, -0.09)], normal)
                part("Roof/Drips")
                x, y, z = p(a, 1, -0.009)

                def end(d):
                    return x + d * normal[0], y, z + d * normal[2]

                tube(1, end(-0.035), end(0.032), 0.049, segs=(6, 12, 20)[quality])
                if quality:
                    tube(0, end(0.031), end(0.037), 0.036, segs=10)
                    if quality == 2:
                        for k in range(6):
                            angle = k * math.tau / 6

                            def relief(d):
                                return (
                                    x + d * normal[0] + normal[2] * 0.022 * math.cos(angle),
                                    y + 0.022 * math.sin(angle),
                                    z + d * normal[2] + normal[0] * 0.022 * math.cos(angle),
                                )

                            tube(1, relief(0.036), relief(0.041), 0.007, 0.004, 6)

                def nose(u, d, h):
                    xx, yy, zz = p(u, 1, h)
                    return (xx + d * normal[0], yy, zz + d * normal[2])

                def ledge(d):
                    return [nose(a, d, 0.008), nose(b, d, 0.008), nose((a + b) / 2, d, -0.081)]

                front, back = ledge(0.024), ledge(-0.005)
                face(23, front, normal)
                for j in range(3):
                    k = (j + 1) % 3
                    face(1, [front[j], front[k], back[k], back[j]], (0, 1 if not j else -1, 0))
            if side:
                part("Roof/Gables")
                for k in (-1, 1):
                    for j in range(rows):
                        a, b = GABLE * j / rows, GABLE * (j + 1) / rows
                        edge = lambda t: surface(False, k * sign, sign, t, -0.035)
                        foot = lambda t: p(k * sign * t / GABLE, GABLE, -0.13)
                        face(6, [edge(a), edge(b), foot(b), foot(a)], normal)
                        tube(7, edge(a), edge(b), 0.060, segs=8)
                        tube(
                            1,
                            surface(False, k * sign, sign, a, 0.04),
                            surface(False, k * sign, sign, b, 0.04),
                            0.065,
                        )
                    tube(7, p(0, GABLE), p(k, GABLE), 0.045)
                x = sign * 2.26
                for j in range(-8, 9):
                    z = j * 0.127
                    tube(
                        8, (x, 3.60, ZC + z), (x, roof_point(0, z / 2.62)[1] - 0.066, ZC + z), 0.018, segs=5
                    )
                for j, w in enumerate([0.08, 0.055, 0.10, 0.05, 0.025]):
                    box(7, x - 0.06, 4.34 - 0.068 * j, ZC - w, x + 0.06, 4.41 - 0.068 * j, ZC + w)
            else:
                part("Roof/Hips")
                for k in (-1, 1):
                    for t, v in zip(ts[rows:], ts[rows + 1 :]):
                        tube(1, p(k, t, 0.044), p(k, v, 0.044), 0.078, 0.074, 10)
    part("Roof/MainRidge")
    for i in range(36):
        a, b = (i - 18) * 0.126, (i - 17) * 0.126
        tube(1, (a, 4.637, ZC), (b, 4.637, ZC), 0.094, 0.086, 14)
    for s in (-1, 1):
        tube(1, (2.18 * s, 4.635, ZC), (2.38 * s, 4.81, ZC), 0.12, 0.048, 12)


def bamboo_leaf(origin, angle, length, width, droop, mat):
    dx, dz = math.cos(angle), math.sin(angle)

    def pt(t, side):
        sp = width * math.sin(math.pi * t) * side
        return (
            origin[0] + dx * length * t - dz * sp,
            origin[1] + droop * t + 0.032 * math.sin(math.pi * t),
            origin[2] + dz * length * t + dx * sp,
        )

    for i in range(4):
        a, b = i / 4, (i + 1) / 4
        for s in (-1, 1):
            quad = [pt(a, 0), pt(a, s), pt(b, s), pt(b, 0)]
            clean = []
            for p in quad:
                if not any(math.dist(p, q) < 1e-6 for q in clean):
                    clean.append(p)
            if len(clean) >= 3:
                face(mat, clean, (0, 1, 0))


def celadon_planter_bamboo(cx, cz):
    """青瓷开口花缸（内壁与盆土）+ 翠竹。"""
    lathe(
        16,
        cx,
        cz,
        [
            (Y_COURT, 0.22),
            (Y_COURT + 0.08, 0.27),
            (Y_COURT + 0.26, 0.32),
            (Y_COURT + 0.42, 0.30),
            (Y_COURT + 0.48, 0.33),
            (Y_COURT + 0.51, 0.30),
            (Y_COURT + 0.51, 0.265),
            (Y_COURT + 0.44, 0.265),
        ],
        segs=24,
        cap_bot=True,
        cap_top=False,
    )
    cylinder(22, cx, cz, Y_COURT + 0.42, Y_COURT + 0.465, 0.262, 0.262, 20)
    rng = random.Random(2026)
    y0 = Y_COURT + 0.455
    for k in range((7, 10, 13)[quality]):
        ang = rng.uniform(0, math.tau)
        rad = rng.uniform(0.03, 0.14)
        bx, bz = cx + rad * math.cos(ang), cz + rad * math.sin(ang)
        h = rng.uniform(1.45, 2.39)
        lean_x, lean_z = rng.uniform(-0.38, 0.42), rng.uniform(-0.43, 0.52)
        prev = (bx, y0, bz)
        for j in range(1, 7):
            t = j / 6
            nxt = (bx + lean_x * t * t, y0 + h * t, bz + lean_z * t * t)
            tube(17, prev, nxt, 0.015 * (1.15 - 0.35 * t), 0.013 * (1.15 - 0.35 * t), 7)
            cylinder(18, nxt[0], nxt[2], nxt[1] - 0.008, nxt[1] + 0.008, 0.018, 0.018, 8)  # 竹节
            if j >= 2:
                for side in (-1, 1):
                    la = ang + side * rng.uniform(0.6, 1.6)
                    twig = (nxt[0] + 0.16 * math.cos(la), nxt[1] + 0.04, nxt[2] + 0.16 * math.sin(la))
                    tube(17, nxt, twig, 0.004, 0.003, 5)
                    for q in range(3):
                        orig = (
                            nxt[0] + (twig[0] - nxt[0]) * (0.4 + 0.28 * q),
                            nxt[1] + (twig[1] - nxt[1]) * (0.4 + 0.28 * q),
                            nxt[2] + (twig[2] - nxt[2]) * (0.4 + 0.28 * q),
                        )
                        bamboo_leaf(
                            orig,
                            la + (q - 1) * 0.55,
                            rng.uniform(0.21, 0.34),
                            0.033,
                            rng.uniform(-0.08, 0.01),
                            17 if q % 2 == 0 else 18,
                        )
            prev = nxt


def plum_bonsai(cx, cz):
    """青石方盆 + 虬曲古梅（带细分梅梢与紧贴枝头的多朵小红梅，绝无悬空大粉球）。"""
    bevel_box(4, cx - 0.34, Y_COURT - 0.004, cz - 0.34, cx + 0.34, Y_COURT + 0.38, cz + 0.34, 0.018)
    bevel_box(3, cx - 0.37, Y_COURT + 0.34, cz - 0.37, cx + 0.37, Y_COURT + 0.42, cz + 0.37, 0.014)
    box(22, cx - 0.31, Y_COURT + 0.37, cz - 0.31, cx + 0.31, Y_COURT + 0.425, cz + 0.31)
    y0 = Y_COURT + 0.41
    trunk = [
        (cx, y0, cz),
        (cx - 0.06, y0 + 0.34, cz + 0.05),
        (cx + 0.08, y0 + 0.68, cz - 0.04),
        (cx - 0.09, y0 + 1.00, cz + 0.05),
        (cx + 0.04, y0 + 1.24, cz - 0.02),
    ]
    rads = [0.066, 0.052, 0.040, 0.028, 0.016]
    for a, b, r0, r1 in zip(trunk, trunk[1:], rads, rads[1:]):
        tube(19, a, b, r0, r1, 10)
    branches = [
        (trunk[1], (cx - 0.42, y0 + 0.58, cz + 0.20), 11),
        (trunk[2], (cx + 0.44, y0 + 0.88, cz + 0.14), 22),
        (trunk[2], (cx + 0.20, y0 + 0.94, cz - 0.34), 33),
        (trunk[3], (cx - 0.38, y0 + 1.22, cz - 0.18), 44),
        (trunk[3], (cx + 0.26, y0 + 1.34, cz + 0.22), 55),
        (trunk[4], (cx + 0.06, y0 + 1.44, cz - 0.04), 66),
    ]
    for p0, p1, seed in branches:
        tube(19, p0, p1, 0.021, 0.010, 8)
        rng = random.Random(seed)
        # 在主枝上长出 4 根细梢，每根细梢顶端与中段紧贴生长娇小红梅
        for m in range(4):
            t_b = 0.48 + 0.52 * (m / 3.0)
            origin = (
                p0[0] + (p1[0] - p0[0]) * t_b,
                p0[1] + (p1[1] - p0[1]) * t_b,
                p0[2] + (p1[2] - p0[2]) * t_b,
            )
            twig_end = (
                origin[0] + rng.uniform(-0.14, 0.14),
                origin[1] + rng.uniform(0.03, 0.13),
                origin[2] + rng.uniform(-0.14, 0.14),
            )
            tube(19, origin, twig_end, 0.008, 0.004, 6)
            for k_bl in range(3):
                tb = 0.55 + 0.45 * (k_bl / 2.0)
                bx = origin[0] + (twig_end[0] - origin[0]) * tb + rng.uniform(-0.022, 0.022)
                by = origin[1] + (twig_end[1] - origin[1]) * tb + rng.uniform(-0.015, 0.022)
                bz = origin[2] + (twig_end[2] - origin[2]) * tb + rng.uniform(-0.022, 0.022)
                r_fl = rng.uniform(0.026, 0.044)
                for j in range(5):
                    a = math.tau * j / 5

                    def petal(angle, radius):
                        return (
                            bx + radius * math.cos(angle),
                            by + radius * math.sin(angle),
                            bz + radius * 0.42,
                        )

                    face(
                        20,
                        [
                            (bx, by, bz),
                            petal(a - 0.58, r_fl * 0.73),
                            petal(a, r_fl),
                            petal(a + 0.58, r_fl * 0.73),
                        ],
                        (0, 0, 1),
                    )
                if quality or k_bl == 0:
                    tube(24, (bx, by, bz), (bx, by, bz + 0.016), 0.007, 0.004, 5)


def taihu_rock(cx, cz):
    """青石座 + 温润高细分瘦漏皱太湖石小品（光滑雕塑曲面，告别折纸棱块）。"""
    bevel_box(4, cx - 0.38, Y_COURT - 0.004, cz - 0.30, cx + 0.38, Y_COURT + 0.18, cz + 0.30, 0.016)
    for h, r, shift in [(0.54, 0.246, 0), (0.915, 0.148, 0.125)]:

        def rim(i, j):
            a, b = math.tau * i / 32, math.tau * j / 12
            q = 0.096 + 0.014 * math.sin(7 * a + 2 * b) + 0.018 * math.cos(5 * a - 3 * b)
            return (
                cx + shift + (r * 0.76 + q * math.cos(b)) * math.cos(a) + 0.053 * math.sin(3 * a),
                h + (r + q * math.cos(b)) * math.sin(a),
                cz + q * 1.36 * math.sin(b) + 0.036 * math.sin(4 * a),
            )

        for i in range(32):
            for j in range(12):
                face(21, [rim(i, j), rim(i + 1, j), rim(i + 1, j + 1), rim(i, j + 1)], (0, 0, 0))


def stone_lantern(cx, cz):
    """中式石灯笼（带微暖灯心，底基微埋防共面）。"""
    bevel_box(4, cx - 0.24, Y_COURT - 0.004, cz - 0.24, cx + 0.24, Y_COURT + 0.10, cz + 0.24, 0.012)
    cylinder(3, cx, cz, Y_COURT + 0.10, Y_COURT + 0.72, 0.095, 0.078, 12)
    bevel_box(3, cx - 0.20, Y_COURT + 0.72, cz - 0.20, cx + 0.20, Y_COURT + 0.80, cz + 0.20, 0.012)
    # 镂空灯室 + 暖光芯
    box(9, cx - 0.10, Y_COURT + 0.80, cz - 0.10, cx + 0.10, Y_COURT + 1.06, cz + 0.10)
    for sx in (-0.14, 0.14):
        for sz in (-0.14, 0.14):
            box(
                3,
                cx + sx - 0.025,
                Y_COURT + 0.80,
                cz + sz - 0.025,
                cx + sx + 0.025,
                Y_COURT + 1.06,
                cz + sz + 0.025,
            )
    # 四坡小石顶与宝珠
    y_e, y_t = Y_COURT + 1.06, Y_COURT + 1.24
    r_e, r_t = 0.29, 0.04
    base_ring = [
        (cx - r_e, y_e, cz - r_e),
        (cx + r_e, y_e, cz - r_e),
        (cx + r_e, y_e, cz + r_e),
        (cx - r_e, y_e, cz + r_e),
    ]
    top_ring = [
        (cx - r_t, y_t, cz - r_t),
        (cx + r_t, y_t, cz - r_t),
        (cx + r_t, y_t, cz + r_t),
        (cx - r_t, y_t, cz + r_t),
    ]
    face(4, base_ring, (0, -1, 0))
    for i in range(4):
        j = (i + 1) % 4
        mx = (base_ring[i][0] + base_ring[j][0]) * 0.5 - cx
        mz = (base_ring[i][2] + base_ring[j][2]) * 0.5 - cz
        face(4, [base_ring[i], base_ring[j], top_ring[j], top_ring[i]], (mx, 0.6, mz))
    lathe(3, cx, cz, [(y_t, 0.055), (y_t + 0.06, 0.065), (y_t + 0.11, 0.01)], segs=12)


def stone_bench(cx, cz):
    """青石长凳（底脚微埋防共面）。"""
    bevel_box(14, cx - 0.64, Y_COURT + 0.34, cz - 0.22, cx + 0.64, Y_COURT + 0.43, cz + 0.22, 0.014)
    for sx in (-0.42, 0.42):
        bevel_box(
            4, cx + sx - 0.09, Y_COURT - 0.004, cz - 0.17, cx + sx + 0.09, Y_COURT + 0.345, cz + 0.17, 0.012
        )


def build_garden():
    part("Garden/Bamboo")
    celadon_planter_bamboo(-3.66, 0.68)
    part("Garden/Rockery")
    taihu_rock(-3.60, 2.20)
    part("Garden/Furniture")
    stone_bench(-2.10, 2.86)
    part("Garden/PlumTree")
    plum_bonsai(3.64, 1.05)
    part("Garden/Furniture")
    stone_lantern(3.45, 2.52)
    part("Garden/Plants")
    # 此处为整片石铺地，没有种植土。地面不撒草，避免叶片从石座、花盆和石灯中穿出。
    # 荷叶小水缸
    x, z = 2.36, 2.78
    lathe(
        16,
        x,
        z,
        [
            (0.06, 0.15),
            (0.22, 0.25),
            (0.36, 0.25),
            (0.41, 0.238),
            (0.43, 0.26),
            (0.43, 0.225),
            (0.35, 0.219),
        ],
        cap_top=False,
    )
    cylinder(8, x, z, 0.347, 0.359, 0.22)
    for i in range(3):
        xx = x - 0.09 + i * 0.1
        y = 0.418 + 0.064 * i
        tube(17, (xx, 0.356, z), (xx, y, z), 0.005)
        for j in range(13):

            def leaf(k):
                return (
                    xx + 0.094 * math.cos(0.46 * k),
                    y + 0.024 * math.sin(0.46 * k) + 0.006 * math.sin(2 * k),
                    z + 0.104 * math.sin(0.46 * k),
                )

            face(18, [(xx, y, z), leaf(j), leaf(j + 1)], (0, 1, 0))


# ---------------- 6. 程序化 PBR 纹理生成 ----------------
def make_plaque_texture():
    """生成「听雨轩」墨底鎏金宋楷匾额贴图。"""
    w, h = 768, 256
    im = Image.new("RGB", (w, h), (30, 38, 40))
    draw = ImageDraw.Draw(im)
    # 细腻木漆光泽渐变
    for y in range(h):
        shade = int(6 * math.sin(y / h * math.pi))
        draw.line([(0, y), (w, y)], fill=(28 + shade, 36 + shade, 38 + shade))
    # 内鎏金双线乌丝栏框
    draw.rectangle([16, 16, w - 17, h - 17], outline=(198, 156, 76), width=4)
    draw.rectangle([28, 28, w - 29, h - 29], outline=(154, 120, 58), width=2)
    # 优先使用本机楷体，只输出文字栅格图，不嵌入字体文件。
    font = None
    for cand in (
        r"C:\Windows\Fonts\simkai.ttf",
        r"C:\Windows\Fonts\NotoSerifSC-VF.ttf",
        r"C:\Windows\Fonts\simsun.ttc",
        r"C:\Windows\Fonts\stsong.ttf",
        r"C:\Windows\Fonts\msyh.ttc",
    ):
        if Path(cand).exists():
            try:
                font = ImageFont.truetype(cand, 150)
                break
            except Exception:
                pass
    if font is None:
        raise RuntimeError("需要中文字体 Noto Serif SC 或宋体")
    text = "听雨轩"
    bbox = draw.textbbox((0, 0), text, font=font)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    tx, ty = (w - tw) / 2 - bbox[0], (h - th) / 2 - bbox[1]
    # 阴刻视觉效果与金色字面
    draw.text((tx + 3, ty + 4), text, fill=(14, 18, 18), font=font)
    draw.text((tx, ty), text, fill=(228, 186, 98), font=font)
    # 左侧朱砂印款
    draw.rectangle([66, 96, 102, 160], fill=(168, 46, 36), outline=(212, 168, 92), width=2)
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=92)
    return buf.getvalue()


def make_texture(base_rgb, kind: str, seed: int):
    if kind == "plaque":
        return make_plaque_texture()
    rng = random.Random(seed)
    size = 256
    low = Image.new("L", (24, 24))
    low.putdata([rng.randrange(82, 174) for _ in range(576)])
    coarse = low.resize((size, size), Image.Resampling.BICUBIC).tobytes()
    out = bytearray()
    r0, g0, b0 = base_rgb
    for y in range(size):
        for x in range(size):
            n = coarse[y * size + x] - 128
            delta = 0.0
            if kind == "wood":
                ring = math.sin(x * 0.22 + 1.1 * math.sin(y * 0.03) + n * 0.04)
                delta = n * 0.093 + ring * 6 + rng.gauss(0, 1.3)
            elif kind == "tile":
                delta = n * 0.12 + 2.2 * math.sin(x * 0.12 + n * 0.018) + rng.gauss(0, 1.6)
            elif kind == "stone":
                speck = rng.gauss(0, 2.8)
                delta = n * 0.14 + speck + 1.4 * math.sin(0.21 * x + 0.08 * y + n * 0.2)
            elif kind == "plaster":
                delta = n * 0.055 + rng.gauss(0, 1.1)
            elif kind == "painted":
                stripe = 8.0 if (y % 64 < 6 or y % 64 > 58) else 0.0
                delta = n * 0.07 + stripe + rng.gauss(0, 1.2)
            elif kind == "glaze":
                delta = n * 0.06 + 4.0 * math.sin((x + y) * 0.05)
            elif kind == "metal":
                delta = n * 0.08 + 2.5 * math.sin(x * 0.35)
            else:
                delta = n * 0.06 + rng.gauss(0, 1.0)
            out.append(max(0, min(255, round(r0 + delta))))
            out.append(max(0, min(255, round(g0 + delta))))
            out.append(max(0, min(255, round(b0 + delta))))
    im = Image.frombytes("RGB", (size, size), bytes(out))
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=88)
    return buf.getvalue()


# ---------------- 7. GLB 2.0 导出 ----------------
def export_glb(output: Path):
    binary = bytearray()
    views, accessors, primitives, images, mats = [], [], [], [], []

    def add_bytes(data: bytes, **kwargs):
        binary.extend(b"\0" * (-len(binary) % 4))
        views.append(dict(buffer=0, byteOffset=len(binary), byteLength=len(data), **kwargs))
        binary.extend(data)
        return len(views) - 1

    nodes = [dict(name="SongHall")]
    ids = {"": 0}
    meshes = []

    def node(path):
        if path not in ids:
            parent, _, name = path.rpartition("/")
            owner = nodes[node(parent)]
            ids[path] = len(nodes)
            owner.setdefault("children", []).append(len(nodes))
            nodes.append(dict(name=name))
        return ids[path]

    # 共享图像，只为需要独立点亮的构件建立材质实例。
    regions = {
        "MainRidge": "正脊",
        "Tiles": "屋面",
        "Drips": "滴水",
        "Hips": "翼角",
        "Eaves": "翼角",
        "Beams": "额枋",
        "Columns": "柱网",
        "Windows": "窗棂",
        "Doors": "隔扇",
        "Plaque": "匾额",
        "Stairs": "台阶",
        "Foundation": "台基",
        "Rockery": "漏石",
    }
    copies = {}
    for path, faces in parts.items():
        primitives = []
        obj = nodes[node(path)]
        pivot = pivots.get(path, (0, 0, 0))
        if path in pivots:
            obj["translation"] = pivot
        for i, triangles in enumerate(faces):
            if not triangles:
                continue
            if path in pivots:
                triangles = [tuple(v[k] - pivot[k] for k in range(3)) + v[3:] for v in triangles]
            vertices = list(dict.fromkeys(triangles))
            lookup = {v: j for j, v in enumerate(vertices)}
            indices = [lookup[v] for v in triangles]
            use_u32 = len(vertices) > 65535
            idx_fmt = "I" if use_u32 else "H"
            idx_type = 5125 if use_u32 else 5123
            index_view = add_bytes(struct.pack("<" + idx_fmt * len(indices), *indices), target=34963)
            index_acc = len(accessors)
            accessors.append(
                dict(bufferView=index_view, componentType=idx_type, count=len(indices), type="SCALAR")
            )

            attrs = {}
            for name, start, n in (("POSITION", 0, 3), ("NORMAL", 3, 3), ("TEXCOORD_0", 6, 2)):
                vals = [v[start : start + n] for v in vertices]
                view = add_bytes(b"".join(struct.pack("<" + "f" * n, *v) for v in vals), target=34962)
                attrs[name] = len(accessors)
                acc = dict(bufferView=view, componentType=5126, count=len(vals), type="VEC" + str(n))
                if name == "POSITION":
                    acc["min"] = [min(v[k] for v in vals) for k in range(3)]
                    acc["max"] = [max(v[k] for v in vals) for k in range(3)]
                accessors.append(acc)
            # 檐下遮蔽与木脚压暗。颜色是线性空间的相对值，避免硬编码灯光。
            if i not in (9, 11, 12, 13):
                colors = bytearray()
                for x, y, z, *_ in vertices:
                    shade = 1
                    if path.startswith(("Architecture/", "Dougong/")):
                        shade -= 0.32 * max(0, min(1, (y - 1.7) / 1.1))
                        if path.endswith("Columns"):
                            shade -= 0.16 * max(0, 1 - abs(y - 0.71) / 0.17)
                    if path == "Garden/Ground":
                        shade -= 0.32 * max(0, 1 - max(0, abs(x) - 3.2, abs(z - 0.1) - 2.1) * 1.8)
                    if path.startswith("Roof/Tiles") and i == 6:
                        shade = 0.63
                    value = round(255 * shade)
                    colors.extend((value, value, value, 255))
                attrs["COLOR_0"] = len(accessors)
                accessors.append(
                    dict(
                        bufferView=add_bytes(colors, target=34962),
                        componentType=5121,
                        normalized=True,
                        count=len(vertices),
                        type="VEC4",
                    )
                )
            tag = "铺作" if path.startswith("Dougong/") else regions.get(path.split("/")[-1])
            if tag == "柱网" and i in (3, 4):
                tag = "柱础"
            if "/Doors/" in path:
                tag = "隔扇"
            material = copies.setdefault((tag, i), len(MAT_SPECS) + len(copies)) if tag and i != 13 else i
            primitives.append(dict(attributes=attrs, indices=index_acc, material=material))
        if primitives:
            obj["mesh"] = len(meshes)
            meshes.append(dict(name=path, primitives=primitives))

    images = []
    for i, (name, rgb, rough, metal, kind, light) in enumerate(MAT_SPECS):
        images.append(
            dict(bufferView=add_bytes(make_texture(rgb, kind, 101 + i * 37)), mimeType="image/jpeg")
        )
        mat = dict(
            name=name,
            pbrMetallicRoughness=dict(
                baseColorTexture=dict(index=i), roughnessFactor=rough, metallicFactor=metal
            ),
            doubleSided=True,
        )
        if light:
            mat["emissiveFactor"] = light
        mats.append(mat)
    for kind in ("wood", "stone", "tile", "metal", "plaster"):
        rng = random.Random(kind)
        im = Image.new("RGB", (128, 128))
        im.putdata(
            [
                (
                    255,
                    int(224 + 16 * math.sin((x if kind == "wood" else y) * 0.38) + rng.randrange(-14, 14)),
                    255,
                )
                for y in range(128)
                for x in range(128)
            ]
        )
        buf = io.BytesIO()
        im.save(buf, "PNG")
        for i, spec in enumerate(MAT_SPECS):
            if spec[4] == kind:
                mats[i]["pbrMetallicRoughness"]["metallicRoughnessTexture"] = dict(index=len(images))
        images.append(dict(bufferView=add_bytes(buf.getvalue()), mimeType="image/png"))
    for tag, index in copies:
        mats.append({**mats[index], "name": tag + "·" + mats[index]["name"]})
    # 只保留实际被模型使用的材质，保留材质名供前端按组检索。
    used = sorted({p["material"] for mesh in meshes for p in mesh["primitives"]})
    mats = [mats[i] for i in used]
    for mesh in meshes:
        for prim in mesh["primitives"]:
            prim["material"] = used.index(prim["material"])

    # 单个时间轴的整数帧分别为完整、开门、揭顶、分解、单看铺作
    def keys(values, n):
        view = add_bytes(struct.pack("<" + "f" * len(values), *values))
        acc = dict(
            bufferView=view,
            componentType=5126,
            count=len(values) // n,
            type={1: "SCALAR", 3: "VEC3", 4: "VEC4"}[n],
        )
        if n == 1:
            acc.update(min=[0], max=[4])
        accessors.append(acc)
        return len(accessors) - 1

    times = keys(range(5), 1)
    anim = dict(name="Study", channels=[], samplers=[])

    def track(path, prop, rows):
        sampler = dict(input=times, output=keys([v for row in rows for v in row], len(rows[0])))
        anim["channels"].append(dict(sampler=len(anim["samplers"]), target=dict(node=ids[path], path=prop)))
        anim["samplers"].append(sampler)

    for path, (x, _, _) in pivots.items():
        track(
            path, "rotation", [(0, math.sin(a * x / abs(x)), 0, math.cos(a)) for a in (0, 0.77, 0.77, 0, 0)]
        )
    for path in ("Roof", "Garden", "Architecture", "Interior"):
        track(path, "scale", [(s,) * 3 for s in (1, 1, 0.00001 if path == "Roof" else 1, 1, 0.00001)])
    for path, lift in [("Roof", 1.62), ("Dougong", 0.74)]:
        track(path, "translation", [(0, y, 0) for y in (0, 0, 0, lift, 0)])
    tex_index = len(images)
    binary.extend(b"\0" * (-len(binary) % 4))
    model = dict(
        asset={"version": "2.0", "generator": "古建修缮局 · 宋式歇山古建程序化建模器 v2"},
        scene=0,
        scenes=[{"nodes": [0]}],
        nodes=nodes,
        meshes=meshes,
        animations=[anim],
        materials=mats,
        images=images,
        textures=[{"source": k} for k in range(tex_index)],
        accessors=accessors,
        bufferViews=views,
        buffers=[{"byteLength": len(binary)}],
    )
    meta = json.dumps(model, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    meta += b" " * (-len(meta) % 4)
    total = 28 + len(meta) + len(binary)
    header = struct.pack("<4sIII4s", b"glTF", 2, total, len(meta), b"JSON")
    bin_hdr = struct.pack("<I4s", len(binary), b"BIN\0")
    output.write_bytes(header + meta + bin_hdr + binary)
    tri_total = sum(len(f) // 3 for fs in parts.values() for f in fs)
    print(
        f"Built {output.name}: {total / 1024 / 1024:.2f} MB, {tri_total:,} triangles, {len(nodes)} nodes, {len(mats)} PBR materials"
    )


def main():
    import argparse, hashlib

    global quality
    cli = argparse.ArgumentParser()
    cli.add_argument("--quality", choices=("mobile", "standard", "ultra"), default="standard")
    cli.add_argument(
        "--out", type=Path, default=Path(__file__).resolve().parents[1] / "frontend/public/examples"
    )
    opt = cli.parse_args()
    parts.clear()
    pivots.clear()
    quality = ("mobile", "standard", "ultra").index(opt.quality)
    opt.out.mkdir(exist_ok=True, parents=True)
    part("Garden/Ground")
    build_courtyard_and_plinth()
    build_body_and_veranda()
    build_dougong_and_rafters()
    build_xieshan_roof()
    build_garden()
    study()
    if __package__:
        from .hall_light import build_lights
    else:
        from hall_light import build_lights
    build_lights(opt.out)
    out = opt.out / ("song-hall" + ("-mobile", "", "-ultra")[quality] + ".glb")
    export_glb(out)
    meta = dict(
        title="听雨轩 · 宋式园林书斋",
        source="原创教学设计，非文物测绘",
        script="scripts/build_song_hall.py",
        quality=opt.quality,
        file=out.name,
        sha256=hashlib.sha256(out.read_bytes()).hexdigest(),
        bytes=out.stat().st_size,
    )
    out.with_name(out.stem + "-case.json").write_text(
        json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf8"
    )


if __name__ == "__main__":
    main()

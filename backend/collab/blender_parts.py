"""Original conjectural timber architecture, in Blender's Z-up coordinates."""
from math import cos, sin, tau

import bpy
import bmesh
from mathutils import Vector


class Part:
    """A named, editable group of closed solids sharing one physical finish."""

    def __init__(self, name, key, materials):
        self.name, self.material = name, materials[key]
        self.vertices, self.faces = [], []

    def loft(self, rings):
        first, n = len(self.vertices), len(rings[0])
        for ring in rings:
            self.vertices.extend(ring)
        self.faces.append(tuple(reversed(range(first, first + n))))
        for r in range(len(rings) - 1):
            start = first + n * r
            for j in range(n):
                a, b = start + j, start + (j + 1) % n
                self.faces.append((a, b, b + n, a + n))
        self.faces.append(tuple(range(len(self.vertices) - n, len(self.vertices))))

    def roof_plane(self, point, width, depth):
        # A single closed grid avoids coincident faces between neighbouring tile courses.
        k = len(self.vertices)
        row = width + 1
        layer = row * (depth + 1)
        for offset in (-.112, 0):
            for j in range(depth + 1):
                for i in range(width + 1):
                    self.vertices.append(point(2*i/width-1, j/depth, offset))
        for j in range(depth):
            for i in range(width):
                a = k + row*j + i
                face = (a, a+1, a+row+1, a+row)
                self.faces.extend((face, tuple(t+layer for t in reversed(face))))
        for a in (k, k + row*depth):
            for i in range(width):
                b = a+i
                self.faces.append((b, b+1, b+1+layer, b+layer))
        for a in (k, k+width):
            for j in range(depth):
                b = a+row*j
                self.faces.append((b, b+row, b+row+layer, b+layer))

    def box(self, x, y, z, w, d, h, taper=1):
        self.loft([[(x + a*w*t/2, y + b*d*t/2, z + h*s/2)
                    for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
                   for s, t in ((-1, taper), (1, 1))])

    def lathe(self, x, y, profile, n):
        self.loft([[(x + radius*cos(tau*k/n), y + radius*sin(tau*k/n), z)
                    for k in range(n)] for z, radius in profile])

    def pipe(self, points, radius, n=8):
        points = list(map(Vector, points))
        rings = []
        axis = Vector((0, 0, 1))
        for i, p in enumerate(points):
            tangent = (points[min(i + 1, len(points)-1)] - points[max(i-1, 0)]).normalized()
            if abs(tangent.dot(axis)) > 0.98:
                axis = Vector((1, 0, 0))
            across = tangent.cross(axis).normalized()
            axis = across.cross(tangent).normalized()
            r = radius[i] if isinstance(radius, list) else radius
            rings.append([p + r * (cos(tau*j/n)*across + sin(tau*j/n)*axis) for j in range(n)])
        self.loft(rings)

    def finish(self, bevel=0):
        if not self.faces:
            return
        mesh = bpy.data.meshes.new(self.name)
        mesh.from_pydata(self.vertices, [], self.faces)
        mesh.materials.append(self.material)
        bm = bmesh.new()
        bm.from_mesh(mesh)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
        if bevel:
            bmesh.ops.bevel(bm, geom=[e for e in bm.edges if e.calc_face_angle(0) > 0.6],
                            offset=bevel, segments=1, affect="EDGES", clamp_overlap=True)
        bm.to_mesh(mesh)
        bm.free()
        obj = bpy.data.objects.new(self.name, mesh)
        bpy.context.scene.collection.objects.link(obj)


def column(materials, optimize, x=0, y=0, z=0, hall=False):
    """Stone base, convex entasis, lacquered neck, collars and bearing plate."""
    foot = Part("柱础 · 覆盆", "stone", materials)
    body = Part("檐柱 · 梭形柱身", "wood", materials)
    trim = Part("柱头 · 沥粉金箍", "gold", materials)
    cap = Part("柱头 · 青绿承盘", "jade", materials)
    n = (16 if optimize else 28) if hall else (40 if optimize else 72)

    def profile(part, rings):
        part.lathe(x, y, [(z + a, b) for a, b in rings], n)

    foot.box(x, y, z+.05, .61, .61, .1, 1.08)
    profile(foot, [(.1, .305), (.139, .302), (.155, .265), (.187, .267),
                   (.199, .29), (.224, .281), (.252, .255), (.272, .2), (.294, .188)])
    profile(body, [(.294, .176), (.62, .18), (1.45, .178), (2.46, .161), (2.72, .155)])
    profile(cap, [(2.72, .157), (2.78, .172), (2.81, .193), (2.85, .207)])
    cap.box(x, y, z + 2.9, .45, .45, .1, .86)
    for at, r in ((.31, .185), (2.60, .162), (2.665, .162), (2.76, .174)):
        profile(trim, [(at, r), (at + .017, r)])
    if not hall:
        for j in range(16):
            ang = tau*j/16
            for h, rad in ((.38, .18), (2.631, .158)):
                trim.pipe([(rad2*cos(ang), rad2*sin(ang), h) for rad2 in (rad-.005, rad+.008)], .012)
            # Repeated carved petals around the foot.
            petal = [(.223, .282, -.14), (.243, .272, -.09), (.268, .217, 0),
                     (.243, .272, .09), (.223, .282, .14)]
            foot.pipe([(r*cos(ang+a), r*sin(ang+a), h) for h, r, a in petal], .0065)
    foot.finish(.003 if not hall else 0)
    body.finish()
    trim.finish()
    cap.finish(.004)


def dougong(materials, optimize, x=0, y=0, z=0, hall=False):
    """Crossed arms with curved shoulders, flared blocks, inlays and purlin."""
    scale = .485 if hall else 1
    jade = Part("斗拱 · 栌斗与散斗", "jade", materials)
    wood = Part("斗拱 · 华拱", "wood", materials)
    arm = Part("斗拱 · 横栱", "amber", materials)
    top = Part("斗拱 · 承檩", "dark", materials)
    inlay = Part("斗拱 · 金线卷云", "gold", materials)

    def coords(a, b, c, turn=False):
        return x + (b if turn else a)*scale, y + (a if turn else b)*scale, z + c*scale

    def block(a, b, h, w):
        jade.box(*coords(a, b, h+w*.19), w*scale, w*scale, w*.38*scale, .71)
        jade.box(*coords(a, b, h+w*.525), w*.88*scale, w*.88*scale, w*.29*scale)
        inlay.box(*coords(a, b, h+w*.407), w*.96*scale, w*.96*scale, w*.03*scale)

    def arch(part, offset, level, span, turn=False):
        # Broad horizontal top, stepped tips and a pair of swept shoulders.
        shoulder = [(1, .258), (1, .148), (.91, .148), (.878, .106),
                    (.78, .1), (.695, .069), (.63, .022), (.59, 0)]
        section = [(s*span*a, h+level) for s, path in
                   ((1, shoulder), (-1, reversed(shoulder))) for a, h in path]
        part.loft([[coords(a, offset+d, h, turn) for a, h in section] for d in (-.12, .12)])
        for side in (-1, 1):
            front = offset + .12*side
            inlay.pipe([coords(a*span, front, level + h, turn) for a, h in
                        ((-.91, .206), (-.69, .206), (-.53, .132), (.53, .132),
                         (.69, .206), (.91, .206))], .012*scale, 6 if optimize else 10)
            if not hall:
                for a in (-.79, .79):
                    inlay.pipe([coords(a*span, front + delta*side, level+.164, turn)
                                for delta in (-.005, .015)], .025, 12 if optimize else 24)

    block(0, 0, 0, .63)
    arch(wood, 0, .4221, .88, True)
    for b in (-.695, 0, .695):
        block(0, b, .6801, .33)
        arch(arm, b, .9012, .84)
        for a in (-.666, 0, .666):
            block(a, b, 1.1592, .307)
    for a in (-.666, 0, .666):
        arch(wood, a, 1.36489, 1.12, True)
        for b in (-.94, .94):
            block(a, b, 1.62289, .32)
    for b in (-.94, .94):
        top.box(*coords(0, b, 1.95729), 2.22*scale, .274*scale, .24*scale)
        inlay.box(*coords(0, b, 1.876), 2.235*scale, .28*scale, .021*scale)
    for part in (wood, jade, arm, top):
        part.finish(0 if hall else .009)
    inlay.finish()


def roof(mats, optimize, xend, yend, rise=1.7):
    """Four cambered roof planes sharing hip lines and a continuous raised eave."""
    deck = Part("庑殿顶 · 板瓦", "tile", mats)
    pans = Part("庑殿顶 · 筒瓦与瓦当", "glaze", mats)
    crest = Part("正脊 · 垂脊与鸱尾", "glaze", mats)
    fascia = Part("檐口 · 连檐", "wood", mats)
    stripe = Part("檐口 · 金线", "gold", mats)
    rafters = Part("檐下 · 飞椽", "amber", mats)
    ridge = max(.36, xend - 2.28)
    lift = rise - 1.7
    n = 10 if optimize else 13
    sides = 6 if optimize else 8
    for end in (False, True):
        for sign in (-1, 1):
            def point(u, t, h=0):
                # t runs downslope. Both neighbouring profiles meet at |u| = 1.
                a = ridge + (xend-ridge)*t
                b = .062 + (yend-.062)*t
                z = 6.08 + lift - rise*(1.52*t - .52*t*t) + .56*(u**6)*(t**3) + h
                return (sign*a, u*b, z) if end else (u*a, sign*b, z)

            count = round((yend if end else xend) * (10 if optimize else 13))
            deck.roof_plane(point, count, n)
            for i in range(count):
                left, right = 2*i/count-1, 2*(i+1)/count-1
                u = (left+right)/2
                start = .065 if end else .027
                if end:
                    start += .12*(i % 2)
                pans.pipe([point(u, start+(1.007-start)*j/n, .016) for j in range(n+1)],
                          [.044*min(1, (j+1)*4/n) for j in range(n+1)] if end else .044, sides)
                pans.pipe([point(u, 1.002, .006), point(u, 1.014, .006)], .064, sides+2)
                if i % 2 == 0:
                    rafters.pipe([point(u, .61, -.15), point(u, .79, -.148),
                                  point(u, .987, -.152)], .055, sides)
            fascia.pipe([point(2*i/count-1, .992, -.10) for i in range(count+1)], .09, 8)
            stripe.pipe([point(2*i/count-1, 1.015, -.108) for i in range(count+1)], .021, 6)
            if not end:
                for corner in (-1, 1):
                    crest.pipe([point(corner, j/n, .081) for j in range(n+1)], .105, 10)
                    crest.pipe([point(corner, .95, .074), point(corner, 1.002, .125),
                                point(corner, 1.032, .23)], .097, 10)

    crest.box(0, 0, 6.16+lift, 2*ridge+.15, .27, .22)
    crest.pipe([(-ridge-.14, 0, 6.28+lift), (ridge+.14, 0, 6.28+lift)], .098, 14)
    for s in (-1, 1):
        crest.pipe([(s*(ridge+a), 0, z+lift) for a, z in
                    ((-.15, 6.28), (.015, 6.32), (.123, 6.43), (.17, 6.61), (.12, 6.73))], .128, 12)
        stripe.pipe([(s*(ridge+.125), -.135, 6.46+lift), (s*(ridge+.125), .135, 6.46+lift)], .047, 12)
    for obj in (deck, pans, crest, fascia, stripe, rafters):
        obj.finish()


def hall(materials, optimize, bays, form=None):
    half = bays * 1.34
    depth = 1.32 if bays == 1 else 2.03
    base = Part("台基 · 须弥座", "stone", materials)
    treads = Part("踏跺 · 青石阶", "stone", materials)
    frame = Part("梁架 · 额枋与檩", "wood", materials)
    cornice = Part("梁架 · 平板枋", "jade", materials)
    line = Part("梁架 · 彩画收边", "gold", materials)
    backing = Part("围护 · 灰墙", "plaster", materials)
    panes = Part("门窗 · 素绢", "paper", materials)
    lattice = Part("门窗 · 棂格", "dark", materials)
    doors = Part("门窗 · 裙板", "amber", materials)
    for z, w, h in ((.085, .84, .17), (.29, .71, .24), (.478, .85, .136)):
        base.box(0, 0, z, 2*(half+w), 2*(depth+w), h)
    for i in range(4):
        treads.box(0, -depth - 1.07 - .28*i, .06825*(4-i), 2.16 if bays%2 else 4.95,
                   .295, .1365*(4-i))
    for i in range(bays+1):
        x = -half + i*2.68
        for side in (-1, 1):
            column(materials, optimize, x, depth*side, .546, True)
            dougong(materials, optimize, x, depth*side, 3.496, True)
        frame.box(x, 0, 3.315, .22, depth*2+.43, .22)
        if i in (0, bays):
            column(materials, optimize, x, 0, .546, True)
            dougong(materials, optimize, x, 0, 3.496, True)
    for side in (-1, 1):
        y = side*depth
        frame.box(0, y, 3.18, half*2+.82, .22, .255)
        cornice.box(0, y, 3.405, half*2+.86, .26, .125)
        line.box(0, y, 3.34, half*2+.89, .274, .023)
        frame.box(0, y-side*.51, 4.73, half*2+1.35, .19, .17)
        backing.box(side*(half-.31), 0, 1.82, .18, 2*depth-1, 2.556)
        for h in (.685, 1.24, 2.85, 3.07):
            lattice.box(side*(half-.2), 0, h, .07, 2*depth-.78, .07)
        for n in range(2):
            cy = (n-.5)*(depth-.48)
            panes.box(side*(half-.18), cy, 2.05, .06, depth-.62, 1.47)
            for j in range(6):
                lattice.box(side*(half-.122), cy+(j-2.5)*(depth-.62)/5, 2.05, .06, .044, 1.56)
            for h in (1.31, 1.57, 2.52, 2.79):
                lattice.box(side*(half-.11), cy, h, .063, depth-.54, .048)
        for i in range(bays):
            cx = -half + (i+.5)*2.68
            y = side*(depth-.45)
            backing.box(cx, y, 1.858, 2.68, .1, 2.624)
            for panel in range(4):
                xp = cx + (panel-1.5)*.59
                yp = y+side*.081
                panes.box(xp, yp, 2.005, .557, .065, 1.6)
                doors.box(xp, yp, .925, .554, .09, .587)
                for j in (-1, 0, 1):
                    lattice.box(xp+j*.19, yp+side*.057, 2.03, .031, .055, 1.6)
                lattice.box(xp-.285, yp+side*.048, 1.807, .05, .093, 2.418)
                for h in (1.207, 1.42, 2.5, 2.796):
                    lattice.box(xp, yp+side*.069, h, .565, .064, .044)
                if panel in (1, 2):
                    xh = xp+(.195 if panel == 1 else -.195)
                    line.pipe([(xh, yp+side*.095, 1.21), (xh, yp+side*.149, 1.21)], .047)
            for h in (.61, 1.209, 2.815, 3.011):
                frame.box(cx, y+side*.128, h, 2.642, .21, .079)
            frame.box(cx+1.19, y+side*.125, 1.81, .104, .13, 2.42)
    base.finish(.024)
    treads.finish(.016)
    for obj in (frame, cornice, line, backing, panes, doors, lattice):
        obj.finish()
    projection = 2.68 * form["eave_ratio"] if form else 1.48
    rise = 2.68 * form["rise_ratio"] if form else 1.7
    roof(materials, optimize, half+projection, depth+1.38, rise)

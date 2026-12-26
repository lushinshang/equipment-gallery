"""F-16V Block 70 戰鬥機 的分解圖模型。執行：./make.sh f-16v-block70

座標 (f, s, z)：f = 前方、s = 左側、z = 向上，單位公尺。成對零件只做左側（s > 0）。
原點：空速管尖 f=0、地面 z=0。比例取自公有領域三視圖（早期型號），約 61.4 px/m：
https://commons.wikimedia.org/wiki/File:General_Dynamics_F-16_Fighting_Falcon_3-view_line_drawing.png
"""
import math
import sys

from mathutils import Vector

sys.path.insert(0, "/workspace/scripts")
from modelkit import PALETTE, Part, circle, lerp, run, section  # noqa: E402

PALETTE["Paint"] = ("#8b949d", 0.55, 0.15, 0.0)
PALETTE["PaintUpper"] = ("#6d7782", 0.55, 0.15, 0.0)
PALETTE["Radome"] = ("#59616a", 0.60, 0.05, 0.0)
PALETTE["Canopy"] = ("#5a4d33", 0.07, 0.75, 0.0)
PALETTE["Screen"] = ("#2f8f7a", 0.30, 0.00, 0.6)

# ---- 比例常數
NOSE_F, RADOME_AFT, FWD_AFT, CENTER_AFT, AFT_END, NOZZLE_END = -0.45, -2.25, -7.2, -10.8, -13.6, -14.6
WING_Z, HALF_SPAN, TAIL_Z, TAIL_F = 2.03, 4.725, 5.09, -15.03

# 機身站位：f, 半寬, 頂 z, 底 z, 最寬處 z
STATIONS = [
    (NOSE_F, 0.015, 2.045, 2.015, 2.03),
    (-0.8, 0.13, 2.17, 1.95, 2.05),
    (-1.5, 0.31, 2.37, 1.86, 2.09),
    (RADOME_AFT, 0.45, 2.53, 1.80, 2.13),
    (-3.0, 0.55, 2.63, 1.77, 2.18),
    (-4.0, 0.66, 2.66, 1.76, 2.15),
    (-4.7, 0.72, 2.66, 1.75, 2.10),
    (-5.8, 0.80, 2.68, 1.74, 2.07),
    (-6.6, 0.85, 2.77, 1.73, 2.05),
    (FWD_AFT, 0.90, 2.80, 1.72, 2.04),
    (-8.5, 0.98, 2.76, 1.13, 2.03),
    (CENTER_AFT, 0.90, 2.69, 1.13, 2.02),
    (-12.0, 0.76, 2.63, 1.22, 1.99),
    (-13.0, 0.64, 2.57, 1.32, 1.96),
    (AFT_END, 0.56, 2.50, 1.40, 1.95),
]


def station(f):
    for a, b in zip(STATIONS, STATIONS[1:]):
        if b[0] <= f <= a[0]:
            t = (a[0] - f) / (a[0] - b[0])
            return [lerp(a[i], b[i], t) for i in range(1, 5)]
    raise ValueError(f)


def ring(f, w, top, bottom, mid, ptop=2.0, pbot=2.4, n=48, rake=0.0):
    """上下不對稱的截面環；rake 讓下緣往後退（進氣口斜切）。"""
    out = []
    for i in range(n):
        a = 2 * math.pi * i / n
        c, d = math.cos(a), math.sin(a)
        p, h = (ptop, top - mid) if d >= 0 else (pbot, mid - bottom)
        z = mid + h * math.copysign(abs(d) ** (2 / p), d)
        out.append(Vector((f - rake * (top - z), w * math.copysign(abs(c) ** (2 / p), c), z)))
    return out


def body(f, **kw):
    return ring(f, *station(f), **kw)


def panel(part, stations, mat, x0=0.0, x1=1.0, vertical=False, chordwise=12):
    """多站位翼面。stations = (展向位置, 前緣 f, 後緣 f, 最大厚度 m, 另一軸位置)。

    x0、x1 只取弦長的一段，用來把舵面從翼面切開；可以是固定值或隨展向位置變的函式。
    vertical：展向朝上（垂直尾翼）。
    """
    rings = []
    for span, lead, trail, thick, off in stations:
        a, b = (x(span) if callable(x) else x for x in (x0, x1))
        top, low = [], []
        for i in range(chordwise + 1):
            x = a + (b - a) * (1 - math.cos(math.pi * i / chordwise)) / 2
            y = 5 * thick * (0.2969 * math.sqrt(x) - 0.126 * x - 0.3516 * x ** 2 + 0.2843 * x ** 3 - 0.1015 * x ** 4) + 0.006
            f = lead + (trail - lead) * x
            for side, sgn in ((top, 1), (low, -1)):
                side.append(Vector((f, off + sgn * y, span) if vertical else (f, span, off + sgn * y)))
        rings.append(top + low[::-1])
    part.loft(rings, mat)


def between(stations, lo, hi):
    """取 lo 到 hi 之間的站位，兩端內插。"""
    def at(v):
        for a, b in zip(stations, stations[1:]):
            if a[0] <= v <= b[0]:
                return tuple(lerp(p, q, (v - a[0]) / (b[0] - a[0])) for p, q in zip(a, b))
        raise ValueError(v)
    return [at(lo)] + [s for s in stations if lo < s[0] < hi] + [at(hi)]


def blade(part, pts, thick, mat, axis=(0, 1, 0)):
    """任意多邊形薄板（沿 axis 長出厚度）。pts 依序繞一圈。"""
    off = Vector(axis).normalized() * (thick / 2)
    n = len(pts)
    verts = [Vector(p) - off for p in pts] + [Vector(p) + off for p in pts]
    # 大面排在前面、窄邊在後：點選時先命中寬面
    faces = [list(range(n, 2 * n)), list(range(n))] + [[i, (i + 1) % n, n + (i + 1) % n, n + i] for i in range(n)]
    part.solid(verts, faces, mat)


def radome():
    p = Part()
    p.shell([body(f) for f in (NOSE_F, -0.6, -0.8, -1.15, -1.5, -1.9, RADOME_AFT)], 0.035, "Radome", "Black")
    p.cyl((0, 0, 2.03), (-0.52, 0, 2.03), 0.008, "DarkMetal", r1=0.028)
    return p


def radar():
    p = Part()
    p.cyl((-1.78, 0, 2.11), (-1.86, 0, 2.11), 0.235, "DarkMetal", n=32)
    for i in range(-4, 5):
        for j in range(-4, 5):
            if i * i + j * j <= 18:
                p.box((-1.77, i * 0.045, 2.11 + j * 0.045), (0.012, 0.025, 0.025), "Steel", bevel=0)
    p.box((-2.02, 0, 2.11), (0.34, 0.38, 0.34), "Olive", bevel=0)
    p.box((-2.36, 0, 2.11), (0.34, 0.30, 0.28), "DarkMetal", bevel=0)
    for k in range(5):
        p.box((-2.26 - k * 0.05, 0, 2.27), (0.02, 0.28, 0.05), "Steel", bevel=0)
    return p


def forward_fuselage():
    p = Part()
    p.shell([body(f) for f in (RADOME_AFT, -2.6, -3.0, -3.5, -4.0, -4.7, -5.3, -5.8, -6.2, -6.6, FWD_AFT)],
            0.04, "Paint", "PaintDark")
    # 座艙開口：貼在蒙皮上的深色凹槽
    deck = []
    for f, w in ((-3.0, 0.06), (-3.6, 0.30), (-4.3, 0.39), (-5.2, 0.39), (-5.9, 0.30), (-6.4, 0.12)):
        half, top, _, mid = station(f)
        pts = [Vector((f, w * (i / 4 - 1), mid + (top - mid) * math.sqrt(1 - (w * (i / 4 - 1) / half) ** 2) + 0.012))
               for i in range(9)]
        deck.append(pts + [v - Vector((0, 0, 0.03)) for v in pts[::-1]])
    p.loft(deck, "PaintDark")
    return p


def canopy():
    p = Part()
    # f, 半寬, 底 z, 高
    shape = [(-2.9, 0.07, 2.62, 0.04), (-3.3, 0.27, 2.62, 0.22), (-3.9, 0.39, 2.64, 0.45), (-4.6, 0.45, 2.64, 0.55),
             (-5.2, 0.44, 2.65, 0.51), (-5.8, 0.38, 2.68, 0.36), (-6.25, 0.28, 2.71, 0.21), (-6.6, 0.10, 2.74, 0.07)]

    def arch(f, w, z, h, grow=0.0):
        up = [Vector((f, (w + grow) * math.cos(math.pi * i / 20), z + (h + grow) * math.sin(math.pi * i / 20) ** 0.85))
              for i in range(21)]
        low = [Vector((f, w * math.cos(math.pi * (1 - i / 8)), z - 0.09)) for i in range(9)]
        return up + low
    p.shell([arch(*s) for s in shape], 0.02, "Canopy")
    p.shell([arch(-5.62, 0.40, 2.67, 0.41, 0.012), arch(-5.74, 0.385, 2.68, 0.375, 0.012)], 0.03, "DarkMetal")
    for side in (-1, 1):
        p.wire([(f, side * w, z - 0.01) for f, w, z, _ in shape], 0.028, "DarkMetal")
    return p


def seat():
    p = Part()
    lean = math.radians(60)  # 椅背後傾約 30 度
    p.box((-5.05, 0, 2.02), (0.55, 0.46, 0.14), "DarkMetal")
    p.box((-5.45, 0, 2.43), (0.85, 0.44, 0.16), "DarkMetal", pitch=math.pi - lean)
    p.box((-5.66, 0, 2.85), (0.22, 0.34, 0.24), "Black")
    p.box((-5.06, 0, 2.11), (0.46, 0.36, 0.06), "Olive")
    p.box((-5.38, 0, 2.45), (0.62, 0.32, 0.06), "Olive", pitch=math.pi - lean)
    for side in (-1, 1):
        p.wire([(-5.2, side * 0.23, 1.95), (-5.74, side * 0.2, 2.92)], 0.028, "Steel")
    p.wire([(-4.85, -0.09, 2.08), (-4.82, 0, 2.17), (-4.85, 0.09, 2.08)], 0.018, "Yellow")
    return p


def display():
    p = Part()
    p.box((-4.15, 0, 2.43), (0.23, 0.40, 0.44), "Black", bevel=0)  # 顯示器與後方機匣
    p.box((-4.275, 0, 2.46), (0.025, 0.24, 0.32), "Screen", bevel=0)
    for side in (-1, 1):
        p.box((-4.27, side * 0.16, 2.46), (0.03, 0.035, 0.30), "DarkMetal")
    return p


def gun():
    p = Part()
    s, z = 0.52, 2.30
    for i in range(6):
        a = math.tau * i / 6
        ds, dz = 0.055 * math.cos(a), 0.055 * math.sin(a)
        p.cyl((-4.6, s + ds, z + dz), (-6.0, s + ds, z + dz), 0.02, "DarkMetal", n=8)
    for f in (-4.65, -5.35):
        p.cyl((f, s, z), (f - 0.06, s, z), 0.095, "Steel")
    p.cyl((-5.95, s, z), (-6.45, s, z), 0.14, "Steel")
    p.cyl((-6.4, 0.27, 2.27), (-7.05, 0.27, 2.27), 0.25, "Olive")
    p.box((-6.45, 0.42, 2.30), (0.28, 0.22, 0.12), "DarkMetal")
    return p


def intake():
    p = Part()

    def duct(f, w, top, bottom, rake=0.0):
        return ring(f, w, top, bottom, (top + bottom) / 2 + 0.02, ptop=3.6, pbot=2.3, rake=rake)
    p.shell([duct(-4.55, 0.66, 1.66, 1.04, 0.45), duct(-4.95, 0.68, 1.69, 1.04, 0.2), duct(-5.6, 0.72, 1.74, 1.05),
             duct(-6.4, 0.77, 1.75, 1.08), duct(FWD_AFT, 0.82, 1.75, 1.12), duct(-8.3, 0.80, 1.60, 1.12)],
            0.06, "Paint", "Black")
    p.box((-5.9, 0, 1.745), (1.9, 0.5, 0.07), "PaintDark")  # 分流板與機身的接合
    return p


def center_fuselage():
    p = Part()
    p.shell([body(f, pbot=2.8) for f in (FWD_AFT, -7.6, -8.0, -8.5, -9.3, -10.1, CENTER_AFT)],
            0.05, "Paint", "PaintDark")
    # 背部檢修蓋
    p.box((-8.6, 0, 2.765), (1.5, 0.34, 0.03), "PaintUpper", bevel=0.008)
    return p


def aft_fuselage():
    p = Part()
    p.shell([body(f, pbot=2.6) for f in (CENTER_AFT, -11.4, -12.0, -12.5, -13.0, AFT_END)], 0.05, "Paint", "PaintDark")
    for side in (-1, 1):  # 機身兩側整流罩，水平尾翼與減速板裝在上面
        def lump(f, inner, outer, h):
            return ring(f, (outer - inner) / 2, 1.96 + h, 1.96 - h, 1.96, ptop=2.6, pbot=2.6, n=24)
        rings = []
        for f, inner, outer, h in ((-10.8, 0.72, 1.22, 0.13), (-11.6, 0.62, 1.20, 0.15),
                                   (-12.6, 0.55, 1.18, 0.13), (-13.45, 0.48, 1.15, 0.09)):
            rings.append([v + Vector((0, side * (inner + outer) / 2, 0)) for v in lump(f, inner, outer, h)])
        p.loft(rings, "Paint")
    return p


def engine():
    p = Part()
    z = 1.94
    p.revolve((-9.0, 0, z), (-0.45, 0, 0), [(0, 0.015), (1, 0.15)], "Steel")  # 進氣錐
    for i in range(18):
        a = math.tau * i / 18
        d = Vector((0, math.cos(a), math.sin(a)))
        p.box(Vector((-9.47, 0, z)) + d * 0.26, (0.04, 0.05, 0.25), "DarkMetal", pitch=a - math.pi / 2, axis="f", bevel=0)
    p.tube((-9.38, 0, z), (-9.9, 0, z), 0.43, 0.05, "Steel")
    p.revolve((-9.48, 0, z), (-4.1, 0, 0),
              [(0, 0.15), (0.06, 0.17), (0.1, 0.38), (0.3, 0.36), (0.34, 0.29), (0.5, 0.28), (0.55, 0.39), (0.66, 0.40),
               (0.7, 0.36), (1, 0.34)], "DarkMetal", n=32)
    for f, r, m in ((-9.9, 0.44, "Steel"), (-10.55, 0.39, "Copper"), (-11.6, 0.32, "Steel"), (-12.2, 0.42, "Burnt"),
                    (-13.0, 0.38, "Steel")):
        p.cyl((f, 0, z), (f - 0.08, 0, z), r, m, n=32)
    for a in (0.6, 2.5, 4.0, 5.4):
        p.wire([(-9.9, 0.45 * math.cos(a), z + 0.45 * math.sin(a)), (-11.0, 0.36 * math.cos(a + .3), z + 0.36 * math.sin(a + .3)),
                (-12.2, 0.43 * math.cos(a), z + 0.43 * math.sin(a))], 0.022, "Copper")
    return p


def nozzle():
    p = Part()
    z = 1.95
    p.shell([circle((AFT_END, 0, z), (-1, 0, 0), 0.55, 16), circle((-13.95, 0, z), (-1, 0, 0), 0.56, 16)], 0.07, "Steel", "Black")
    p.shell([circle((-13.93, 0, z), (-1, 0, 0), 0.53, 16), circle((NOZZLE_END, 0, z), (-1, 0, 0), 0.43, 16)],
            0.035, "Burnt", "Black")
    return p


def cft():
    p = Part()
    rings = []
    # 下緣埋進機翼，只露出上半弧面
    for f, s, w, top in ((-5.8, 0.66, 0.03, 2.20), (-6.6, 0.72, 0.24, 2.46), (-7.5, 0.80, 0.42, 2.62),
                         (-9.0, 0.82, 0.48, 2.66), (-10.3, 0.78, 0.42, 2.57), (-11.3, 0.74, 0.24, 2.36),
                         (-11.9, 0.72, 0.03, 2.12)):
        rings.append([v + Vector((0, s, 0)) for v in ring(f, w, top, 1.98, 2.08, ptop=2.2, pbot=2.6, n=32)])
    p.loft(rings, "Paint")
    return p


WING = [(0.45, -3.8, -10.75, 0.05, 2.08), (0.66, -4.15, -10.75, 0.20, 2.07), (0.80, -4.48, -10.75, 0.30, 2.05),
        (0.95, -4.95, -10.74, 0.30, 2.04), (1.25, -5.86, -10.72, 0.25, WING_Z), (1.42, -7.1, -10.7, 0.20, WING_Z),
        (3.0, -8.22, -10.68, 0.12, WING_Z), (HALF_SPAN, -9.5, -10.67, 0.055, WING_Z)]
FLAPERON = (1.5, 3.1)  # 襟副翼的內、外端；外側後緣是固定的


def flaperon_f(s):
    return lerp(-10.12, -10.42, (s - 1.5) / 3.16)


def wing():
    p = Part()
    lo, hi = FLAPERON

    def cut(gap):
        def x(s):
            _, lead, trail, _, _ = between(WING, s, HALF_SPAN)[0] if s < HALF_SPAN else WING[-1]
            return (lead - flaperon_f(s) - gap) / (lead - trail)
        return x
    panel(p, between(WING, 0.45, lo), "Paint")
    panel(p, between(WING, lo, hi), "Paint", x1=cut(-0.012))
    panel(p, between(WING, hi, HALF_SPAN), "Paint")
    # 固定翼面內的薄片遮住轉軸與兩端切縫。
    def backing(start, end, x1):
        thin = [(s, lead, trail, thick * 0.35, z) for s, lead, trail, thick, z in between(WING, start, end)]
        panel(p, thin, "PaintDark", x0=cut(-0.02), x1=x1)
    backing(lo + 0.012, hi - 0.012, cut(0.02))
    backing(lo, lo + 0.012, 1.0)
    backing(hi - 0.012, hi, 1.0)
    a, b = (flaperon_f(lo), lo, WING_Z), (flaperon_f(hi), hi, WING_Z)
    flap = p.child("Flaperon", a, Vector(b) - Vector(a))
    panel(flap, between(WING, lo + 0.012, hi - 0.012), "Paint", x0=cut(0.012))

    def top(s):  # 翼面上緣高度（貼分界線用）
        return WING_Z + 0.5 * (0.20 if s < 1.5 else lerp(0.19, 0.055, (s - 1.46) / 3.26))
    a, b = (1.5, -7.55), (4.66, -9.83)  # 前緣襟翼分界
    p.wire([(lerp(a[1], b[1], t), lerp(a[0], b[0], t), top(lerp(a[0], b[0], t)) - 0.012) for t in (0, .25, .5, .75, 1)],
           0.018, "PaintDark")
    return p


def missile():
    p = Part()
    s, z = 4.85, 2.0
    p.box((-9.9, 4.74, WING_Z - 0.01), (2.0, 0.09, 0.10), "PaintDark")  # 翼尖掛架
    p.cyl((-8.2, s, z), (-11.1, s, z), 0.072, "White")
    p.revolve((-8.2, s, z), (0.36, 0, 0), [(0, 0.072), (0.5, 0.055), (1, 0.008)], "Radome")
    for k in range(4):
        a = math.pi / 4 + k * math.pi / 2
        d = Vector((0, math.cos(a), math.sin(a)))
        n = d.cross(Vector((1, 0, 0)))
        base = Vector((0, s, z))
        for f0, chord, span in ((-9.15, 0.36, 0.15), (-10.65, 0.42, 0.17)):
            blade(p, [base + Vector((f0, 0, 0)) + d * 0.06, base + Vector((f0 - chord * .65, 0, 0)) + d * span,
                      base + Vector((f0 - chord, 0, 0)) + d * span, base + Vector((f0 - chord, 0, 0)) + d * 0.06],
                  0.014, "PaintLight", n)
    p.cyl((-9.55, s, z), (-9.62, s, z), 0.076, "Yellow")
    return p


def vtail():
    p = Part()
    # 垂尾根部整流罩與背鰭
    p.loft([section(f, w, h, z=z, power=3.0) for f, w, h, z in
            ((-10.9, 0.05, 0.06, 2.70), (-11.6, 0.14, 0.20, 2.80), (-13.0, 0.16, 0.27, 2.82), (-13.9, 0.11, 0.21, 2.86))],
           "Paint")
    blade(p, [(-9.3, 0, 2.70), (-11.75, 0, 3.17), (-11.75, 0, 2.75)], 0.07, "Paint")
    fin = [(3.02, -11.6, -13.8, 0.11, 0), (TAIL_Z, -13.73, TAIL_F, 0.052, 0)]
    lo, hi, x = 3.1, 4.9, 0.76  # 方向舵的下、上端與轉軸在弦長的位置
    panel(p, between(fin, 3.02, lo), "PaintUpper", vertical=True)
    panel(p, between(fin, lo, hi), "PaintUpper", x1=x - 0.006, vertical=True)
    panel(p, between(fin, hi, TAIL_Z), "PaintUpper", vertical=True)
    thin = [(z, lead, trail, thick * 0.35, off) for z, lead, trail, thick, off in between(fin, lo, hi)]
    panel(p, thin, "PaintDark", x0=x - 0.02, x1=x + 0.02, vertical=True)
    a, b = ((lerp(s[1], s[2], x), 0, s[0]) for s in between(fin, lo, hi))
    rudder = p.child("Rudder", a, Vector(b) - Vector(a))
    panel(rudder, between(fin, lo + 0.012, hi - 0.012), "PaintUpper", x0=x + 0.006, vertical=True)
    p.box((-13.8, 0, 2.95), (0.4, 0.12, 0.16), "PaintDark")
    return p


def htail():
    p = Part()
    z0, z1 = 1.96, 1.62
    p.hinge((-13.2, 1.14, z0), (0, 1, 0))
    panel(p, [(1.14, -11.85, -14.2, 0.11, z0), (2.0, -12.53, -14.2, 0.08, (z0 + z1) / 2),
               (2.80, -13.17, -14.0, 0.04, z1)], "PaintUpper")
    return p


def airbrake():
    p = Part()
    for name, z in (("Upper", 2.02), ("Lower", 1.90)):
        blade(p.child(name, (-13.4, 0.58, z), (0, 1, 0)),
              [(-13.4, 0.58, z), (-13.4, 1.11, z), (-14.1, 1.08, z), (-14.1, 0.62, z)], 0.07, "PaintDark", (0, 0, 1))
    p.cyl((-13.4, 0.6, 1.96), (-13.4, 1.1, 1.96), 0.04, "DarkMetal")
    return p


def ventral():
    p = Part()
    top = [(-10.45, 0.58, 1.34), (-11.95, 0.58, 1.34)]
    low = [(-11.85, 0.79, 0.92), (-10.95, 0.82, 0.68)]
    blade(p, top + low, 0.05, "PaintUpper", (0, 1, 0.35))
    return p


def wheel(p, center, r, width):
    c = Vector(center)
    half = Vector((0, width / 2, 0))
    p.revolve(c - half, half * 2, [(0, r * .7), (0.12, r * .94), (0.3, r), (0.7, r), (0.88, r * .94), (1, r * .7)], "Rubber", n=32)
    p.cyl(c - half * 1.12, c + half * 1.12, r * 0.48, "White")
    p.cyl(c - half * 1.25, c + half * 1.25, r * 0.16, "DarkMetal")


def nose_gear():
    p = Part()
    p.hinge((-5.85, 0, 1.12), (0, 1, 0))
    wheel(p, (-6.0, 0, 0.23), 0.23, 0.15)
    p.cyl((-5.93, 0, 0.6), (-5.85, 0, 1.12), 0.06, "White")
    for side in (-1, 1):
        p.wire([(-6.0, side * 0.11, 0.23), (-5.93, side * 0.08, 0.64)], 0.028, "Steel")
        p.box((-5.62, side * 0.27, 0.91), (0.55, 0.025, 0.40), "PaintLight")  # 艙門
    p.box((-5.93, 0, 0.64), (0.09, 0.22, 0.08), "Steel")
    p.wire([(-5.88, 0, 0.82), (-5.4, 0, 1.1)], 0.03, "Steel")
    return p


def main_gear():
    p = Part()
    p.hinge((-9.2, 0.62, 1.3), (0, 1, 0))
    wheel(p, (-9.4, 1.18, 0.36), 0.36, 0.22)
    p.wire([(-9.4, 1.02, 0.36), (-9.33, 0.92, 0.62), (-9.2, 0.62, 1.3)], 0.065, "White")
    p.wire([(-9.34, 0.92, 0.62), (-8.7, 0.55, 1.25)], 0.035, "Steel")
    p.box((-9.25, 0.82, 1.03), (0.75, 0.035, 0.46), "PaintLight", pitch=0.0, yaw=0.0)
    return p


def build():
    parts = {
        "Radome": radome(), "Radar": radar(), "ForwardFuselage": forward_fuselage(), "Canopy": canopy(),
        "Seat": seat(), "Display": display(), "Gun": gun(), "Intake": intake(), "CenterFuselage": center_fuselage(),
        "Cft": cft(), "Wing": wing(), "Missile": missile(), "Engine": engine(), "AftFuselage": aft_fuselage(),
        "Nozzle": nozzle(), "VTail": vtail(), "HTail": htail(), "Airbrake": airbrake(), "Ventral": ventral(),
        "NoseGear": nose_gear(), "MainGear": main_gear(),
    }
    return parts


run(build)

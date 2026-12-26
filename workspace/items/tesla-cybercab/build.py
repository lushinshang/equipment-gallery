"""Tesla Cybercab 2026，外觀與模組分解示意。執行 ./make.sh tesla-cybercab

(f, s, z) 依序為前、左、上，公尺。原點在全車長度與寬度中點的地面上。
軸心、輪拱、電池與電纜依緊急應變手冊線圖定位，車身曲率與機構為示意。
側板按輪拱、肩線、窗台、窗框、頂蓋分帶，共用交界控制點。成對件只建左側。
"""
import math
import sys

from mathutils import Vector

sys.path.insert(0, "/workspace/scripts")
from modelkit import PALETTE, Part, circle, lerp, run, section  # noqa: E402

PALETTE.update({
    "Gold": ("#e3bc76", 0.31, 0.29, 0.0),
    "Champagne": ("#efcb87", 0.35, 0.37, 0.0),
    "Bronze": ("#b18a51", 0.38, 0.42, 0.0),
    "Trim": ("#343538", 0.52, 0.09, 0.0),
    "Gasket": ("#111316", 0.63, 0.02, 0.0),
    "Graphite": ("#242429", 0.25, 0.18, 0.0),
    "Tint": ("#33363f", 0.105, 0.26, 0.0),
    "Lens": ("#162333", 0.10, 0.38, 0.0),
    "Light": ("#f6faff", 0.19, 0.10, 0.45),
    "LED": ("#c72522", 0.20, 0.20, 0.26),
    "Smoked": ("#60191c", 0.25, 0.18, 0.0),
    "Alu": ("#c0c4c7", 0.39, 0.68, 0.0),
    "Cast": ("#80878b", 0.49, 0.57, 0.0),
    "Pack": ("#625850", 0.55, 0.48, 0.0),
    "HV": ("#ff8014", 0.46, 0.06, 0.0),
    "Coolant": ("#378bb3", 0.48, 0.16, 0.0),
    "Felt": ("#404044", 0.92, 0.00, 0.0),
    "Upholstery": ("#a09a91", 0.75, 0.02, 0.0),
    "Insert": ("#c2bcb1", 0.80, 0.00, 0.0),
    "Screen": ("#101c29", 0.09, 0.18, 0.0),
})

NOSE, TAIL = 4.475 / 2, -4.475 / 2
HALF, HEIGHT = 1.753 / 2, 1.407
# 軸心 f、輪胎半徑、胎寬、輪圈半徑、輪拱半徑
FRONT = (1.518, 0.3576, 0.215, 0.2286, 0.414)
REAR = (-1.360, 0.4017, 0.225, 0.2667, 0.453)
OUT = 0.858
PACK_F, PACK_A, PACK_W = 1.08, -0.90, 0.68
BASE, FLOOR, STEP = 0.170, 0.330, 0.435
MOTOR_A = 1.15
HV_FRONT, HV_REAR = (-0.58, 0.417), (-0.73, 0.417)
PORT = (-2.005, 0.505, 0.38)
T, GAP = 0.010, 0.0022
SILL = 0.178
A_FOOT, B_FOOT = FRONT[0] - FRONT[4], -0.287
A_WAIST, B_WAIST = 0.962, -0.555
A_SHOULDER, B_SHOULDER = 1.012, -0.513
B_TOP, TIP = -0.672, -1.144
COWL, HEADER, HATCH = 1.286, 0.383, -0.885
FRONT_CORNER, REAR_CORNER = FRONT[0] + FRONT[4], -2.065
SIDE = (0, -1, 0)
DOWN = (0, 0, -1)
AXIS = (0, 1, 0)
DOOR_PIVOT, DOOR_AXIS = (0.993, 0.806, 0.951), (0.69, 0.35, -0.70)


def steps(n, start=0, end=1):
    return [lerp(start, end, i / n) for i in range(n + 1)]


def curve(*pts):
    """分段三次 Hermite 內插，斜率變號處保留極值。"""
    xs, ys = zip(*sorted(pts))
    d = [(b - a) / (v - u) for u, v, a, b in zip(xs, xs[1:], ys, ys[1:])]
    slopes = [d[0]] + [2 * a * b / (a + b) if a * b > 0 else 0 for a, b in zip(d, d[1:])] + [d[-1]]

    def at(x):
        x = min(xs[-1], max(xs[0], x))
        i = next(k for k in range(len(d)) if x <= xs[k + 1])
        h = xs[i + 1] - xs[i]
        t = (x - xs[i]) / h
        return (lerp(ys[i], ys[i + 1], t * t * (3 - 2 * t))
                + h * t * (1 - t) * lerp(slopes[i], -slopes[i + 1], t))
    return at


def panel(p, grid, mat, inward=SIDE, thick=T, gap=GAP, inside="Trim", rim="Gasket", lift=0, turn=None):
    """在共用網格上切板。邊緣各退半縫，沿指定方向向內封底，避免薄殼在尖角翻面。"""
    n, m = len(grid), len(grid[0])
    outer, inner, faces, colors = [], [], [], []
    for i, row in enumerate(grid):
        for j, v in enumerate(row):
            a = Vector(v)
            if gap:
                for k, last, other in ((i, n - 1, grid[1 if i == 0 else -2][j]),
                                       (j, m - 1, row[1 if j == 0 else -2])):
                    if k in (0, last):
                        delta = Vector(other) - Vector(v)
                        a += delta.normalized() * min(gap, delta.length * 0.28)
            direction = Vector(inward(v) if callable(inward) else inward).normalized()
            if turn is not None:
                direction = direction.lerp(Vector(turn), j / (m - 1)).normalized()
            outer.append(a - direction * lift)
            inner.append(a + direction * (thick - lift))
    count = n * m
    for i in range(n - 1):
        for j in range(m - 1):
            a = i * m + j
            face = [a, a + 1, a + m + 1, a + m]
            faces.extend((face, [k + count for k in reversed(face)]))
            colors.extend((mat(i, j) if callable(mat) else mat, inside))
    border = ([i * m for i in range(n)] + [(n - 1) * m + j for j in range(1, m)]
              + [i * m + m - 1 for i in reversed(range(n - 1))] + list(reversed(range(1, m - 1))))
    for a, b in zip(border, border[1:] + border[:1]):
        faces.append([a, b, b + count, a + count])
        colors.append(rim)
    p.solid(outer + inner, faces, colors)


def strip(p, low, high, mat, rows=4, bow=(0, 0, 0), **kw):
    grid = [[Vector(a).lerp(Vector(b), t) + Vector(bow) * (4 * t * (1 - t))
             for t in steps(rows)] for a, b in zip(low, high)]
    panel(p, grid, mat, **kw)


def sweep(p, points, radius, mat, n=10):
    """沿空間折線運送截面，電纜、膠條與螺旋彈簧的彎折處不留斷口。"""
    pts = list(map(Vector, points))
    tangents = [(b - a).normalized() for a, b in zip(pts, pts[1:])]
    rings = []
    u = Vector((0, 0, 1)) if abs(tangents[0].z) < 0.9 else Vector((1, 0, 0))
    for a, v, b in zip([tangents[0]] + tangents, pts, tangents + [tangents[-1]]):
        axis = (a + b).normalized()
        w = axis.cross(u).normalized()
        u = w.cross(axis)
        rings.append([v + (u * math.cos(q) + w * math.sin(q)) * radius
                      for q in steps(n, 0, math.tau)[:-1]])
    p.loft(rings, mat)


def cable(p, points, r=0.026):
    """接頭之間的轉彎用二次曲線過渡。"""
    pts = list(map(Vector, points))
    path = [pts[0]]
    for a, b, c in zip(pts, pts[1:], pts[2:]):
        d = min(0.044, (a - b).length * 0.42, (c - b).length * 0.42)
        u, v = b + (a - b).normalized() * d, b + (c - b).normalized() * d
        path.extend(u.lerp(b, t).lerp(b.lerp(v, t), t) for t in steps(4))
    sweep(p, path + [pts[-1]], r, "HV", 12)


# --------------------------------------------------------------- 側視、俯視的控制線
width = curve((FRONT_CORNER, 0.806), (1.76, 0.866), (1.56, HALF), (1.18, 0.871),
              (0.5, 0.852), (-0.45, 0.832), (-1.36, 0.815), (-1.67, 0.8),
              (-1.88, 0.762), (REAR_CORNER, 0.698))
shoulder_z = curve((FRONT_CORNER, 0.695), (1.76, 0.780), (1.47, 0.846), (1.08, 0.866),
                   (0.55, 0.898), (-0.45, 0.957), (-1.23, 0.976), (-1.66, 0.961), (REAR_CORNER, 0.923))
belt_z = curve((A_WAIST, 0.945), (0.4, 0.991), (-0.46, 1.057), (-0.79, 1.095),
               (-1.01, 1.136), (-1.097, 1.165), (TIP, 1.203))
belt_s = curve((A_WAIST, 0.789), (0.55, 0.76), (-0.5, 0.693), (-0.98, 0.655), (TIP, 0.607))
cap_z = curve((A_WAIST, 0.954), (0.80, 1.070), (0.55, 1.213), (0.30, 1.308),
              (0.08, 1.352), (-0.13, 1.361), (-0.43, 1.34), (B_TOP, 1.303), (TIP, 1.211))
cap_s = curve((A_WAIST, 0.787), (0.75, 0.742), (0.42, 0.684), (0.05, 0.637),
              (-0.54, 0.605), (-0.93, 0.60), (TIP, 0.604))
ridge = curve((COWL, 0.918), (1.10, 1.038), (0.87, 1.172), (0.65, 1.283),
              (HEADER, 1.364), (0.155, 1.397), (-0.09, HEIGHT), (-0.36, 1.392),
              (-0.65, 1.353), (HATCH, 1.31), (-1.2, 1.237), (-1.68, 1.101), (-2.178, 0.941))
roof_s = curve((COWL, 0.772), (1.03, 0.70), (HEADER, 0.596), (-0.04, 0.558),
               (HATCH, 0.537), (-1.23, 0.554), (-1.86, 0.57), (-2.178, 0.698))
camber = curve((COWL, -0.006), (HEADER, 0.022), (-0.10, 0.025), (HATCH, 0.022),
               (-1.65, 0.015), (-2.178, 0.012))
skew = curve((COWL, 0.191), (HEADER, 0.083), (0, 0.039), (HATCH, 0),
             (-1.8, -0.022), (-2.178, -0.113))


def side(f, z):
    """肩線以下微鼓，低處收進側裙。後輪上方另外擴出輪眉。"""
    arch = max(0, 1 - ((f - REAR[0]) / 0.88) ** 4)
    w = width(f) + 0.053 * arch ** 2
    t = min(1, max(0, (z - SILL) / (shoulder_z(f) - SILL)))
    # 前輪正上方的輪眉略向外翻，車身最大寬度不含鏡頭座。
    flare = 0.0078 * math.exp(-((f - 1.591) / 0.123) ** 2)
    s = min(HALF, w + flare - 0.102 * (t - 0.64) ** 2 - 0.008 * (1 - t) ** 4)
    return Vector((f, s, z))


def shoulder(f):
    return side(f, shoulder_z(f))


def belt(f):
    return Vector((f, belt_s(f), belt_z(f)))


def cap(f):
    return Vector((f, cap_s(f), cap_z(f)))


def roof(f, a):
    """f 沿車頂中線，a 為橫向比例。玻璃前緣往兩側後掠，行李廂末端反向包覆。"""
    return Vector((f - skew(f) * abs(a) ** 2.6, a * roof_s(f), ridge(f) - camber(f) * abs(a) ** 2.45))


def arc(axle, deg):
    c, r, _, _, radius = axle
    angle = math.radians(deg)
    return side(c + radius * math.cos(angle), r + radius * math.sin(angle))


def sill(f):
    return side(f, 0.30 + 0.048 * (A_FOOT - f) / (A_FOOT - B_FOOT))


def lower_grid(low, high, rows=12):
    """下邊與肩線之間沿側面取樣，端點可分別落在斜門縫的兩端。"""
    return [[side(lerp(a.x, b.x, v), lerp(a.z, b.z, v)) for v in steps(rows)] for a, b in zip(low, high)]


def wheel_house(p, axle, angles):
    """外板的折邊與內襯沿輪拱同心，保留輪胎的徑向間隙。"""
    c, r, *_ = axle
    lip = [arc(axle, a) for a in angles]
    inner = [Vector((v.x, 0.636 if axle == FRONT else 0.626, v.z)) for v in lip]
    if axle == FRONT and angles[-1] == 180:
        lip = [v - Vector((0, 0.036, 0)) for v in lip]
    strip(p, lip, inner, "Gasket", rows=2, gap=0, thick=0.008,
          inward=lambda v: (c - v.x, 0, r - v.z))


# --------------------------------------------------------------- 前蓋與包覆式前臉
def hood_surface(t, a):
    """前緣到擋風玻璃，近兩側隆起兩道稜脊。"""
    u = abs(a)
    lip = Vector((2.198 - 0.066 * u ** 2 - 0.047 * u ** 6, 0.608 * a, 0.625 + 0.030 * u ** 3))
    v = lip.lerp(roof(COWL, a), t)
    v.z += t * (1 - t) * (0.269 + 0.103 * u ** 3 + 0.077 * math.exp(-((u - 0.86) / 0.106) ** 2))
    return v


def hood():
    p = Part()
    panel(p, [[hood_surface(t, a) for t in steps(24)] for a in steps(36, -1, 1)], "Gold", DOWN)
    # 掀開時可見的內框、鎖扣與鉸鏈耳
    for m in (-1, 1):
        path = [hood_surface(t, m * a) - Vector((0, 0, 0.014))
                for t, a in ((0.07, 0), (0.07, 0.70), (0.18, 0.88), (0.50, 0.89),
                             (0.76, 0.88), (0.94, 0.78), (0.95, 0.4), (0.95, 0))]
        sweep(p, path, 0.012, "Trim")
        p.box(hood_surface(0.956, m * 0.64) - Vector((0, 0, 0.020)), (0.055, 0.043, 0.026), "Cast")
        p.cyl((1.156, m * 0.745, 0.916), (1.133, m * 0.745, 0.906), 0.011, "DarkMetal", n=12)
        p.cyl((1.141, m * 0.753, 0.914), (1.115, m * 0.758, 0.912), 0.009, "DarkMetal", n=12)
    p.box((2.118, 0, 0.637), (0.047, 0.085, 0.042), "DarkMetal")
    p.hinge((1.096, 0, 0.933), AXIS)
    return p


def nose_lip(a):
    u = abs(a)
    if u <= 0.75:
        return hood_surface(0, a / 0.75)
    t = (u - 0.75) * 4
    v = hood_surface(0, 1).lerp(shoulder(FRONT_CORNER), t)
    v.x += 0.033 * math.sin(math.pi * t)
    v.y += 0.019 * math.sin(math.pi * t)
    v.y = math.copysign(v.y, a)
    return v


nose_depth = curve((0, -0.025), (0.08, 0.004), (0.155, 0.010), (0.18, -0.036),
                   (0.32, -0.018), (0.57, 0.018), (0.84, NOSE - 2.198), (0.933, 0.026), (1, 0))
NOSE_ROWS = [0, 0.055, 0.105, 0.155, 0.18, 0.235, 0.29, 0.35, 0.49, 0.64, 0.76, 0.84, 0.915, 0.944, 0.969, 1]


def nose(a, v):
    q, u = nose_lip(a), abs(a)
    low = 0.238 - 0.052 * u ** 4
    z = lerp(low, q.z, v)
    q.x += nose_depth(v) * (1 - u ** 5)
    q.y += (1 if a > 0 else -1) * (side(FRONT_CORNER, z).y - side(FRONT_CORNER, q.z).y) * u ** 3
    q.z = z
    return q


def front_fascia():
    p = Part()

    def finish(i, j):
        v, a = NOSE_ROWS[j], abs((i + 0.5) / 32 - 1)
        if v < 0.18:
            return "Trim"
        if v >= 0.915 or (v >= 0.84 and a > 0.75):
            return "Graphite"
        return "Gold"

    def inward(v):
        return (-1 + (v.y / 0.8) ** 4, -0.98 * (v.y / 0.8) ** 3, 0)

    panel(p, [[nose(a, v) for v in NOSE_ROWS] for a in steps(64, -1, 1)], finish, inward, thick=0.012, turn=(-0.13, 0, -1))

    def detail(a0, a1, v0, v1, mat, n, rise, taper=0):
        grid = [[nose(lerp(a0, a1, t) * (1 - taper * h), lerp(v0, v1, h)) for h in steps(2)]
                for t in steps(n)]
        panel(p, grid, mat, inward, thick=rise + 0.002, gap=0, lift=rise, rim=mat)

    detail(-0.753, 0.753, 0.942, 0.967, "Light", 48, 0.002)
    for m in (-1, 1):
        # 兩端燈腔向上收尖，含分段式投射燈
        grid = [[nose(m * (0.749 + t * 0.228), lerp(0.942 - 0.051 * t, 0.968, h)) for h in steps(2)]
                for t in steps(12)]
        panel(p, grid, "Light", inward, thick=0.005, lift=0.003, gap=0)
        for k in range(6):
            a = 0.794 + k * 0.025
            detail(m * a, m * (a + 0.019), 0.855, 0.884, "Steel", 2, 0.003)
    detail(-0.749, 0.749, 0.159, 0.343, "Gasket", 48, 0.004, 0.083)
    for v in (0.204, 0.255, 0.306):
        detail(-0.696, 0.696, v, v + 0.011, "DarkMetal", 38, 0.009)
    for a in steps(12, -0.64, 0.64):
        detail(a - 0.005, a + 0.005, 0.183, 0.333, "Trim", 1, 0.008)
    for m in (-1, 1):
        p.box((2.122, m * 0.337, 0.417), (0.065, 0.106, 0.082), "Trim", bevel=0.008)
        strip(p, [nose(m, v) for v in NOSE_ROWS[:7] + [0.331]], [(FRONT_CORNER, 0.638 * m, nose(m, v).z)
              for v in NOSE_ROWS[:7] + [0.331]], "Gasket", rows=2, inward=(1, 0, 0), gap=0)
    p.cyl((2.174, 0, 0.362), (2.193, 0, 0.362), 0.018, "Graphite", n=16)
    p.cyl((2.192, 0, 0.362), (2.196, 0, 0.362), 0.011, "Lens", n=16)
    return p


FRONT_ARC = steps(32, 0, 135)
REAR_ARC = steps(42, 0, 166)


def fender():
    p = Part()
    # 輪拱和門前緣在 135 度相切，肩線的前端直接接到頭燈末端。
    low = [arc(FRONT, a) for a in FRONT_ARC]
    high = []
    for a, v in zip(FRONT_ARC, low):
        t = max(0, (a - 68) / 67)
        high.append(shoulder(v.x + (A_SHOULDER - low[-1].x) * t ** 1.35))
    grid = lower_grid(low, high, 8)
    for v, t in zip(grid[-1], steps(8)):
        v.x += 0.007 * t
    panel(p, grid, "Gold", gap=0.0012)
    # 從燈角至前柱，內緣貼合引擎蓋與前柱腳
    inner = [hood_surface(t, 1) for t in steps(28)]
    inner += [roof(COWL, 1).lerp(belt(A_WAIST), t) for t in steps(4)[1:]]
    grid = []
    for i, (a, b) in enumerate(zip(high, inner)):
        row = []
        for t in steps(7):
            v = a.lerp(b, t)
            v += Vector((0, 0.019, 0.024)) * (4 * t * (1 - t) * math.sin(math.pi * i / 32))
            v += (nose_lip(1 - 0.25 * t) - high[0].lerp(inner[0], t)) * (1 - i / 32) ** 6
            row.append(v)
        grid.append(row)
    grid[-1] = [high[-1].lerp(belt(A_WAIST), t) + Vector((0.007, 0.009 * 4 * t * (1 - t),
                 0.004 * 4 * t * (1 - t))) for t in steps(7)]
    panel(p, grid, "Gold", lambda v: (0, -max(0, (v.y - 0.763) * 6), -1), gap=0.0018)
    wheel_house(p, FRONT, FRONT_ARC)
    # 朝後的三角鏡頭座
    def point(f, z, d):
        return side(f, z) + Vector((0, d, 0))
    base = [(1.292, 0.774), (1.166, 0.795), (1.226, 0.727)]
    p.loft([[point(f, z, -0.004) for f, z in base],
            [point(1.273, 0.773, 0.006), point(1.186, 0.785, 0.022), point(1.228, 0.738, 0.018)]], "Gold")
    p.plate([point(1.168, 0.791, 0.005), point(1.187, 0.784, 0.023),
             point(1.228, 0.738, 0.019), point(1.225, 0.73, 0.004)], 0.004, "Graphite", axis=(1, -0.5, 0))
    a = point(1.198, 0.766, 0.011)
    p.cyl(a, a + Vector((-0.01, 0.004, 0)), 0.009, "Lens", n=16)
    return p


# --------------------------------------------------------------- 蝶翼門、門環與頂蓋
def door_grid():
    """前緣下半沿輪拱，上半接前柱。後緣從門檻斜上到 B 柱。"""
    start, end = sill(A_FOOT), shoulder(A_SHOULDER)
    front = [start] + [arc(FRONT, a) for a in steps(10, 180, 135)]
    front.extend(lower_grid(front[-1:], [end], 8)[0][1:])
    out = []
    for u in steps(28):
        a, b = sill(lerp(A_FOOT, B_FOOT, u)), shoulder(lerp(A_SHOULDER, B_SHOULDER, u))
        row = []
        for v in front:
            t = (v.z - start.z) / (end.z - start.z)
            f = lerp(v.x, lerp(B_FOOT, B_SHOULDER, t), u)
            row.append(side(f, lerp(a.z, b.z, t)))
        out.append(row)
    return out


def glass(p, start, end, upper_start, upper_end, n, mat):
    lower = [belt(f) for f in steps(n, start, end)]
    upper = [cap(f) for f in steps(n, upper_start, upper_end)]
    grid = []
    for a, b in zip(lower, upper):
        grid.append([a.lerp(b, t) + Vector((0, (b.z - a.z) * 0.16 * t * (1 - t), 0)) for t in steps(8)])
    panel(p, grid, mat, thick=0.007, gap=0.0016, inside=mat)
    # 緩衝條在 B 柱斷開，各自隨所屬外板移動
    lower[0] = lower[0].lerp(lower[1], 0.16)
    lower[-1] = lower[-1].lerp(lower[-2], 0.16)
    sweep(p, [v - Vector((0, 0.003, 0)) for v in lower], 0.006, "Gasket", 8)
    return grid


def door():
    p = Part()
    grid = door_grid()
    panel(p, grid, "Gold", thick=0.025)
    strip(p, [row[-1] for row in grid], [belt(f) for f in steps(28, A_WAIST, B_WAIST)],
          "Gold", bow=(0, 0.009, 0.004), gap=0.0014)
    win = glass(p, A_WAIST, B_WAIST, A_WAIST, B_TOP, 28, "Tint")
    strip(p, win[-2], win[-1], "Graphite", rows=1, gap=0, thick=0.004, lift=0.002)
    wheel_house_edge = [row - Vector((0, 0.012, 0)) for row in grid[0][:12]]
    sweep(p, wheel_house_edge, 0.009, "Gasket", 8)
    # 內飾板、肘靠、揚聲器與鉸鏈座都跟著整扇門移動
    liner = [[v - Vector((0, 0.021, 0)) for v in row[2:]] for row in grid[3:-2]]
    panel(p, liner, "Trim", thick=0.045, inside="Felt", rim="Trim")
    sweep(p, [row[-2] - Vector((0, 0.046, 0)) for row in liner], 0.009, "Bronze")
    p.box((0.196, 0.746, 0.658), (0.69, 0.094, 0.061), "Felt", pitch=-0.049, bevel=0.018)
    p.box((0.306, 0.714, 0.678), (0.215, 0.04, 0.018), "Graphite", pitch=-0.049, bevel=0.006)
    p.cyl((0.828, 0.788, 0.56), (0.828, 0.804, 0.56), 0.101, "Gasket", n=32)
    for z in steps(7, 0.49, 0.63):
        w = math.sqrt(0.09 ** 2 - (z - 0.56) ** 2)
        p.box((0.828, 0.786, z), (2 * w, 0.006, 0.005), "Trim", bevel=0)
    p.box((0.983, 0.805, 0.742), (0.072, 0.05, 0.119), "Cast", bevel=0.012)
    p.cyl((0.943, 0.782, 0.935), (0.957, 0.791, 0.956), 0.011, "Graphite", n=12)
    # 隨門移動的鉸鏈耳在銷軸下側，開門時沿固定軸套外緣轉動
    pin = Vector(DOOR_PIVOT) - Vector(DOOR_AXIS) * 0.043 - Vector((0, 0, 0.014))
    p.cyl((0.949, 0.785, 0.949), pin, 0.007, "Graphite", n=12)
    p.cyl(pin - Vector(DOOR_AXIS) * 0.007, pin + Vector(DOOR_AXIS) * 0.008,
          0.008, "Graphite", n=16)
    p.hinge(DOOR_PIVOT, DOOR_AXIS)
    return p


def canopy():
    p = Part()
    for f0, f1, mat in ((COWL, HEADER, "Tint"), (HEADER, HATCH, "Gold")):
        grid = [[roof(f, a) for f in steps(24, f0, f1)] for a in steps(32, -1, 1)]

        def finish(i, j):
            if mat == "Tint" and (i in (0, 31) or j in (0, 23)):
                return "Graphite"
            return mat

        panel(p, grid, finish, DOWN, thick=0.009 if mat == "Tint" else 0.019, inside="Felt" if mat == "Gold" else mat)
    for f in (HEADER - 0.05, HATCH + 0.048):
        panel(p, [[roof(q, a) - Vector((0, 0, 0.017)) for q in steps(3, f + 0.042, f - 0.042)]
                  for a in steps(20, -1, 1)], "Cast", DOWN, thick=0.023, inside="Felt")
    # 尾門前緣的遮縫膠條
    sweep(p, [roof(HATCH, a) + Vector((0.003, 0, -0.003)) for a in steps(26, -0.95, 0.95)],
          0.005, "Gasket", 8)
    for m in (-1, 1):
        p.cyl((-0.873, m * 0.385, 1.267), (-0.873, m * 0.455, 1.267), 0.014, "DarkMetal", n=16)
    return p


def side_frame():
    p = Part()
    # 門檻、向內折的踏板和電池側梁
    fs = steps(36, A_FOOT, REAR[0] + REAR[4])
    grid = lower_grid([side(f, SILL) for f in fs], [sill(f) for f in fs], 4)
    panel(p, grid, lambda i, j: "Trim" if j else "Graphite", thick=0.037)
    strip(p, [row[-1] - Vector((0, 0.009, 0.005)) for row in grid],
          [Vector((f, 0.678, FLOOR)) for f in fs], "Trim", inward=DOWN, thick=0.037)
    p.box((0.095, 0.722, 0.239), (1.985, 0.088, 0.11), "Cast", bevel=0.014)
    p.box((0.299, 0.729, 0.336), (0.897, 0.071, 0.015), "DarkMetal", bevel=0.004)
    # A 柱下端與 B 柱內骨架，朝門洞的一圈有連續膠條
    for path, span in (([(1.045, 0.75, 0.304), (1.06, 0.76, 0.53), (1.05, 0.753, 0.707),
                         (0.986, 0.733, 0.903), (0.943, 0.723, 0.97)], 0.098),
                       ([(-0.30, 0.727, 0.314), (-0.383, 0.738, 0.6), (-0.505, 0.717, 0.941),
                         (-0.554, 0.649, 1.058), (-0.646, 0.574, 1.305)], -0.112)):
        rings = []
        for f, s, z in path:
            rings.append([(f + span * a, s + b, z) for a, b in
                          ((0, -0.022), (0.19, -0.046), (0.90, -0.046), (1, -0.025),
                           (1, 0.019), (0.86, 0.031), (0.11, 0.031), (0, 0.023))])
        p.loft(rings, "Trim")
        sweep(p, [(f, s + 0.02, z) for f, s, z in path], 0.012, "Gasket")
    # 車頂兩側的金色外緣，玻璃前緣的後掠量逐漸歸零
    top = [roof(f, 1) for f in steps(24, COWL, HEADER)[:-1] + steps(24, HEADER, HATCH)]
    bottom = [cap(f) for f in steps(24, A_WAIST, 0.28)[:-1] + steps(24, 0.28, HATCH)]
    strip(p, bottom, top, "Gold", bow=(0, 0.008, 0.006), inward=SIDE, turn=DOWN, thick=0.019, gap=0.0015)
    sweep(p, [v - Vector((0, 0.020, 0.005)) for v in bottom], 0.011, "Gasket")
    # 靜態支桿固定在前門柱內，外側的鉸鏈耳隨門移動
    a, b = Vector((1.065, 0.794, 0.38)), Vector((1.036, 0.794, 0.741))
    p.cyl(a, a.lerp(b, 0.62), 0.022, "DarkMetal", n=16)
    p.cyl(a.lerp(b, 0.61), b, 0.011, "Steel", n=12)
    for v in (a, b):
        p.ball(v, 0.024, "Cast", n=12, m=6)
    p.cyl((0.964, 0.753, 0.941), (0.965, 0.792, 0.953), 0.012, "DarkMetal", n=12)
    pin = Vector(DOOR_PIVOT) - Vector(DOOR_AXIS) * 0.027
    p.cyl((0.963, 0.777, 0.952), pin, 0.010, "Graphite", n=12)
    p.cyl(pin, pin - Vector(DOOR_AXIS) * 0.020, 0.006, "Steel", n=12)
    wheel_house(p, FRONT, steps(10, 135, 180))
    return p


# --------------------------------------------------------------- 尾門、後側板與後保桿
DECK = -2.178
ARCH_END = arc(REAR, REAR_ARC[-1])
CORNER = Vector((REAR_CORNER, 0.696, 0.539))


def rear_edge(a):
    """尾門下緣至輪拱交界。a 的絕對值 0.8 是行李廂開口邊。"""
    u = abs(a)
    if u <= 0.8:
        q = u / 0.8
        v = Vector((-2.168 + 0.073 * q ** 2 + 0.030 * q ** 6, CORNER.y * q, 0.508 + 0.031 * q ** 2))
    else:
        q = (u - 0.8) * 5
        v = CORNER.lerp(ARCH_END, q)
        v.y += 0.015 * math.sin(math.pi * q)
    v.y = math.copysign(v.y, a)
    return v


def rear_quarter():
    p = Part()
    # 門後切線、後輪拱、尾燈下方反射片上緣
    low = [sill(f) for f in steps(14, B_FOOT, REAR[0] + REAR[4])]
    low += [arc(REAR, a) for a in REAR_ARC] + [rear_edge(a) for a in steps(8, 1, 0.8)[1:]]
    high = [shoulder(f) for f in steps(14, B_SHOULDER, low[15].x + 0.019)]
    high.extend(shoulder(v.x) for v in low[15:])
    grid = lower_grid(low, high)
    for row, a in zip(grid[-9:], low[-9:]):
        for v, t in zip(row, steps(12)):
            v.y += (a.y - side(a.x, a.z).y) * (1 - t)
    panel(p, grid, "Gold", lambda v: (max(0, (-v.x - 1.94) * 7), -1, 0), gap=0.0014)
    wheel_house(p, REAR, REAR_ARC)
    # 三角區為不透明飾板，末端收進金色後翼
    glass(p, B_WAIST, TIP, B_TOP, TIP, 16, "Graphite")
    tip_f = -1.193
    h0 = [shoulder(f) for f in steps(16, B_SHOULDER, TIP)]
    strip(p, h0, [belt(f) for f in steps(16, B_WAIST, TIP)], "Gold", rows=7, bow=(0, 0.009, 0.004), gap=0.0012)
    strip(p, [cap(f) for f in steps(9, HATCH, TIP)],
          [roof(f, 1) for f in steps(9, HATCH, tip_f)], "Gold", bow=(0, 0.006, 0.004),
          inward=SIDE, turn=DOWN, gap=0.0014)
    # 包覆到尾門兩側，與前段黑色飾板共用末端截面
    grid = []
    for t in steps(24):
        a, b = shoulder(lerp(TIP, REAR_CORNER, t)), roof(lerp(tip_f, DECK, t), 1)
        mid = a.lerp(b, 0.84) + (belt(TIP) - h0[-1].lerp(roof(tip_f, 1), 0.84)) * (1 - t) ** 3
        row = [a.lerp(mid, h) + Vector((0, 0.009, 0.004)) * (4 * h * (1 - h) * (1 - t)) for h in steps(7)]
        grid.append(row + [mid.lerp(b, 0.5), b])
    panel(p, grid, "Gold", lambda v: (max(0, (-v.x - 1.94) * 7), -1, 0),
          gap=0.0014, turn=(0, -0.12, -1))
    # B 柱開門按鈕與鏡頭
    def trim(f, h):
        a, b = belt(f), cap(f)
        return a.lerp(b, h) + Vector((0, 0.006 + (b.z - a.z) * 0.16 * h * (1 - h), 0))
    strip(p, [trim(f, 0.27) for f in (-0.626, -0.723)], [trim(f, 0.39) for f in (-0.626, -0.723)],
          "Trim", rows=1, thick=0.012, gap=0)
    sweep(p, [trim(f, 0.33) + Vector((0, 0.002, 0)) for f in (-0.655, -0.694)], 0.003, "Alu", 8)
    v = trim(-0.772, 0.74)
    p.cyl(v - Vector((0, 0.012, 0)), v, 0.017, "Gasket", n=20)
    p.cyl(v, v + Vector((0, 0.003, 0.001)), 0.011, "Lens", n=16)
    return p


def lid_back(a, v):
    u = abs(a)
    b = rear_edge(0.8 * a).lerp(roof(DECK, a), v)
    b.x += (1 - u ** 4) * curve_back(v)
    return b


curve_back = curve((0, 0), (0.075, -0.004), (0.70, 0.027), (0.769, 0.032), (0.84, 0),
                   (0.954, -0.005), (1, 0))


def trunk_lid():
    p = Part()
    aa = steps(32, -1, 1)
    panel(p, [[roof(f, a) for f in steps(9, HATCH, -1.193)[:-1] + steps(24, -1.193, DECK)] for a in aa],
          "Gold", lambda v: (0, -0.34 * v.y, -1), thick=0.018, inside="Felt")
    # 與頂蓋同色的天線蓋，四角略向內收
    panel(p, [[roof(lerp(-1.441, -1.707, t), a * (1 - 0.035 * (2 * t - 1) ** 4))
               for t in steps(8)] for a in steps(8, -0.264, 0.264)], "Gold", DOWN, lift=0.005, thick=0.006)
    rows = [0, 0.075, 0.34, 0.56, 0.70, 0.769, 0.81, 0.84, 0.897, 0.922, 0.954, 0.98, 1]

    def finish(i, j):
        if j == 8:
            return "Smoked"
        return "Graphite" if 6 <= j <= 10 else "Gold"

    panel(p, [[lid_back(a, v) for v in rows] for a in aa], finish, lambda v: (1, -1.5 * v.y, 0), thick=0.016)
    strip(p, [lid_back(a, 0.902) for a in aa], [lid_back(a, 0.92) for a in aa], "LED",
          inward=(1, 0, 0), lift=0.002, thick=0.004, gap=0, rows=1)
    p.cyl((-2.176, 0, 0.88), (-2.19, 0, 0.88), 0.015, "Lens", n=16)
    p.box((-2.117, 0, 0.549), (0.081, 0.125, 0.051), "DarkMetal")
    for m in (-1, 1):
        sweep(p, [roof(f, 0.91 * m) - Vector((0, 0, 0.019)) for f in steps(22, HATCH - 0.024, DECK + 0.018)],
              0.012, "Gasket")
        p.box((-0.939, 0.42 * m, 1.244), (0.096, 0.055, 0.042), "Cast", pitch=0.205)
        p.cyl((-0.937, m * 0.42, 1.238), (-0.891, m * 0.42, 1.251), 0.014, "Cast", n=12)
    p.hinge((HATCH, 0, ridge(HATCH) + 0.001), AXIS)
    return p


bumper = curve((0, 0.102), (0.10, 0.041), (0.29, 0.009), (0.67, -0.008),
               (0.79, TAIL + 2.168 + 0.047 * math.sin(math.pi * 0.79)), (0.86, -0.037), (0.91, -0.002), (1, 0))


def tail(a, v):
    b = rear_edge(a)
    u = abs(a)
    z = lerp(0.258 - 0.063 * u ** 3, b.z, v)
    b.x += bumper(v) * (1 - u ** 6) - 0.047 * math.sin(math.pi * v) * (1 - u ** 3)
    b.y += math.copysign(1, a) * u * (0.025 * math.sin(v * math.pi) - 0.032 * (1 - v))
    if u > 0.8:
        arc_f = REAR[0] - math.sqrt(REAR[4] ** 2 - max(0, z - REAR[1]) ** 2)
        b.x += (arc_f - ARCH_END.x) * ((u - 0.8) * 5) ** 2
    b.z = z
    return b


def rear_fascia():
    p = Part()
    rows = [0, 0.052, 0.10, 0.15, 0.29, 0.47, 0.67, 0.735, 0.79, 0.86, 0.91, 0.983, 1]
    panel(p, [[tail(a, v) for v in rows] for a in steps(80, -1, 1)],
          lambda i, j: "Graphite" if j in (0, 1, 7, 10) else "Trim",
          lambda pt: (1 - (pt.y / 0.85) ** 4, -(pt.y / 0.85) ** 5, 0), thick=0.016)
    # 行李廂開口下緣折入至後車體門檻
    rim = [tail(a, 0.985) for a in steps(40, -0.791, 0.791)]
    strip(p, rim, [(-2.05, v.y * 0.82, 0.514) for v in rim], "Trim", inward=DOWN, gap=0, rows=3)
    for m in (-1, 1):
        for start, end, mat in ((0.332, 0.674, "Steel"), (0.679, 0.943, "Smoked")):
            aa = steps(16, m * start, m * end)
            strip(p, [tail(a, 0.917) for a in aa], [tail(a, 0.987) for a in aa], mat,
                  inward=(1, -0.5 * m, 0), lift=0.003, rows=1)
        strip(p, [tail(m, v) for v in rows], [(tail(m, v).x, 0.635 * m, tail(m, v).z) for v in rows],
              "Gasket", rows=2, inward=(-1, 0, 0), gap=0)
    # 左側充電口的外蓋縫
    panel(p, [[tail(a, v) for v in steps(5, 0.25, 0.708)] for a in steps(6, 0.481, 0.682)],
          "Graphite", (1, 0, 0), gap=0, lift=0.004)
    return p


# --------------------------------------------------------------- 車輪與懸吊
def wheel(axle):
    p = Part()
    f, r, w, rim, _ = axle
    s, h = OUT - w / 2, w / 2
    p.hinge((f, s, r), AXIS)
    # 胎肩、胎壁、周向溝槽與內側輪唇。截面首尾相接，中心留給輪轂和煞車。
    profile = [(-h + 0.014, rim), (-h, rim + 0.038), (-h + 0.002, r - 0.049),
               (-h + 0.009, r - 0.021), (-h + 0.025, r - 0.005), (-h + 0.043, r - 0.001)]
    for d in (-0.046, 0, 0.046):
        profile.extend([(d - 0.005, r), (d, r - 0.007), (d + 0.005, r)])
    profile += [(h - 0.043, r - 0.001), (h - 0.025, r - 0.005), (h - 0.009, r - 0.021),
                (h - 0.002, r - 0.049), (h, rim + 0.038), (h - 0.014, rim),
                (h - 0.015, rim - 0.015), (-h + 0.014, rim - 0.015)]
    n = 56
    rings = [circle((f, s + d, r), AXIS, size, n) for d, size in profile]
    faces, colors = [], []
    for i in range(len(rings)):
        a, b = i * n, (i + 1) % len(rings) * n
        for j in range(n):
            k = (j + 1) % n
            faces.append([a + j, a + k, b + k, b + j])
            colors.append("Cast" if i >= 20 else "Gasket" if 6 <= i < 14 and i % 3 != 2 else "Rubber")
    p.solid([v for row in rings for v in row], faces, colors)
    # 大面積金色圓盤，外圈折面與淺凹中央形成兩層反光
    disc = r * 0.834
    p.revolve((f, OUT, r), AXIS, [(-0.034, rim - 0.008), (-0.017, rim + 0.004),
              (-0.006, disc - 0.003), (0, disc), (0.005, disc - 0.005),
              (0.011, disc * 0.807), (0.008, disc * 0.78), (-0.007, 0.036),
              (-0.010, 0.021)], "Champagne", n=64)
    p.revolve((f, OUT, r), AXIS, [(-0.012, 0.024), (-0.004, 0.022), (0.002, 0.013),
              (0.004, 0.006)], "Gold", n=24)
    p.revolve((f, s, r), AXIS, [(0.006, 0.064), (0.029, 0.077), (0.061, 0.104),
              (h - 0.033, rim - 0.009)], "DarkMetal", n=28)
    return p


def spring(p, a, b):
    a, b = Vector(a), Vector(b)
    d = (b - a).normalized()
    u = Vector((1, 0, 0))
    w = d.cross(u)
    path = []
    for t in steps(72):
        angle = math.tau * 5.5 * t
        path.append(a.lerp(b, t) + (u * math.cos(angle) + w * math.sin(angle)) * 0.051)
    sweep(p, path, 0.0076, "DarkMetal", 7)
    for v in (a, b):
        p.cyl(v - d * 0.008, v + d * 0.008, 0.064, "Cast", n=16)


def suspension(axle):
    p = Part()
    front = axle == FRONT
    f, r, w, rim, _ = axle
    ztop = 0.779 if front else 0.831
    h = OUT - w / 2
    cross = (1.109, 1.788) if front else (-1.07, -1.698)
    # 前副車架避開馬達下方，後橫梁上抬，讓充電線從下方通過
    z = 0.219 if front else 0.335
    for x in cross:
        p.box((x, 0, z), (0.046 if front else 0.068, 0.836, 0.061), "Cast", bevel=0.010)
    if front:
        p.cyl((1.112, -0.42, 0.376), (1.112, 0.42, 0.376), 0.021, "Alu", n=16)
        p.cyl((1.112, -0.174, 0.376), (1.112, 0.13, 0.376), 0.031, "DarkMetal", n=20)
        p.box((1.116, -0.264, 0.382), (0.062, 0.126, 0.069), "Cast")
    for m in (-1, 1):
        def at(x, y, z):
            return Vector((x, y * m, z))
        p.box(at(sum(cross) / 2, 0.394, z), (abs(cross[0] - cross[1]), 0.058, 0.065), "Cast")
        for x in cross:
            p.cyl(at(x, 0.394, z), at(x, 0.394, 0.458), 0.024, "DarkMetal", n=12)
        # 轉向節、煞車盤與卡鉗固定在懸吊，輪子繞輪轂旋轉
        hub = at(f, 0.608, r)
        p.cyl(at(f, 0.593, r), at(f, h + 0.009, r), 0.061, "DarkMetal", n=24)
        p.tube(at(f, h - 0.062, r), at(f, h - 0.036, r), rim * 0.708, rim * 0.708 - 0.06, "Steel", n=36)
        sign = -1 if front else 1
        p.box(at(f + sign * 0.65 * rim, h - 0.052, r), (0.076, 0.077, 0.137), "Cast", bevel=0.014)
        joint = at(f, 0.605, 0.232 if front else 0.277)
        p.cyl(joint, at(f, 0.602, r + 0.089), 0.033, "Alu", r1=0.024, n=12)
        for off in (-0.21, 0.195):
            p.cyl(at(f + off, 0.394, z), joint, 0.024, "Alu", r1=0.017, n=12)
        if front:
            # 等速萬向接頭、半軸及電動轉向拉桿
            p.cyl(at(1.488, 0.212, 0.34), hub, 0.017, "Steel", n=12)
            for offset in (0.225, 0.523):
                p.revolve(at(1.491 if offset < 0.3 else f, offset, 0.35), (0, m, 0),
                          [(0, 0.032), (0.018, 0.039), (0.025, 0.031), (0.035, 0.037),
                           (0.044, 0.028), (0.057, 0.029)], "Gasket", n=12)
            p.cyl(at(1.112, 0.41, 0.376), at(f - 0.107, 0.604, 0.338), 0.012, "Steel", n=12)
            p.cyl(at(f - 0.107, 0.604, 0.338), hub, 0.019, "Alu", n=12)
        else:
            for off in (-0.158, 0.158):
                p.cyl(at(f + off, 0.427, 0.456), at(f, 0.60, r + 0.064), 0.016, "Alu", n=12)
        # 支柱上端坐進避震塔的環座
        top = at(f, 0.54, ztop)
        root = at(f, 0.595, r + 0.046)
        p.cyl(root, root.lerp(top, 0.56), 0.028, "DarkMetal", n=16)
        p.cyl(root.lerp(top, 0.55), top, 0.014, "Steel", n=12)
        spring(p, root.lerp(top, 0.32), root.lerp(top, 0.91))
        p.cyl(root.lerp(top, 0.92), top, 0.065, "Rubber", n=20)
    return p


# --------------------------------------------------------------- 車架與行李廂
def structure(axle):
    p = Part()
    front = axle == FRONT
    f = axle[0]
    ztop = 0.779 if front else 0.831
    ends = (1.054, 2.083) if front else (-0.908, -2.048)
    # 成對縱梁接橫向防撞梁，輪側留出支柱位置
    for m in (-1, 1):
        p.box((sum(ends) / 2, m * 0.394, 0.492), (abs(ends[1] - ends[0]), 0.09, 0.092), "Alu")
        p.box((sum(ends) / 2, m * 0.394, 0.534), (abs(ends[1] - ends[0]), 0.100, 0.016), "Cast")
        mount = ends[1] if front or m < 0 else -1.855  # 左後座前移讓開充電口
        p.box((mount, m * 0.381, 0.443), (0.061, 0.094, 0.159), "Cast", bevel=0.012)
        # 拱橋式塔座，中央孔露出支柱頂端
        for d in (-1, 1):
            a, b = (f + d * 0.218, m * 0.398, 0.522), (f + d * 0.073, m * 0.482, ztop + 0.01)
            p.cyl(a, b, 0.042, "Cast", r1=0.021, n=12)
            p.cyl((a[0], m * 0.435, 0.519), b, 0.013, "Alu", n=10)
        p.tube((f, 0.54 * m, ztop - 0.003), (f, 0.54 * m, ztop + 0.029), 0.094, 0.057, "Alu", n=28)
        for a in steps(3, 0, math.tau)[:-1]:
            x, y = f + 0.068 * math.cos(a), m * (0.54 + 0.068 * math.sin(a))
            p.cyl((x, y, ztop + 0.028), (x, y, ztop + 0.039), 0.009, "Steel", n=6)
        # 輪室內側擋泥板，中央讓開半軸和減震筒
        for d in (-1, 1):
            points = [(f + d * u, 0.622 * m, z) for u, z in
                      ((0.109, 0.464), (0.291, 0.463), (0.237, ztop - 0.126), (0.1, ztop - 0.055))]
            p.plate(points, 0.013, "Trim")
            p.cyl((f + d * 0.194, m * 0.436, 0.498), (f + d * 0.194, m * 0.619, 0.498),
                  0.022, "Cast", n=10)
        # 深色輪室背板，輪轂、半軸及下控制臂從中間的開口穿過
        y = OUT - axle[2] - 0.006
        r = axle[1]
        rings = []
        for a in steps(36, 0, math.pi):
            rings.append([(f + rad * math.cos(a), m * (y - dy), r + rad * math.sin(a))
                          for rad, dy in ((r - 0.068, 0), (axle[4], 0), (axle[4], 0.006), (r - 0.068, 0.006))])
        p.loft(rings, "Gasket")
        for d in (-1, 1):
            p.plate([(f + d * dist, m * (y - 0.003), z) for dist, z in
                     ((r - 0.075, r), (axle[4], r), (axle[4], 0.20), (r - 0.118, 0.20))],
                    0.006, "Gasket")
    # 防撞梁兩端向輪室回彎
    rings = []
    for u in steps(14, -1, 1):
        x = ends[1] + (0.01 - 0.121 * u ** 4 if front else 0.112 * u ** 4)
        if not front and u > 0.3:
            x += min(1, (u - 0.3) * 3.4) * 0.185
        zc = 0.43 if front else 0.358
        rings.append([(x + dx, (0.59 if front else 0.62) * u, zc + dz) for dx, dz in
                      ((-0.04, -0.046), (0.034, -0.046), (0.034, 0.046), (-0.04, 0.046))])
    p.loft(rings, "Alu")
    if front:
        # 防火牆、雨槽、低壓電池托架、前端散熱片
        p.box((1.041, 0, 0.594), (0.04, 1.365, 0.53), "Cast", bevel=0.012)
        p.box((1.057, 0, 0.868), (0.094, 1.384, 0.041), "Trim")
        p.box((1.257, 0.068, 0.631), (0.403, 0.34, 0.023), "DarkMetal", bevel=0.006)
        for m in (-1, 1):
            p.cyl((1.078, m * 0.678, 0.85), (1.133, m * 0.745, 0.899), 0.012, "Cast", n=12)
            p.cyl((1.133, m * 0.745, 0.896), (1.123, m * 0.757, 0.923), 0.010, "Graphite", n=12)
            mount_s = 0.172 if m == 1 else 0.192
            p.box((1.31, m * (mount_s + 0.40) / 2, 0.50), (0.101, 0.40 - mount_s, 0.058), "Cast")
            p.box((1.083, m * 0.587, 0.738), (0.054, 0.233, 0.232), "Trim")
            p.box((1.187, m * 0.444, 0.815), (0.25, 0.045, 0.036), "Cast", pitch=-0.17)
        # 壓縮機支座與前橫梁
        p.box((1.735, 0.334, 0.53), (0.105, 0.146, 0.064), "Cast")
        p.box((1.749, 0.263, 0.553), (0.097, 0.035, 0.082), "Rubber")
        # 進氣導罩和雨槽兩側的覆板，中央維修開口露出低壓電池與集成塊
        p.box((1.238, -0.322, 0.711), (0.341, 0.303, 0.061), "Trim", bevel=0.022)
        p.box((1.246, -0.332, 0.745), (0.254, 0.184, 0.023), "Graphite", bevel=0.009)
        for i in range(8):
            p.box((1.161 + i * 0.024, -0.332, 0.758), (0.012, 0.159, 0.007), "Gasket", bevel=0)
        for m in (-1, 1):
            p.box((1.803, m * 0.441, 0.623), (0.38, 0.243, 0.034), "Trim", pitch=-0.322)
            p.box((1.26, m * 0.534, 0.744), (0.344, 0.203, 0.035), "Trim", pitch=0.06)
            p.cyl((1.284, m * 0.531, 0.75), (1.36, m * 0.466, 0.53), 0.02, "Cast", n=10)
        p.box((1.971, 0, 0.449), (0.042, 0.705, 0.324), "DarkMetal")
        for z in steps(13, 0.31, 0.589):
            p.box((1.946, 0, z), (0.013, 0.67, 0.007), "Cast", bevel=0)
        for s in (-0.345, 0.345):
            p.box((1.97, s, 0.45), (0.061, 0.04, 0.329), "Trim")
    else:
        # 後段電池上方的隔板與有肋紋的行李廂，避開避震塔和充電座
        p.box((-0.928, 0, 0.445), (0.063, 1.236, 0.338), "Cast", bevel=0.015)
        p.box((-1.468, 0, 0.561), (1.156, 0.891, 0.041), "Trim")
        p.box((-1.47, 0, 0.588), (1.143, 0.898, 0.021), "Felt")
        for s in steps(10, -0.394, 0.394):
            p.box((-1.47, s, 0.599), (1.036, 0.023, 0.009), "Trim", bevel=0.003)
        for m in (-1, 1):
            fs = [-0.932, -1.128, -1.28, -1.45, -1.59, -1.838, -2.057]
            high = [1.113, 1.036, 0.989, 0.957, 0.897, 0.771, 0.644]
            wall = [0.437, 0.392, 0.385, 0.385, 0.392, 0.435, 0.437]
            strip(p, [(q, m * y, 0.571) for q, y in zip(fs, wall)],
                  [(q, m * 0.448, z) for q, z in zip(fs, high)], "Felt",
                  inward=(0, -m, 0), thick=0.019, inside="Felt", gap=0)
            sweep(p, [(q, m * 0.45, z) for q, z in zip(fs, high)],
                  0.014, "Gasket")
            # 內襯從側壁折上開口邊，封住避震塔
            lip = []
            for q in fs:
                # 由行李廂側壁的實際位置反求掠角曲線參數
                station = q
                for _ in range(8):
                    station = q + skew(station)
                v = roof(station, m) - Vector((0, m * 0.026, 0.048))
                v.x = max(-2.035, v.x)
                lip.append(v)
            strip(p, [(q, m * 0.442, h - 0.01) for q, h in zip(fs, high)], lip,
                  "Felt", inward=(0, m, -0.25), thick=0.012, gap=0, inside="Trim")
            sweep(p, lip, 0.012, "Gasket")
            strip(p, [lip[-1], Vector((-2.046, m * 0.45, 0.64)),
                      Vector((-2.045, m * 0.438, 0.578))],
                  [(-2.032, m * 0.681, z) for z in (0.885, 0.679, 0.54)], "Trim",
                  inward=(1, 0, 0), gap=0)
        p.box((-0.898, 0, 0.876), (0.05, 1.072, 0.721), "Felt", bevel=0.021)
        for s in steps(13, -0.39, 0.39):
            p.box((-0.924, s, 0.87), (0.017, 0.024, 0.462), "Trim", bevel=0.006)
        p.box((-2.029, 0, 0.532), (0.099, 1.12, 0.093), "Trim", bevel=0.016)
        p.box((-2.044, 0, 0.581), (0.045, 0.201, 0.018), "Cast")
    return p


# --------------------------------------------------------------- 電池與配線
def battery():
    p = Part()
    mid, length = (PACK_F + PACK_A) / 2, PACK_F - PACK_A
    p.box((mid, 0, 0.268), (length, 2 * PACK_W, 0.098), "Pack", bevel=0.016)
    p.box((mid, 0, 0.32), (length - 0.006, 1.354, 0.020), "Felt", bevel=0.006)
    # 下護板分片讓出前端與左側的凹槽，最低面同為 BASE
    for a, b, u, v in ((PACK_A, 0.983, -0.665, 0.379), (-0.526, 0.983, 0.379, 0.559),
                       (0.984, PACK_F, -0.66, -0.355), (PACK_A, PACK_F, 0.639, 0.674),
                       (PACK_A, -0.641, 0.462, 0.64)):
        p.box(((a + b) / 2, (u + v) / 2, (BASE + 0.223) / 2),
              (b - a, v - u, 0.223 - BASE), "Pack", bevel=0.008)
    for s in (-0.604, -0.26, 0.079, 0.357, 0.544):
        a = -0.501 if s > 0.4 else -0.842
        p.box(((a + 0.961) / 2, s, BASE + 0.002), (0.961 - a, 0.018, 0.004), "Burnt", bevel=0)
    for m in (-1, 1):
        p.box((mid, 0.668 * m, 0.249), (length - 0.041, 0.024, 0.079), "Cast")
        for x in steps(9, -0.84, 1.021):
            p.cyl((x, m * 0.658, 0.175), (x, m * 0.658, 0.216), 0.009, "Steel", n=8)
    # 後方抬高的接線盒
    p.prism((-0.88, -0.45, 0.327, 0.59, 0.575), (-0.864, -0.49, STEP - 0.009, 0.55, 0.53),
            "Pack", bevel=0.013)
    p.box((-0.677, 0, STEP - 0.007), (0.363, 1.047, 0.014), "DarkMetal", bevel=0.005)
    return p


def hv_cable():
    p = Part()
    z = 0.197
    cable(p, [(*HV_FRONT, z), (-0.52, 0.60, z), (1.02, 0.60, z), (1.02, -0.32, z),
              (1.078, -0.32, 0.278), (1.67, -0.32, 0.282), (1.67, -0.02, 0.282), (1.67, -0.02, 0.456)])
    cable(p, [(1.02, 0.017, z), (1.081, 0.017, 0.278), (MOTOR_A, 0.017, 0.278)])
    p.box((*HV_FRONT, 0.236), (0.118, 0.118, 0.128), "HV", bevel=0.008)  # 電池端接頭，平面大小依官方俯視圖，高度為示意
    for x in (-0.389, 0.208, 0.812):
        p.box((x, 0.60, 0.19), (0.034, 0.079, 0.03), "Cast", bevel=0.005)
    p.box((1.67, -0.016, 0.442), (0.059, 0.055, 0.04), "HV")
    return p


def charge_port():
    p = Part()
    f, s, z = PORT
    p.box((f + 0.029, s, z), (0.172, 0.13, 0.18), "DarkMetal", bevel=0.014)
    p.box((f - 0.057, s, z), (0.024, 0.124, 0.174), "Trim")
    p.cyl((f - 0.068, s, z), (f - 0.114, s, z), 0.055, "Graphite", n=28)
    p.tube((f - 0.112, s, z), (f - 0.115, s, z), 0.053, 0.005, "Steel", n=28)
    for ds, dz, r in ((0.019, 0.014, 0.016), (-0.019, 0.014, 0.016),
                      (0.021, -0.018, 0.006), (-0.021, -0.018, 0.006), (0, -0.022, 0.009)):
        p.cyl((-2.115, s + ds, z + dz), (-2.12, s + ds, z + dz), r, "Gasket", n=12)
        p.cyl((-2.119, s + ds, z + dz), (-2.12, s + ds, z + dz), r * 0.52, "Copper", n=10)
    p.box((-1.914, 0.50, 0.334), (0.049, 0.08, 0.079), "HV")
    cable(p, [(-1.91, 0.50, 0.308), (-1.747, 0.378, 0.25), (-1.51, 0.20, 0.25), (-1.51, 0.08, 0.25),
              (-0.98, 0.08, 0.25), (-0.98, 0.417, 0.25), (-0.896, 0.417, 0.197), (*HV_REAR, 0.197)])
    p.box((*HV_REAR, 0.236), (0.118, 0.118, 0.128), "HV", bevel=0.008)
    return p


# --------------------------------------------------------------- 前驅動、熱管理與低壓系統
def drive_unit():
    p = Part()
    # 橫置馬達，右側端蓋，左側偏心減速箱
    f, z = 1.311, 0.325
    p.revolve((f, 0, z), AXIS, [(-0.23, 0.093), (-0.216, 0.134), (-0.185, 0.148),
              (0.081, 0.148), (0.104, 0.137)], "Alu", n=32)
    for s in steps(5, -0.165, 0.062):
        p.tube((f, s, z), (f, s + 0.012, z), 0.155, 0.011, "Cast", n=28)
    for q in steps(8, 0, math.tau)[:-1]:
        x, h = f + 0.116 * math.cos(q), z + 0.116 * math.sin(q)
        p.cyl((x, -0.216, h), (x, -0.229, h), 0.01, "Steel", n=6)
    p.revolve((1.435, 0, 0.325), AXIS, [(0.06, 0.116), (0.115, 0.125),
              (0.196, 0.125), (0.222, 0.093)], "Cast", n=28)
    p.cyl((1.476, -0.23, 0.345), (1.476, 0.23, 0.345), 0.064, "Alu", n=24)
    for m in (-1, 1):
        p.cyl((1.48, m * 0.208, 0.345), (1.48, m * 0.23, 0.345), 0.048, "DarkMetal", n=18)
    # 逆變器機殼與散熱筋
    p.box((1.312, -0.01, 0.517), (0.282, 0.367, 0.139), "Cast", bevel=0.024)
    p.box((1.312, -0.01, 0.59), (0.269, 0.368, 0.022), "Alu", bevel=0.007)
    for s in steps(9, -0.16, 0.14):
        p.box((1.312, s, 0.603), (0.205, 0.009, 0.014), "DarkMetal", bevel=0)
    p.box((MOTOR_A + 0.026, 0.017, 0.284), (0.052, 0.079, 0.086), "HV")
    return p


def thermal():
    p = Part()
    # 驅動單元前上方。壓縮機圓筒與集成塊分占前後兩半。
    p.revolve((1.702, 0, 0.563), AXIS, [(-0.020, 0.076), (0.001, 0.098), (0.037, 0.104),
              (0.176, 0.104), (0.214, 0.097), (0.246, 0.069)], "Alu", n=28)
    for s in (0.039, 0.162):
        p.tube((1.702, s, 0.563), (1.702, s + 0.012, 0.563), 0.108, 0.009, "Cast", n=28)
    p.box((1.543, 0.13, 0.565), (0.156, 0.24, 0.149), "Alu", bevel=0.017)
    p.box((1.55, 0.13, 0.641), (0.164, 0.236, 0.018), "DarkMetal", bevel=0.006)
    for s in (0.047, 0.13, 0.212):
        p.cyl((1.536, s, 0.646), (1.536, s, 0.665), 0.031, "Cast", n=16)
        p.cyl((1.536, s, 0.664), (1.536, s, 0.675), 0.019, "Coolant", n=14)
    sweep(p, [(1.611, 0.195, 0.616), (1.646, 0.222, 0.634), (1.704, 0.228, 0.618)], 0.012, "Steel")
    p.box((1.672, 0.019, 0.492), (0.071, 0.073, 0.069), "HV")
    return p


def low_voltage():
    p = Part()
    p.box((1.323, 0.066, 0.713), (0.182, 0.274, 0.143), "Trim", bevel=0.012)
    p.box((1.323, 0.066, 0.783), (0.191, 0.281, 0.023), "DarkMetal", bevel=0.006)
    p.box((1.335, 0.066, 0.795), (0.139, 0.189, 0.013), "Graphite", bevel=0.005)
    for s, mat in ((-0.039, "Red"), (0.171, "Coolant")):
        p.cyl((1.278, s, 0.79), (1.278, s, 0.817), 0.016, "Steel", n=16)
        p.box((1.249, s, 0.811), (0.064, 0.038, 0.024), mat, bevel=0.006)
        sweep(p, [(1.249, s, 0.811), (1.205, s, 0.811), (1.167, s, 0.754),
                  (1.157, s, 0.667), (1.163, s, 0.645)], 0.009, "Rubber")
    return p


def computer():
    """示意位置在儀表板右下方。"""
    p = Part()
    p.box((0.904, -0.336, 0.588), (0.237, 0.289, 0.071), "Alu", bevel=0.011)
    for k in range(12):
        p.box((0.904, -0.456 + k * 0.022, 0.548), (0.196, 0.01, 0.015), "Cast", bevel=0)
    for s in (-0.436, -0.363, -0.29, -0.217):
        p.box((0.781, s, 0.59), (0.033, 0.048, 0.044), "Trim")
        p.box((0.763, s, 0.59), (0.008, 0.036, 0.027), "Lens", bevel=0)
    return p


# --------------------------------------------------------------- 雙座座艙
def dashboard():
    p = Part()
    rings, accent = [], []
    for a in steps(22, -1, 1):
        s, q = 0.68 * a, a * a
        x = 0.665 - 0.065 * q
        rings.append([(f, s, z) for f, z in
                      ((1.026, 0.713), (1.026, 0.853), (0.951, 0.89), (x + 0.097, 0.913 - q * 0.016),
                       (x, 0.888 - q * 0.016), (x + 0.006, 0.822), (x + 0.046, 0.776),
                       (x + 0.11, 0.699), (0.964, 0.669))])
        accent.append((x + 0.002, s, 0.849 - q * 0.007))
    p.loft(rings, "Felt")
    sweep(p, accent, 0.008, "Champagne", 8)
    p.cyl((0.866, -0.711, 0.735), (0.866, 0.711, 0.735), 0.03, "Cast")
    for m in (-1, 1):
        p.box((0.864, m * 0.689, 0.771), (0.205, 0.05, 0.142), "Trim", bevel=0.016)
    p.box((0.598, 0, 0.836), (0.157, 0.154, 0.068), "DarkMetal")
    # 面向乘客的橫向大螢幕，熄屏狀態
    p.box((0.521, 0, 0.859), (0.029, 0.492, 0.286), "Graphite", pitch=-0.142, bevel=0.011)
    p.box((0.505, 0, 0.861), (0.005, 0.469, 0.263), "Screen", pitch=-0.142, bevel=0.002)
    return p


def pillow(p, center, size, pitch, mat, n=18):
    c = Vector(center)
    lf, ls, lz = size
    co, si = math.cos(pitch), math.sin(pitch)
    rings = []
    for t, k in ((-0.5, 0.66), (-0.462, 0.885), (-0.346, 0.982), (0, 1),
                 (0.346, 0.982), (0.462, 0.885), (0.5, 0.66)):
        ring = section(t * lf, ls * k / 2, lz * k / 2, power=3.7, n=n)
        rings.append([c + Vector((v.x * co - v.z * si, v.y, v.x * si + v.z * co)) for v in ring])
    p.loft(rings, mat)


def seats():
    p = Part()
    for m in (-1, 1):
        s = 0.323 * m
        for d in (-0.175, 0.175):
            p.box((0.058, s + d, 0.351), (0.586, 0.042, 0.045), "DarkMetal")
            p.box((0.047, s + d, 0.384), (0.449, 0.033, 0.035), "Cast")
        p.box((0.047, s, 0.425), (0.454, 0.412, 0.084), "Trim", bevel=0.019)
        pillow(p, (0.09, s, 0.512), (0.578, 0.527, 0.134), 0.098, "Upholstery", 24)
        pillow(p, (0.108, s, 0.562), (0.475, 0.364, 0.058), 0.094, "Insert")
        lean = math.pi / 2 + 0.269
        pillow(p, (-0.184, s, 0.837), (0.575, 0.508, 0.155), lean, "Upholstery", 24)
        for d in (-1, 1):
            pillow(p, (0.095, s + d * 0.212, 0.55), (0.487, 0.091, 0.109), 0.087, "Upholstery")
            pillow(p, (-0.125, s + d * 0.209, 0.835), (0.487, 0.094, 0.134), lean, "Upholstery")
            p.cyl((-0.264, s + d * 0.061, 1.076), (-0.267, s + d * 0.061, 1.184),
                  0.009, "Steel", n=12)
        for z in (0.708, 0.863, 1.011):
            pillow(p, (-0.118 - (z - 0.835) * 0.27, s, z), (0.152, 0.342, 0.064), lean, "Insert")
        pillow(p, (-0.265, s, 1.215), (0.181, 0.278, 0.14), math.pi / 2 + 0.16, "Upholstery", 20)
        p.cyl((-0.157, s + m * 0.222, 0.536), (-0.157, s + m * 0.269, 0.536), 0.073, "Trim")
        p.box((-0.093, s - m * 0.278, 0.536), (0.055, 0.033, 0.111), "Graphite", pitch=-0.25)
    p.box((0.028, 0, 0.384), (0.339, 0.546, 0.047), "Cast")
    p.box((0.092, 0, 0.456), (0.461, 0.106, 0.129), "Trim")
    for f in (0.154, 0.252):
        p.tube((f, 0, 0.518), (f, 0, 0.53), 0.042, 0.006, "Bronze", n=20)
    return p


def build():
    return {
        "FrontBody": structure(FRONT), "Hood": hood(), "FrontFascia": front_fascia(), "Fender": fender(),
        "FrontDrive": drive_unit(), "ThermalModule": thermal(), "LowVoltageBattery": low_voltage(),
        "FrontAxle": suspension(FRONT), "Dashboard": dashboard(), "Computer": computer(), "FrontWheel": wheel(FRONT),
        "RearBody": structure(REAR), "RearFascia": rear_fascia(), "TrunkLid": trunk_lid(),
        "RearAxle": suspension(REAR), "ChargePort": charge_port(), "RearWheel": wheel(REAR),
        "SideFrame": side_frame(), "Door": door(), "RearQuarter": rear_quarter(),
        "HvBattery": battery(), "Seats": seats(), "HvCable": hv_cable(), "Canopy": canopy(),
    }


run(build)

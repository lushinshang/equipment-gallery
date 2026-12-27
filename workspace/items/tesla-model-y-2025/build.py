"""Tesla Model Y（2025 年後） 的分解圖模型。執行：./make.sh tesla-model-y-2025

座標 (f, s, z)：f = 前方、s = 左側、z = 向上，單位公尺。成對零件只做左側（s > 0）。
原點在前後軸中間的地面。總長、寬、高、軸距、前後懸依車主手冊；曲面與內部形狀是看照片做的示意。

外板都從同一個車身曲面切出來，接縫才會對齊：
  side(f, z)  側面在高度 z 的半寬      top(f, s)  引擎蓋與車頂在 s 的高度
  end(e, a, v)  車頭或車尾的包覆面，a = 繞過車角的角度，v = 由下往上 0～1
"""
import math
import sys

from mathutils import Vector

sys.path.insert(0, "/workspace/scripts")
from modelkit import PALETTE, Part, lerp, run, section  # noqa: E402

PALETTE.update({
    "Body": ("#41628c", 0.32, 0.35, 0.0),
    "Tint": ("#26323a", 0.08, 0.25, 0.0),
    "Trim": ("#1d2023", 0.60, 0.10, 0.0),
    "Lamp": ("#eef3f6", 0.20, 0.05, 0.25),
    "TailLamp": ("#b3202a", 0.30, 0.05, 0.25),
    "Fabric": ("#3b3f45", 0.85, 0.00, 0.0),
    "Seat": ("#d6d4cf", 0.75, 0.00, 0.0),
    "Alu": ("#c3c8cc", 0.38, 0.75, 0.0),
    "Pack": ("#6d7880", 0.45, 0.60, 0.0),
    "HV": ("#e8801f", 0.50, 0.05, 0.0),
    "Coolant": ("#3c86b8", 0.45, 0.10, 0.0),
    "Screen": ("#0d1a26", 0.10, 0.20, 0.0),
})

# ---------------------------------------------------------------- 公開尺寸（車主手冊）
AXLE = 2.890 / 2                      # 前後軸到原點
NOSE, TAIL = AXLE + 0.889, -(AXLE + 1.011)
HEIGHT, HALF = 1.624, 1.920 / 2
TRACK = 1.636 / 2
CLEAR = 0.167                         # 離地高
# ---------------------------------------------------------------- 示意尺寸
R = 0.356                             # 輪胎半徑
ARCH = 0.415                          # 輪拱半徑
SEAM = 1.90                           # 前後保桿與側板的接縫
SILL, SKIRT = 0.27, 0.20
T, GAP = 0.012, 0.004                 # 外板厚度、縫隙的一半


def curve(points):
    """通過各點、不會過衝的平滑曲線（單調三次內插）。"""
    xs, ys = zip(*sorted(points))
    d = [(ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]) for i in range(len(xs) - 1)]
    m = [d[0]] + [0 if a * b <= 0 else 2 * a * b / (a + b) for a, b in zip(d, d[1:])] + [d[-1]]

    def at(x):
        x = min(max(x, xs[0]), xs[-1])
        i = next((k for k in range(len(d)) if x <= xs[k + 1]), len(d) - 1)
        h = xs[i + 1] - xs[i]
        t = (x - xs[i]) / h
        return ((1 + 2 * t) * (1 - t) ** 2 * ys[i] + t * (1 - t) ** 2 * h * m[i]
                + t * t * (3 - 2 * t) * ys[i + 1] + t * t * (t - 1) * h * m[i + 1])
    return at


# 中線輪廓、最寬處、窗台、車頂邊（引擎蓋與後窗的邊也是同一條線）
ridge = curve([(2.26, 0.76), (2.10, 0.835), (1.82, 0.925), (1.50, 1.02), (1.16, 1.095), (0.90, 1.235), (0.62, 1.385),
               (0.18, 1.55), (-0.10, 1.606), (-0.42, HEIGHT), (-0.86, 1.60), (-1.35, 1.50), (-1.75, 1.375), (-2.10, 1.275), (-2.35, 1.245)])
waist = curve([(1.90, 0.885), (1.75, 0.93), (1.50, HALF), (1.25, 0.957), (0.95, 0.935), (0.40, 0.925), (-0.60, 0.925), (-1.00, 0.935),
               (-1.30, HALF), (-1.60, 0.955), (-1.90, 0.925)])
edge = curve([(1.90, 0.66), (1.50, 0.71), (1.16, 0.745), (0.62, 0.69), (0.10, 0.655), (-0.60, 0.645), (-1.30, 0.625), (-1.90, 0.60)])
drop = curve([(1.90, 0.035), (1.16, 0.045), (0.62, 0.075), (0.0, 0.07), (-1.30, 0.06), (-1.90, 0.045)])
belt_z = curve([(1.90, 0.80), (1.50, 0.93), (1.10, 1.035), (0.90, 1.06), (0.54, 1.085), (-0.30, 1.125), (-1.12, 1.175), (-1.55, 1.215), (-1.90, 1.17)])
belt_in = curve([(1.90, 0.07), (1.10, 0.075), (0.60, 0.065), (-1.10, 0.065), (-1.90, 0.12)])


def rail(f):
    return ridge(f) - drop(f)


def side(f, z):
    w, b, r = waist(f), belt_z(f), rail(f)
    if z >= b:
        t = min(1.0, (z - b) / (r - b))
        bow = 0.035 * max(min(1.0, (r - b) / 0.3), min(1.0, max(0.0, (f - 1.12) / 0.25))) * math.sin(math.pi * t)
        return lerp(w - belt_in(f), edge(f), t) + bow
    return curve([(SKIRT, w - 0.055), (0.45, w - 0.018), (0.72 * b, w), (0.90 * b, w - belt_in(f) * 0.30), (b, w - belt_in(f))])(z)


def top(f, s):
    a = min(1.0, abs(s) / edge(max(-SEAM, min(SEAM, f))))
    return ridge(f) - drop(max(-SEAM, min(SEAM, f))) * a ** 2.3


# 車頭、車尾各高度的最前（最後）點，v 由下往上
ENDS = {
    1: (curve([(0, NOSE - 0.05), (0.12, NOSE - 0.005), (0.30, NOSE), (0.60, NOSE - 0.02), (0.82, NOSE - 0.03), (0.93, NOSE - 0.045), (1, 2.262)]), 2.5),
    -1: (curve([(0, -TAIL - 0.07), (0.15, -TAIL - 0.01), (0.30, -TAIL), (0.39, -TAIL - 0.012), (0.41, -TAIL - 0.045), (0.62, -TAIL - 0.065), (0.74, -TAIL - 0.09),
                (0.86, -TAIL - 0.15), (0.94, -TAIL - 0.145), (1, 2.350)]), 3.4),
}


def end(e, a, v):
    """e = 1 車頭、-1 車尾；a = 0 在左側接縫，π/2 在中線，π 在右側接縫。"""
    reach, n = ENDS[e]
    zr = rail(e * SEAM)
    half = side(e * SEAM, lerp(SKIRT, zr, v))
    c, d = math.cos(a), max(0.0, math.sin(a))
    s = half * math.copysign(abs(c) ** (2 / n), c)
    f = e * (SEAM + (reach(v) - SEAM) * d ** (2 / n))
    rim = edge(e * SEAM) * math.copysign(abs(c) ** (2 / n), c)
    rim_f = e * (SEAM + (reach(1) - SEAM) * d ** (2 / n))
    return Vector((f, s, lerp(SKIRT, top(rim_f, rim), v)))


def angle_at(e, v, s):
    """車頭（尾）面在高度 v、離中線 s 的角度。"""
    half = side(e * SEAM, lerp(SKIRT, rail(e * SEAM), v))
    return math.acos(min(1.0, s / half) ** (ENDS[e][1] / 2))


# ---------------------------------------------------------------- 曲面板
def panel(part, grid, mat, t=T, lift=0.0, edge_mat=None):
    """grid[i][j] 的曲面往車內長出厚度 t；lift 為整片往外浮的距離（貼在外板上的燈與飾條）。"""
    n, m = len(grid), len(grid[0])
    out, inn = [], []
    for i in range(n):
        for j in range(m):
            p = grid[i][j]
            du = grid[min(i + 1, n - 1)][j] - grid[max(i - 1, 0)][j]
            dv = grid[i][min(j + 1, m - 1)] - grid[i][max(j - 1, 0)]
            k = du.cross(dv)
            if k.length < 1e-9:   # 三角形收尖的角落：借旁邊一列的法線
                q = min(max(j, 1), m - 2)
                h = min(max(i, 1), n - 2)
                k = (grid[h + 1][q] - grid[h - 1][q]).cross(grid[h][q + 1] - grid[h][q - 1])
            k = k.normalized() if k.length else Vector((0, 0, 1))
            if k.dot(p - Vector((max(-1.5, min(1.5, p.x)), 0, 0.75))) < 0:
                k = -k
            out.append(p + k * lift)
            inn.append(p + k * (lift - t))
    faces = []
    N = n * m
    for i in range(n - 1):
        for j in range(m - 1):
            a, b, c, d = i * m + j, i * m + j + 1, (i + 1) * m + j + 1, (i + 1) * m + j
            faces += [[a, b, c, d], [N + d, N + c, N + b, N + a]]
    rim = [i * m for i in range(n)] + [(n - 1) * m + j for j in range(1, m)] + [i * m + m - 1 for i in range(n - 2, -1, -1)] + [j for j in range(m - 2, 0, -1)]
    k = len(faces)
    faces += [[a, b, N + b, N + a] for a, b in zip(rim, rim[1:] + rim[:1])]
    part.solid(out + inn, faces, [mat] * k + [edge_mat or mat] * (len(faces) - k))


def resample(path, n):
    """把折線依長度重新取 n+1 點，保留原本的轉折點附近形狀。"""
    path = [Vector((*p, 0)) for p in path]
    run_ = [0.0]
    for a, b in zip(path, path[1:]):
        run_.append(run_[-1] + (b - a).length)
    out = []
    for i in range(n + 1):
        d, k = run_[-1] * i / n, 0
        while k < len(path) - 2 and run_[k + 1] < d:
            k += 1
        span = run_[k + 1] - run_[k]
        out.append(path[k].lerp(path[k + 1], (d - run_[k]) / span if span else 0))
    return [(p.x, p.y) for p in out]


def on_side(part, low, high, mat, rows=12, **kw):
    """側面的板：low、high 是上下兩條邊（同點數的 (f, z)），中間貼著車身曲面。"""
    grid = []
    for (fa, za), (fb, zb) in zip(low, high):
        col = []
        for j in range(rows + 1):
            t = j / rows
            f, z = lerp(fa, fb, t), lerp(za, zb, t)
            col.append(Vector((f, side(f, z), z)))
        grid.append(col)
    panel(part, grid, mat, **kw)


def on_top(part, fore, aft, mat, n=28, rows=24, inset=GAP, **kw):
    """引擎蓋、玻璃：fore(a)、aft(a) 是前後邊界，a = -1～1 為左右。"""
    grid = []
    for i in range(n + 1):
        a = math.sin((i / n - 0.5) * math.pi)
        col = []
        for j in range(rows + 1):
            f = lerp(fore(a), aft(a), j / rows)
            s = a * (edge(max(-SEAM, min(SEAM, f))) - inset)
            col.append(Vector((f, s, top(f, s))))
        grid.append(col)
    panel(part, grid, mat, **kw)


def on_end(part, e, a0, a1, v0, v1, mat, n=24, rows=10, **kw):
    """車頭、車尾的板。a0、a1 可以是角度或 v 的函式。"""
    fa, fb = [x if callable(x) else (lambda v, x=x: x) for x in (a0, a1)]
    grid = []
    for i in range(n + 1):
        col = []
        for j in range(rows + 1):
            v = lerp(v0, v1, j / rows)
            col.append(end(e, lerp(fa(v), fb(v), i / n), v))
        grid.append(col)
    panel(part, grid, mat, **kw)


def line(f0, f1, z, n):
    """側面上的一條邊：z 是高度或 f 的函式。"""
    return [(f, z(f) if callable(z) else z) for f in (lerp(f0, f1, i / n) for i in range(n + 1))]


def arch(c, a0, a1, n, r=ARCH):
    """輪拱：角度 0 朝前、90 朝上。"""
    return [(c + r * math.cos(math.radians(lerp(a0, a1, i / n))), R + r * math.sin(math.radians(lerp(a0, a1, i / n)))) for i in range(n + 1)]


def rod(part, a, b, r, mat, n=10):
    part.cyl(a, b, r, mat, n=n)


def span_box(p, f, s, z, mat, **kw):
    p.box([(a + b) / 2 for a, b in (f, s, z)], [abs(b - a) for a, b in (f, s, z)], mat, **kw)


def pieces(p, *names):
    return {n: p.child(n, (0, 0, 0), (0, 0, 1)) for n in names}


def tag(p, f, s, z):
    p.box((f, s, z), (0.006, 0.006, 0.0004), "White", bevel=0)


def cushion(part, center, size, mat, pitch=0.0):
    """軟墊：圓角方塊。"""
    c = Vector(center)
    lf, ls, lz = size
    ca, sa = math.cos(pitch), math.sin(pitch)
    rings = []
    for k, w in ((-0.5, 0.70), (-0.44, 0.88), (-0.30, 0.97), (0, 1), (0.30, 0.97), (0.44, 0.88), (0.5, 0.70)):
        ring = section(k * lf, ls / 2 * w, lz / 2 * w, power=4, n=28)
        rings.append([c + Vector((p.x * ca - p.z * sa, p.y, p.x * sa + p.z * ca)) for p in ring])
    part.loft(rings, mat)


# ---------------------------------------------------------------- 門縫（side 上的 f = 函式(z)）
FRONT_CUT = 0.925                     # 前葉子板與前門
door_split = curve([(0.2, -0.245), (0.6, -0.26), (1.10, -0.325), (1.56, -0.46)])


def door_aft(z):
    """後門後緣：下半沿著輪拱，上半是車身縫。"""
    d = z - R
    r = ARCH + 0.012
    ring = -AXLE + math.sqrt(max(0.0, r * r - d * d)) if d < r else -9
    return max(ring, curve([(0.2, -1.05), (0.70, -1.295), (0.95, -1.345), (1.20, -1.33), (1.5, -1.22)])(z))


GLASS = 0.055                         # 側窗上緣到車頂邊
window_top = lambda f: max(belt_z(f) + 0.004, rail(f) - GLASS)  # noqa: E731


def side_block(part, f_fore, f_aft, z0, z1, mat, n=26, rows=12, **kw):
    """門板：前後緣是 z 的函式，上下緣是 f 的函式。"""
    grid = []
    for i in range(n + 1):
        col = []
        for j in range(rows + 1):
            z = lerp(z0(0), z1(0), j / rows)
            for _ in range(8):
                f = lerp(f_fore(z), f_aft(z), i / n)
                z = lerp(z0(f), z1(f), j / rows)
            col.append(Vector((f, side(f, z), z)))
        grid.append(col)
    panel(part, grid, mat, **kw)


# ---------------------------------------------------------------- 車身
def body_shell():
    p = Part()
    for m in (1, -1):
        q = Part()
        # 後側板：輪拱到窗台，窗台到車頂邊
        start = 52
        low = arch(-AXLE, start, 180, 30) + [(-AXLE - ARCH, 0.30), (-SEAM + GAP, 0.30)]
        top_low = line(door_aft(1.15) - GAP * 2, -SEAM, lambda f: belt_z(f), 32)
        on_side(q, resample(low, 44), resample(top_low, 44), "Body", rows=16)
        # 三角窗與 C 柱
        tip = -1.60
        shut = lambda z: door_aft(z) - GAP * 2  # noqa: E731
        f0 = shut(1.25)

        def pane(f):
            """三角窗上緣：從側窗高度收到窗台。"""
            t = min(1.0, max(0.0, (f0 - f) / (f0 - tip)))
            return max(belt_z(f) + 0.004, lerp(rail(f) - GLASS, belt_z(f) + 0.006, t ** 1.8))
        side_block(q, shut, lambda z: tip, belt_z, pane, "Tint", n=16, rows=6)
        side_block(q, shut, lambda z: -SEAM, lambda f: pane(f) + 0.003, rail, "Body", n=30, rows=8)
        # 車頂縱梁：A 柱底到 C 柱
        side_block(q, lambda z: 1.10, shut, lambda f: max(belt_z(f) + 0.004, rail(f) - GLASS + 0.006), rail, "Body", n=40, rows=4, t=0.05)
        # 門檻
        on_side(q, line(1.02, -1.02, SKIRT, 24), line(1.02, -1.02, SILL - GAP, 24), "Trim", rows=3, t=0.03)
        q.box((0, 0.80, 0.30), (2.02, 0.13, 0.13), "Alu")
        # 後側板繞過車角到尾門
        cut = lambda v: angle_at(-1, v, 0.625)  # noqa: E731
        on_end(q, -1, 0, cut, 0.41, 0.998, "Body", n=14, rows=18)
        on_end(q, -1, 0.10, cut, 0.735, 0.835, "Trim", n=14, rows=3, lift=0.006)
        on_end(q, -1, 0.22, cut, 0.765, 0.810, "TailLamp", n=14, rows=2, lift=0.010)
        # A、B 柱與門框內側
        for f, w in ((0.95, 0.10), (-0.30, 0.13)):
            z1 = belt_z(f)
            q.box((f, side(f, 0.7) - 0.115, (0.34 + z1) / 2), (w, 0.08, z1 - 0.34), "Trim")
        zb, zt = belt_z(-0.33) - 0.02, rail(-0.44) - 0.03
        q.plate([(-0.26, 0, 0), (-0.39, 0, 0), (-0.49, 0, zt - zb), (-0.40, 0, zt - zb)], 0.035, "Trim")
        for k in range(len(q.verts) - 8, len(q.verts)):   # B 柱上段跟著側窗內傾
            t = q.verts[k].z / (zt - zb)
            q.verts[k] += Vector((0, lerp(side(-0.33, zb), side(-0.44, zt), t) - 0.05, zb))
        # 輪拱內襯、避震塔、縱梁
        for c, wide in ((AXLE, 0.20), (-AXLE, 0.22)):
            grid = [[Vector((f, s, z)) for s in (0.885, 0.885 - wide * 0.5, 0.885 - wide)] for f, z in arch(c, 8, 172, 24, ARCH - 0.012)]
            panel(q, grid, "Trim", t=0.008)
            q.cyl((c, 0.60, 0.80), (c, 0.60, 0.90), 0.10, "Alu", n=24)
            q.plate([(c - 0.30, 0.665, 0.62), (c + 0.30, 0.665, 0.62), (c + 0.20, 0.665, 0.85), (c - 0.20, 0.665, 0.85)], 0.02, "Alu")
        q.box((1.60, 0.52, 0.54), (1.10, 0.07, 0.10), "Alu")
        q.box((-1.62, 0.52, 0.52), (0.98, 0.08, 0.10), "Alu")
        base = len(p.verts)
        p.verts += [Vector((v.x, v.y * m, v.z)) for v in q.verts]
        p.faces += [[base + i for i in (f if m == 1 else f[::-1])] for f in q.faces]
        p.mats += q.mats
    # 地板、前隔板、儀表橫梁、車頂橫梁、後行李廂地板
    p.box((0.02, 0, 0.385), (1.94, 1.50, 0.02), "Alu")
    p.box((-0.76, 0, 0.495), (0.50, 1.30, 0.02), "Alu")
    p.box((1.02, 0, 0.68), (0.025, 1.52, 0.58), "Alu")
    p.box((1.10, 0, 1.015), (0.16, 1.38, 0.03), "Trim")
    on_top(p, lambda a: 1.158, lambda a: 1.075, "Trim", n=20, rows=4, inset=0.004, lift=-0.012)
    p.box((-1.62, 0, 0.66), (0.96, 1.16, 0.02), "Fabric")
    p.box((-1.12, 0, 0.60), (0.02, 1.16, 0.22), "Alu")
    p.box((2.165, 0, 0.50), (0.05, 1.12, 0.11), "Alu")
    p.box((-2.13, 0, 0.50), (0.05, 1.20, 0.11), "Alu")
    for f, w in ((0.33, 0.07), (-0.42, 0.05), (-1.33, 0.07)):
        n = 16
        grid = [[Vector((x, (k / n * 2 - 1) * (edge(f) - 0.02), top(x, (k / n * 2 - 1) * (edge(f) - 0.02)) - 0.020)) for x in (f + w / 2, f, f - w / 2)] for k in range(n + 1)]
        panel(p, grid, "Alu", t=0.02)
    return p


# ---------------------------------------------------------------- 外板
def rim_front(a):
    reach, n = ENDS[1]
    return SEAM + (reach(1) - SEAM) * max(0.0, 1 - abs(a) ** n) ** (1 / n) - GAP


def hood():
    p = Part()
    on_top(p, rim_front, lambda a: 1.165 + 0.0 * a, "Body", n=32, rows=26)
    on_top(p, lambda a: rim_front(a * 0.8) - 0.10, lambda a: 1.24, "Alu", n=16, rows=12, inset=0.09, lift=-0.022, t=0.012)
    p.hinge((1.17, 0, ridge(1.17) - 0.04), (0, 1, 0))
    return p


def front_fascia():
    p = Part()
    skin, lightbar, headlamp, beam, cam = pieces(p, "Skin", "Lightbar", "Headlamp", "BumperBeam", "FrontCamera").values()
    tag(p, 2.20, 0, 0.50)
    pi = math.pi
    on_end(skin, 1, 0, pi, 0.0, 0.995, "Body", n=60, rows=22)
    on_end(skin, 1, 0.0, pi, 0.0, 0.10, "Trim", n=60, rows=3, lift=0.006)
    on_end(skin, 1, 0.98, pi - 0.98, 0.10, 0.27, "Trim", n=36, rows=5, lift=0.004)
    for z in (0.145, 0.185, 0.225):
        on_end(skin, 1, 1.02, pi - 1.02, z, z + 0.012, "DarkMetal", n=36, rows=1, lift=0.012)
    for a, b in ((0.42, 0.80), (pi - 0.80, pi - 0.42)):
        on_end(headlamp, 1, a, b, 0.50, 0.63, "Trim", n=10, rows=4, t=0.055, lift=0.004, edge_mat="DarkMetal")
        on_end(headlamp, 1, a + 0.05, b - 0.05, 0.54, 0.60, "Lamp", n=8, rows=2, t=0.030, lift=0.008)
    on_end(lightbar, 1, 0.10, pi - 0.10, 0.915, 0.965, "Trim", n=54, rows=3, t=0.032, lift=0.004, edge_mat="DarkMetal")
    on_end(lightbar, 1, 0.62, pi - 0.62, 0.938, 0.955, "Lamp", n=44, rows=1, t=0.024, lift=0.009)
    for a, b in ((0.14, 0.62), (pi - 0.62, pi - 0.14)):
        on_end(lightbar, 1, a, b, 0.905, 0.958, "Lamp", n=12, rows=3, t=0.024, lift=0.009)
    beam.box((2.215, 0, 0.50), (0.04, 1.02, 0.10), "Alu")
    for s in (-0.43, 0.43):
        beam.box((2.180, s, 0.50), (0.04, 0.11, 0.095), "DarkMetal")
    # 前鏡頭與清洗噴嘴：保桿中線下段，不超出外皮
    span_box(cam, (2.265, 2.310), (-0.032, 0.032), (0.325, 0.375), "Trim", bevel=0)
    cam.cyl((2.285, 0, 0.350), (2.322, 0, 0.350), 0.017, "Black", n=16)
    cam.cyl((2.318, 0, 0.350), (2.326, 0, 0.350), 0.012, "Glass", n=14)
    cam.cyl((2.285, 0.022, 0.365), (2.322, 0.022, 0.365), 0.005, "DarkMetal", n=8)
    cam.wire([(2.285, 0.022, 0.365), (2.260, 0.022, 0.365), (2.260, 0.032, 0.330)], 0.004, "Coolant", n=6)
    return p


def fender():
    p = Part()
    low = [(FRONT_CUT + GAP, SILL), (AXLE - ARCH, SILL)] + arch(AXLE, 180, -20, 40) + [(SEAM - GAP, R + ARCH * math.sin(math.radians(-20)))]
    k = len(low) - 1
    # 上緣依輪拱的水平位置對應，格線才不會扭轉
    high = [(lerp(FRONT_CUT + GAP, SEAM - GAP, i / k), 0) for i in range(k + 1)]
    high = [(f, lerp(belt_z(f), rail(f) - 0.0005, min(1.0, max(0.0, (f - 1.04) / 0.12)))) for f, _ in high]
    on_side(p, low, high, "Body", rows=18)
    lip = arch(AXLE, 200, -20, 40)
    on_side(p, lip, arch(AXLE, 200, -20, 40, ARCH + 0.035), "Trim", rows=2, lift=0.005, t=0.02)
    on_side(p, [(1.10, 0.80), (0.96, 0.83)], [(1.08, 0.835), (0.96, 0.835)], "Trim", rows=2, lift=0.006)
    return p


def front_door():
    p = Part()
    dp, glass, reg, trim, spk, mir = pieces(p, "DoorPanel", "Glass", "Regulator", "Trim", "Speaker", "Mirror").values()
    tag(p, 0.30, 0.87, 0.70)
    fore, aft = (lambda z: FRONT_CUT - GAP), (lambda z: door_split(z) + GAP)
    side_block(dp, fore, aft, lambda f: SILL + GAP, lambda f: belt_z(f) - 0.004, "Body", rows=16)
    side_block(glass, fore, aft, belt_z, window_top, "Tint", rows=8, t=0.006, lift=-0.004)
    side_block(dp, fore, aft, lambda f: belt_z(f) - 0.012, lambda f: belt_z(f) + 0.010, "Trim", rows=1, lift=0.004)
    side_block(dp, lambda z: door_split(z) + 0.055, aft, belt_z, window_top, "Trim", n=3, rows=8, lift=0.002)
    dp.box((-0.18, side(-0.18, 0.96) + 0.006, 0.955), (0.19, 0.018, 0.026), "Trim")
    # 門內飾板：只到窗台
    grid = [[v + Vector((0, -0.075, 0)) for v in col] for col in
            [[Vector((f, side(f, z), z)) for z in (0.40, 0.55, 0.70, 0.85, 0.98)] for f in (lerp(0.86, -0.20, i / 12) for i in range(13))]]
    panel(trim, grid, "Fabric", t=0.03)
    trim.box((0.25, side(0.25, 0.7) - 0.125, 0.74), (0.55, 0.05, 0.05), "Seat")
    span_box(trim, (0.64, 0.82), (0.802, 0.812), (0.47, 0.63), "Trim", bevel=0)
    # 門內窗戶升降機（雙軌、兩滑塊、拉索與馬達）
    for f in (0.135, 0.575):
        span_box(reg, (f - 0.015, f + 0.015), (0.864, 0.878), (0.46, 0.96), "Steel", bevel=0)
        span_box(reg, (f - 0.035, f + 0.035), (0.858, 0.884), (0.88, 0.94), "Trim", bevel=0)
    reg.cyl((0.135, 0.871, 0.48), (0.575, 0.871, 0.94), 0.003, "Steel", n=6)
    reg.cyl((0.135, 0.871, 0.94), (0.575, 0.871, 0.48), 0.003, "Steel", n=6)
    reg.cyl((0.35, 0.858, 0.64), (0.35, 0.882, 0.64), 0.036, "DarkMetal", n=16)
    reg.cyl((0.35, 0.870, 0.64), (0.46, 0.870, 0.56), 0.014, "Black", n=12)
    # 門內喇叭（低音單體）
    spk.tube((0.73, 0.848, 0.55), (0.73, 0.866, 0.55), 0.082, 0.012, "Trim", n=16)
    spk.revolve((0.73, 0.852, 0.55), (0, 0.026, 0), [(0, 0.074), (0.85, 0.026), (1, 0.020)], "Black", n=16)
    spk.cyl((0.73, 0.858, 0.55), (0.73, 0.865, 0.55), 0.022, "DarkMetal", n=10)
    spk.cyl((0.73, 0.874, 0.55), (0.73, 0.894, 0.55), 0.044, "Steel", n=14)
    # 後視鏡
    mir.box((0.68, 0.90, 1.075), (0.11, 0.10, 0.03), "Trim")
    rings = [section(0.0, w, h, power=3, n=24) for w, h in ((0.055, 0.045), (0.085, 0.068), (0.090, 0.072), (0.080, 0.062))]
    mir.loft([[Vector((0.745 - 0.0443 * i + (0.02 if i == 0 else 0), 0.972 + v.y, 1.145 + v.z)) for v in r] for i, r in enumerate(rings)], "Trim")
    span_box(mir, (0.610, 0.6125), (0.907, 1.037), (1.097, 1.193), "Tint", bevel=0)
    p.hinge((FRONT_CUT, 0.885, 0.7), (0, 0, 1))
    return p


def rear_door():
    p = Part()
    fore, aft = (lambda z: door_split(z) - GAP), (lambda z: door_aft(z) + GAP)
    side_block(p, fore, aft, lambda f: SILL + GAP, lambda f: belt_z(f) - 0.004, "Body", rows=24)
    side_block(p, fore, aft, belt_z, window_top, "Tint", rows=8, t=0.006, lift=-0.004)
    side_block(p, fore, aft, lambda f: belt_z(f) - 0.012, lambda f: belt_z(f) + 0.010, "Trim", rows=1, lift=0.004)
    side_block(p, fore, lambda z: door_split(z) - 0.055, belt_z, window_top, "Trim", n=3, rows=8, lift=0.002)
    grid = [[Vector((f, side(f, z) - 0.075, z)) for z in (0.40, 0.55, 0.70, 0.85, 0.98)] for f in (lerp(-0.36, -0.98, i / 10) for i in range(11))]
    panel(p, grid, "Fabric", t=0.03)
    p.box((-0.62, side(-0.62, 0.7) - 0.125, 0.74), (0.40, 0.05, 0.05), "Seat")
    p.box((-1.18, side(-1.18, 1.0) + 0.006, 1.005), (0.19, 0.018, 0.026), "Trim")
    p.hinge((door_split(0.7) - 0.01, 0.885, 0.7), (0, 0, 1))
    return p


def roof_glass():
    p = Part()
    on_top(p, lambda a: 1.125 - 0.06 * a * a, lambda a: 0.355, "Tint", rows=24, inset=0.010, t=0.010)
    on_top(p, lambda a: 0.345, lambda a: -1.335, "Tint", rows=30, inset=0.010, t=0.010)
    return p


def liftgate():
    p = Part()
    n = ENDS[-1][1]
    reach = ENDS[-1][0](1)
    rim = lambda a: -(SEAM + (reach - SEAM) * max(0.0, 1 - abs(a) ** n) ** (1 / n))  # noqa: E731
    on_top(p, lambda a: -1.345, lambda a: -1.90 if abs(a) > 0.999 else lerp(-1.90, -2.03, (1 - a ** 4)), "Tint", rows=16, inset=0.012, t=0.010)
    on_top(p, lambda a: -1.905 if abs(a) > 0.999 else lerp(-1.905, -2.035, (1 - a ** 4)), rim, "Body", rows=8, inset=0.004, lift=0.002)
    lo = lambda v: angle_at(-1, v, 0.618)  # noqa: E731
    hi = lambda v: math.pi - lo(v)  # noqa: E731
    on_end(p, -1, lo, hi, 0.415, 0.995, "Body", n=40, rows=22)
    on_end(p, -1, lo, hi, 0.735, 0.835, "Trim", n=40, rows=3, lift=0.006)
    on_end(p, -1, lo, hi, 0.770, 0.800, "Lamp", n=40, rows=1, lift=0.010)
    p.box((-2.22, 0, 0.86), (0.02, 1.02, 0.34), "Fabric")
    p.hinge((-1.355, 0, ridge(-1.355) - 0.02), (0, 1, 0))
    return p


def rear_fascia():
    p = Part()
    pi = math.pi
    on_end(p, -1, 0, pi, 0.0, 0.405, "Body", n=60, rows=10)
    on_end(p, -1, 0.0, pi, 0.0, 0.16, "Trim", n=60, rows=4, lift=0.006)
    on_end(p, -1, 0.62, pi - 0.62, 0.16, 0.36, "Trim", n=44, rows=5, lift=0.006)
    on_end(p, -1, 0.80, pi - 0.80, 0.03, 0.10, "DarkMetal", n=44, rows=2, lift=0.014)
    for a, b in ((0.66, 0.84), (pi - 0.84, pi - 0.66)):
        on_end(p, -1, a, b, 0.29, 0.32, "TailLamp", n=6, rows=1, lift=0.012)
    return p


# ---------------------------------------------------------------- 前艙
def tub(part, f0, f1, half, z0, z1, mat, taper=0.05, wall=0.012):
    """開口朝上的箱子。"""
    rings = []
    c = (f0 + f1) / 2
    for z, k in ((z1, 0.0), (z0, -taper)):
        ring = section(0, half + k, (f1 - f0) / 2 + k, power=6, n=36)
        rings.append([Vector((c + v.z, v.y, z)) for v in ring])
    part.shell(rings, wall, mat)
    part.loft([[v + Vector((0, 0, d)) for v in rings[1]] for d in (0.0, 0.012)], mat)


def frunk():
    p = Part()
    tub(p, 1.60, 2.04, 0.44, 0.46, 0.80, "Fabric")
    ring = section(0, 0.47, 0.245, power=6, n=36)
    rim = [[Vector((1.82 + v.z * k, v.y * k, z)) for v in ring] for z, k in ((0.80, 1.0), (0.815, 1.0))]
    p.shell(rim, 0.035, "Trim")
    return p


def heat_pump():
    p = Part()
    man, octo, bpump, ppump, chil, bot, comp = pieces(
        p, "Manifold", "Octovalve", "BatteryPump", "PowertrainPump", "Chiller", "CoolantBottle", "Compressor"
    ).values()
    tag(p, 1.48, -0.20, 0.70)
    # 壓縮機
    comp.cyl((1.47, 0.02, 0.62), (1.47, 0.27, 0.62), 0.075, "Alu", n=24)
    comp.cyl((1.47, -0.005, 0.62), (1.47, 0.02, 0.62), 0.060, "DarkMetal", n=24)
    comp.box((1.47, 0.20, 0.715), (0.10, 0.12, 0.05), "HV")
    # 冷媒與冷卻液歧管
    span_box(man, (1.430, 1.535), (-0.350, -0.050), (0.665, 0.795), "Alu", bevel=0.010)
    for k in range(4):
        man.cyl((1.430, -0.31 + k * 0.075, 0.68), (1.375, -0.31 + k * 0.075, 0.68), 0.018, "Coolant", n=12)
    man.wire([(1.47, -0.05, 0.75), (1.47, 0.02, 0.78), (1.47, 0.10, 0.76), (1.47, 0.12, 0.69)], 0.012, "Alu", n=10)
    # 八通閥
    octo.cyl((1.48, -0.377, 0.715), (1.48, -0.350, 0.715), 0.062, "Coolant", n=20)
    octo.cyl((1.48, -0.380, 0.715), (1.48, -0.365, 0.715), 0.036, "DarkMetal", n=16)
    octo.cyl((1.48, -0.352, 0.715), (1.48, -0.345, 0.715), 0.065, "Trim", n=20)
    # 電池冷卻液泵與動力冷卻液泵
    for pump, s in ((bpump, -0.300), (ppump, -0.195)):
        pump.cyl((1.48, s, 0.565), (1.48, s, 0.630), 0.036, "DarkMetal", n=16)
        pump.cyl((1.48, s, 0.630), (1.48, s, 0.660), 0.042, "Coolant", n=16)
        pump.cyl((1.48, s, 0.645), (1.48, s + 0.045, 0.645), 0.013, "Coolant", n=10)
    # 電池冷卻器（疊片式熱交換器）
    span_box(chil, (1.430, 1.530), (-0.138, -0.058), (0.580, 0.655), "Alu", bevel=0.004)
    for z in (0.592, 0.608, 0.624, 0.640):
        span_box(chil, (1.428, 1.532), (-0.140, -0.056), (z, z + 0.004), "DarkMetal", bevel=0)
    chil.cyl((1.455, -0.098, 0.652), (1.455, -0.098, 0.662), 0.011, "Copper", n=10)
    chil.cyl((1.505, -0.098, 0.652), (1.505, -0.098, 0.662), 0.011, "Coolant", n=10)
    # 冷卻液瓶
    span_box(bot, (1.430, 1.530), (-0.310, -0.090), (0.796, 0.835), "White", bevel=0.006)
    span_box(bot, (1.432, 1.528), (-0.308, -0.092), (0.796, 0.816), "Coolant", bevel=0)
    bot.cyl((1.48, -0.14, 0.835), (1.48, -0.14, 0.845), 0.022, "Trim", n=16)
    for f in (1.425, 1.535):
        span_box(bot, (f - 0.005, f + 0.005), (-0.23, -0.17), (0.795, 0.805), "Trim", bevel=0)
    return p


def radiator():
    p = Part()
    shutter, core, fan = pieces(p, "ActiveShutter", "Core", "FanModule").values()
    tag(p, 2.09, 0, 0.44)
    # 主動格柵：原包圍盒前緣內的框與橫向葉片
    for z0, z1 in ((0.255, 0.273), (0.607, 0.625)):
        span_box(shutter, (2.111, 2.1225), (-0.45, 0.45), (z0, z1), "Trim", bevel=0)
    for s0, s1 in ((-0.45, -0.432), (0.432, 0.45)):
        span_box(shutter, (2.111, 2.1225), (s0, s1), (0.255, 0.625), "Trim", bevel=0)
    span_box(shutter, (2.111, 2.1225), (-0.012, 0.012), (0.273, 0.607), "Trim", bevel=0)
    span_box(shutter, (2.111, 2.122), (-0.025, 0.025), (0.41, 0.47), "Black", bevel=0)
    for k in range(8):
        shutter.box((2.115, 0, 0.295 + k * 0.041), (0.004, 0.85, 0.022), "DarkMetal", pitch=0.22, bevel=0)
    # 散熱器本體與兩側水箱
    core.box((2.094, 0, 0.44), (0.026, 0.92, 0.36), "DarkMetal", bevel=0)
    for k in range(17):
        core.box((2.109, 0, 0.285 + k * 0.0195), (0.006, 0.88, 0.006), "Alu", bevel=0)
    for s in (-0.475, 0.475):
        core.box((2.096, s, 0.44), (0.036, 0.035, 0.38), "Trim")
    core.cyl((2.078, 0.465, 0.56), (2.066, 0.465, 0.56), 0.016, "Coolant", n=12)
    core.cyl((2.078, -0.465, 0.32), (2.066, -0.465, 0.32), 0.016, "Coolant", n=12)
    # 風扇與風扇框
    for s0, s1 in ((-0.45, -0.175), (0.175, 0.45)):
        span_box(fan, (2.060, 2.078), (s0, s1), (0.26, 0.62), "Trim", bevel=0)
    for z0, z1 in ((0.26, 0.285), (0.595, 0.62)):
        span_box(fan, (2.060, 2.078), (-0.175, 0.175), (z0, z1), "Trim", bevel=0)
    for k in range(4):
        a = math.pi / 4 + k * math.pi / 2
        fan.box((2.065, 0.105 * math.cos(a), 0.44 + 0.105 * math.sin(a)), (0.010, 0.13, 0.014), "DarkMetal", pitch=a, axis="f", bevel=0)
    fan.tube((2.030, 0, 0.44), (2.060, 0, 0.44), 0.175, 0.012, "Trim", n=32)
    fan.cyl((2.030, 0, 0.44), (2.058, 0, 0.44), 0.050, "DarkMetal")
    for k in range(7):
        a = 2 * math.pi * k / 7
        fan.box((2.045, 0.108 * math.cos(a), 0.44 + 0.108 * math.sin(a)), (0.010, 0.12, 0.045), "DarkMetal", pitch=a, axis="f", bevel=0)
    return p


def low_voltage_battery():
    p = Part()
    p.box((1.29, 0.13, 0.80), (0.155, 0.24, 0.17), "Trim")
    p.box((1.29, 0.13, 0.892), (0.145, 0.23, 0.014), "DarkMetal")
    p.cyl((1.33, 0.05, 0.895), (1.33, 0.05, 0.915), 0.012, "Red", n=14)
    p.cyl((1.33, 0.21, 0.895), (1.33, 0.21, 0.915), 0.012, "Steel", n=14)
    return p


# ---------------------------------------------------------------- 車室
def dashboard():
    p = Part()
    rings = []
    for k in range(15):
        a = k / 14 * 2 - 1
        s = a * 0.70
        back = 0.80 - 0.05 * a * a
        rings.append([Vector((f, s, z)) for f, z in ((back, 0.80), (back + 0.02, 0.93), (back - 0.04, 0.985), (0.60, 1.000), (0.50, 0.975), (0.475, 0.92), (0.52, 0.86), (0.56, 0.78), (0.62, 0.72))])
    p.loft(rings, "Fabric")
    p.box((0.492, 0, 0.925), (0.02, 1.30, 0.020), "Seat")
    p.cyl((0.68, -0.68, 0.80), (0.68, 0.68, 0.80), 0.030, "Alu")
    p.box((0.425, 0, 0.985), (0.018, 0.37, 0.235), "Trim", pitch=-0.12)
    p.box((0.4145, 0, 0.984), (0.006, 0.355, 0.220), "Screen", pitch=-0.12, bevel=0)
    p.box((0.47, 0, 0.93), (0.08, 0.10, 0.03), "Trim")
    # 方向盤
    c, ax = Vector((0.37, 0.36, 0.90)), Vector((-0.90, 0, 0.43)).normalized()
    u, w = Vector((0, 1, 0)), ax.cross(Vector((0, 1, 0)))
    ring = [c + u * 0.175 * math.cos(2 * math.pi * k / 36) + w * 0.170 * math.sin(2 * math.pi * k / 36) for k in range(37)]
    p.wire(ring, 0.014, "Trim", n=10)
    p.cyl(c - ax * 0.05, c + ax * 0.012, 0.060, "Trim", r1=0.050, n=24)
    for d in (u, -u, w if w.z < 0 else -w):
        p.cyl(c, c + d * 0.17, 0.014, "Trim", n=8)
    p.cyl(c - ax * 0.05, c - ax * 0.24, 0.030, "DarkMetal")
    return p


def center_console():
    p = Part()
    p.box((-0.02, 0, 0.49), (0.82, 0.23, 0.18), "Fabric")
    p.box((0.18, 0, 0.605), (0.38, 0.22, 0.05), "Trim")
    p.box((-0.22, 0, 0.625), (0.38, 0.22, 0.09), "Seat")
    for f in (0.22, 0.11):
        p.tube((f, 0, 0.625), (f, 0, 0.640), 0.040, 0.006, "Alu", n=24)
    p.box((-0.436, 0, 0.60), (0.016, 0.19, 0.115), "Screen")
    return p


def seat(p, s, w, f0, back_f, lean, fabric):
    """一張座椅：座墊、椅背、頭枕。"""
    cushion(p, (f0, s, 0.565), (0.50, w, 0.155), fabric, pitch=0.07)
    b = Vector((-math.sin(lean), 0, math.cos(lean)))
    cushion(p, Vector((back_f, s, 0.60)) + b * 0.30, (0.60, w * 0.96, 0.135), fabric, pitch=math.pi / 2 + lean)
    for d in (-0.05, 0.05):
        rod(p, Vector((back_f, s + d, 0.60)) + b * 0.58, Vector((back_f, s + d, 0.60)) + b * 0.68, 0.007, "Steel")
    cushion(p, Vector((back_f, s, 0.60)) + b * 0.71, (0.17, 0.25, 0.10), fabric, pitch=math.pi / 2 + lean)


def front_seat():
    p = Part()
    frame, tracks, head, cblow, bblow, cush, back = pieces(
        p, "CushionFrame", "Tracks", "Headrest", "CushionBlower", "BackrestBlower", "Cushion", "Backrest"
    ).values()
    tag(p, 0.05, 0.365, 0.46)
    s, w, f0, back_f, lean = 0.365, 0.47, 0.10, -0.14, 0.30
    b = Vector((-math.sin(lean), 0, math.cos(lean)))
    n_back = Vector((math.cos(lean), 0, math.sin(lean)))
    # 座墊、椅背、頭枕
    cushion(cush, (f0, s, 0.565), (0.50, w, 0.155), "Seat", pitch=0.07)
    cushion(back, Vector((back_f, s, 0.60)) + b * 0.30, (0.60, w * 0.96, 0.135), "Seat", pitch=math.pi / 2 + lean)
    for d in (-0.05, 0.05):
        rod(head, Vector((back_f, s + d, 0.60)) + b * 0.58, Vector((back_f, s + d, 0.60)) + b * 0.68, 0.007, "Steel")
    cushion(head, Vector((back_f, s, 0.60)) + b * 0.71, (0.17, 0.25, 0.10), "Seat", pitch=math.pi / 2 + lean)
    for d in (-0.17, 0.17):
        tracks.box((0.05, s + d, 0.415), (0.56, 0.035, 0.035), "DarkMetal")
        cushion(cush, (0.10, s + d * 1.18, 0.60), (0.44, 0.075, 0.13), "Seat", pitch=0.07)
    # 滑軌橫向馬達橋
    tracks.cyl((0.12, s - 0.17, 0.415), (0.12, s + 0.17, 0.415), 0.010, "Steel", n=10)
    tracks.cyl((0.12, s - 0.055, 0.415), (0.12, s + 0.055, 0.415), 0.017, "Black", n=14)
    # 座墊骨架
    for s0, s1 in ((0.185, 0.220), (0.510, 0.545)):
        span_box(frame, (-0.17, 0.27), (s0, s1), (0.435, 0.485), "DarkMetal")
    for f in (-0.14, 0.24):
        frame.cyl((f, 0.21, 0.460), (f, 0.52, 0.460), 0.014, "Steel", n=10)
    span_box(frame, (-0.14, 0.24), (0.22, 0.51), (0.440, 0.455), "Trim", bevel=0)
    for f in (-0.06, 0.05, 0.16):
        span_box(frame, (f - 0.008, f + 0.008), (0.22, 0.51), (0.455, 0.464), "Steel", bevel=0)
    for ds in (-0.14, 0.14):
        span_box(frame, (-0.08, 0.18), (s + ds - 0.01, s + ds + 0.01), (0.425, 0.440), "DarkMetal", bevel=0)
    # 座墊風扇（離心鼓風機，扣在骨架內）
    cblow.cyl((0.06, s, 0.460), (0.06, s, 0.494), 0.050, "Trim", n=16)
    cblow.cyl((0.06, s, 0.491), (0.06, s, 0.499), 0.034, "DarkMetal", n=12)
    span_box(cblow, (0.07, 0.14), (s - 0.03, s + 0.03), (0.468, 0.494), "DarkMetal", bevel=0)
    # 椅背風扇（藏在椅背內）
    bc = Vector((back_f, s, 0.60)) + b * 0.26
    bblow.cyl(bc - n_back * 0.018, bc + n_back * 0.018, 0.045, "Trim", n=16)
    bblow.cyl(bc + n_back * 0.015, bc + n_back * 0.022, 0.030, "DarkMetal", n=12)
    bblow.box(bc + b * 0.042, (0.055, 0.052, 0.024), "DarkMetal", pitch=math.pi / 2 + lean, bevel=0)
    return p


def rear_seat():
    p = Part()
    for s, w in ((0.42, 0.44), (0.0, 0.40), (-0.42, 0.44)):
        seat(p, s, w, -0.76, -1.00, 0.33, "Seat")
    return p


# ---------------------------------------------------------------- 底盤與動力
PACK = (1.035, -1.035, 0.70)


def hv_battery():
    p = Part()
    top_c, anc, cells, cool, frame, skid = pieces(
        p, "TopCover", "AncillaryCover", "CellModules", "CoolingPlate", "Frame", "FrontSkidPlate"
    ).values()
    tag(p, 0, 0, 0.27)
    f0, f1, h = PACK
    z0, z1 = CLEAR + 0.022, 0.345
    # 中空電池外框、側邊安裝耳與底板
    for s0, s1 in ((-h, -h + 0.055), (h - 0.055, h)):
        span_box(frame, (f1, f0), (s0, s1), (z0, 0.325), "Pack", bevel=0.010)
    for fa, fb in ((f1, f1 + 0.050), (f0 - 0.050, f0)):
        span_box(frame, (fa, fb), (-h + 0.055, h - 0.055), (z0, 0.325), "Pack", bevel=0.010)
    span_box(frame, (f1 + 0.050, f0 - 0.050), (-h + 0.055, h - 0.055), (z0, 0.198), "Pack", bevel=0)
    span_box(frame, (f1 + 0.050, f0 - 0.050), (-0.015, 0.015), (0.198, 0.315), "Alu", bevel=0)
    for f in (-0.32, 0.32):
        span_box(frame, (f - 0.014, f + 0.014), (-h + 0.055, h - 0.055), (0.198, 0.222), "Alu", bevel=0)
    for s in (h + 0.018, -h - 0.018):
        frame.box(((f0 + f1) / 2, s, 0.235), (f0 - f1 - 0.10, 0.045, 0.07), "Alu")
        for k in range(9):
            frame.cyl((0.84 - k * 0.21, s, 0.196), (0.84 - k * 0.21, s, 0.274), 0.010, "Steel", n=8)
    for s in (0.20, 0.40, 0.58, -0.20, -0.40, -0.58):
        span_box(frame, (-0.95, 0.34), (s - 0.025, s + 0.025), (z0 - 0.010, z0 + 0.002), "DarkMetal", bevel=0)
    # 前護板（螺栓固定於高壓電池前段底部）
    span_box(skid, (0.35, 0.95), (-0.62, 0.62), (0.181, 0.190), "Alu", bevel=0)
    span_box(skid, (0.95, 1.02), (-0.60, 0.60), (0.185, 0.200), "Alu", bevel=0)
    for s in (0.20, 0.40, 0.58, -0.20, -0.40, -0.58):
        span_box(skid, (0.35, 0.95), (s - 0.025, s + 0.025), (z0 - 0.010, z0 + 0.002), "DarkMetal", bevel=0)
    for f in (0.42, 0.88):
        for s in (-0.54, 0.0, 0.54):
            skid.cyl((f, s, 0.179), (f, s, 0.192), 0.010, "Steel", n=8)
    # 冷卻板
    span_box(cool, (-0.94, 0.94), (-0.61, 0.61), (0.202, 0.214), "Alu", bevel=0)
    for sc in (-0.465, -0.165, 0.165, 0.465):
        span_box(cool, (-0.90, 0.90), (sc - 0.032, sc + 0.032), (0.214, 0.220), "Coolant", bevel=0)
    span_box(cool, (0.89, 0.94), (-0.52, 0.52), (0.214, 0.220), "Coolant", bevel=0)
    for s in (-0.20, 0.20):
        cool.cyl((0.94, s, 0.211), (0.98, s, 0.211), 0.008, "Coolant", n=10)
    # 四條長條電芯模組與表面圓柱電芯陣列示意
    for sc in (-0.465, -0.165, 0.165, 0.465):
        span_box(cells, (-0.92, 0.92), (sc - 0.125, sc + 0.125), (0.224, 0.304), "DarkMetal", bevel=0.004)
        span_box(cells, (-0.90, 0.90), (sc - 0.115, sc - 0.095), (0.304, 0.310), "Copper", bevel=0)
        for ix in range(8):
            fx = -0.77 + ix * 0.22
            for iy in (-0.065, 0.005, 0.075):
                cells.cyl((fx, sc + iy, 0.304), (fx, sc + iy, 0.312), 0.022, "Steel", n=6)
    # 上蓋（含壓筋與後段控制艙下緣）
    span_box(top_c, (f1, f0), (-h, h), (0.325, z1), "Pack", bevel=0)
    for k in range(9):
        top_c.box((0.86 - k * 0.165, 0, z1 + 0.002), (0.055, 1.26, 0.010), "DarkMetal", bevel=0)
    for fa, fb in ((-0.98, -0.945), (-0.595, -0.56)):
        span_box(top_c, (fa, fb), (-0.59, 0.59), (z1, 0.405), "Pack", bevel=0)
    for sa, sb in ((-0.59, -0.555), (0.555, 0.59)):
        span_box(top_c, (-0.945, -0.595), (sa, sb), (z1, 0.405), "Pack", bevel=0)
    span_box(top_c, (-0.86, -0.68), (-0.28, 0.28), (z1, 0.390), "DarkMetal", bevel=0)
    span_box(top_c, (-0.84, -0.70), (-0.18, 0.18), (0.390, 0.398), "HV", bevel=0)
    # 控制艙蓋（含兩處檢測孔蓋與高壓接頭座）
    span_box(anc, (-0.98, -0.56), (-0.59, 0.59), (0.405, 0.4675), "Pack", bevel=0.015)
    for s in (0.42, -0.42):
        anc.cyl((-0.80, s, 0.467), (-0.80, s, 0.474), 0.06, "DarkMetal", n=24)
    anc.box((-0.60, 0.36, 0.440), (0.09, 0.12, 0.07), "HV")
    return p


def drive_unit(e):
    """前後驅動單元：馬達（中空外殼＋定子＋轉子）、減速齒輪箱、逆變器、油泵、油濾，前單元另含熱交換器。"""
    p = Part()
    names = ("Inverter", "Gearbox", "HeatExchanger", "OilPump", "OilFilter", "Rotor", "Stator") if e == 1 else (
        "Inverter", "OilPump", "OilFilter", "Gearbox", "Rotor", "Stator"
    )
    o = pieces(p, *names)
    c = e * (AXLE - 0.04)
    m, z = c - e * 0.13, 0.43
    size = 0.125 if e == 1 else 0.140
    tag(p, m, -0.05, z)
    # 齒輪箱與中空馬達外殼
    gb = o["Gearbox"]
    gb.tube((m, -0.20, z), (m, 0.09, z), size, 0.014, "Alu", n=28)
    for k in range(5):
        gb.tube((m, -0.17 + k * 0.055, z), (m, -0.155 + k * 0.055, z), size + 0.008, 0.012, "Alu", n=28)
    gb.tube((m, -0.225, z), (m, -0.20, z), size * 0.80, size * 0.50, "DarkMetal", n=28)
    prof = [(0, 0.86), (0.12, 1.0), (0.88, 1.0), (1, 0.86)]
    gb.revolve((m, 0.09, z), (0, 0.12, 0), [(t, size * k) for t, k in prof], "Pack", n=28)
    gb.revolve((c, 0.09, R + 0.01), (0, 0.12, 0), [(t, 0.125 * k) for t, k in prof], "Pack", n=28)
    gb.revolve((c - e * 0.07, 0.09, 0.40), (0, 0.12, 0), [(t, 0.12 * k) for t, k in prof], "Pack", n=28)
    for s, d in ((0.21, 0.03), (-0.225, -0.03)):
        gb.cyl((c, s if s > 0 else 0.09, R), (c, s + d, R), 0.036, "DarkMetal")
    # 定子（中空鐵芯＋兩端銅線圈與槽內繞組）
    st = o["Stator"]
    st.tube((m, -0.175, z), (m, 0.065, z), size - 0.018, 0.026, "DarkMetal", n=20)
    st.tube((m, -0.195, z), (m, -0.175, z), size - 0.022, 0.020, "Copper", n=20)
    st.tube((m, 0.065, z), (m, 0.085, z), size - 0.022, 0.020, "Copper", n=20)
    for k in range(12):
        a = 2 * math.pi * k / 12
        rb = size - 0.038
        st.cyl((m + rb * math.cos(a), -0.190, z + rb * math.sin(a)), (m + rb * math.cos(a), 0.080, z + rb * math.sin(a)), 0.006, "Copper", n=6)
    # 轉子（前：鑄鋁鼠籠感應轉子示意；後：鐵芯轉子示意）
    rt = o["Rotor"]
    rt.cyl((m, -0.205, z), (m, 0.095, z), 0.020, "Steel", n=16)
    r_core = size - 0.050
    rt.cyl((m, -0.165, z), (m, 0.055, z), r_core, "Alu" if e == 1 else "DarkMetal", n=24)
    rt.cyl((m, -0.180, z), (m, -0.165, z), r_core - 0.002, "Alu" if e == 1 else "Steel", n=20)
    rt.cyl((m, 0.055, z), (m, 0.070, z), r_core - 0.002, "Alu" if e == 1 else "Steel", n=20)
    if e == 1:
        for k in range(12):
            a = 2 * math.pi * k / 12
            rb = r_core - 0.003
            rt.cyl((m + rb * math.cos(a), -0.178, z + rb * math.sin(a)), (m + rb * math.cos(a), 0.068, z + rb * math.sin(a)), 0.004, "Alu", n=6)
    else:
        for k in range(8):
            a = 2 * math.pi * k / 8
            rb = r_core - 0.004
            rt.box((m + rb * math.cos(a), -0.055, z + rb * math.sin(a)), (0.008, 0.21, 0.022), "Steel", pitch=a, bevel=0)
    # 逆變器
    inv = o["Inverter"]
    inv.box((m - e * 0.02, -0.05, z + size + 0.025), (0.24, 0.28, 0.07), "Pack")
    inv.box((m - e * 0.02, -0.05, z + size + 0.065), (0.20, 0.24, 0.014), "DarkMetal")
    inv.box((m - e * 0.155, -0.05, z + size + 0.015), (0.05, 0.10, 0.05), "HV")
    for ds in (-0.06, 0.0, 0.06):
        span_box(inv, (m - e * 0.04, m + e * 0.02), (-0.05 + ds - 0.012, -0.05 + ds + 0.012), (z + size - 0.015, z + size - 0.005), "Copper", bevel=0)
    # 電動油泵與旋裝式油濾（貼於外殼下方，不超出原包圍盒）
    f_aux = c + e * 0.045
    op = o["OilPump"]
    op.cyl((f_aux, -0.125, 0.282), (f_aux, -0.055, 0.282), 0.030, "DarkMetal", n=16)
    op.cyl((f_aux, -0.055, 0.282), (f_aux, -0.025, 0.282), 0.034, "Alu", n=16)
    span_box(op, (f_aux - 0.022, f_aux + 0.022), (-0.045, -0.020), (0.300, 0.316), "Alu", bevel=0)
    of = o["OilFilter"]
    of.cyl((f_aux, 0.072, 0.280), (f_aux, 0.086, 0.280), 0.033, "Alu", n=16)
    of.cyl((f_aux, 0.005, 0.280), (f_aux, 0.072, 0.280), 0.032, "Black", n=18)
    of.cyl((f_aux, -0.003, 0.280), (f_aux, 0.005, 0.280), 0.028, "DarkMetal", n=12)
    # 前驅動單元熱交換器
    if e == 1:
        hx = o["HeatExchanger"]
        span_box(hx, (1.415, 1.515), (-0.16, 0.02), (0.500, 0.560), "Alu", bevel=0.004)
        for zh in (0.510, 0.522, 0.534, 0.546, 0.556):
            span_box(hx, (1.415, 1.515), (-0.16, 0.02), (zh, zh + 0.003), "DarkMetal", bevel=0)
        hx.cyl((1.44, -0.12, 0.560), (1.44, -0.12, 0.585), 0.011, "Coolant", n=10)
        hx.cyl((1.49, -0.02, 0.560), (1.49, -0.02, 0.585), 0.011, "Coolant", n=10)
    return p


PORT = Vector((-1.875, 0.735, 0.955))


def hv_cable():
    p = Part()
    z = CLEAR + 0.010
    # 電池下方的主線，前後各接到驅動單元
    p.box((0, 0, z), (2.16, 0.060, 0.026), "HV", bevel=0.006)
    p.wire([(1.07, 0, z), (1.12, 0, 0.22), (1.13, -0.05, 0.52), (1.13, -0.05, 0.585)], 0.017, "HV", n=12)
    p.wire([(-1.07, 0, z), (-1.10, 0, 0.22), (-1.11, -0.05, 0.52), (-1.11, -0.05, 0.60)], 0.017, "HV", n=12)
    # 左後充電口 → 電池
    path = [(-0.62, 0.36, 0.475), (-0.70, 0.50, 0.478), (-1.02, 0.645, 0.62), (-1.13, 0.655, 0.93), (-1.30, 0.655, 0.965), (-1.76, 0.66, 0.965)]
    p.wire(path, 0.022, "HV", n=12)
    for q in path[1:-1]:
        p.ball(q, 0.0225, "HV", n=12, m=6)
    p.box(PORT + Vector((0.005, -0.03, 0)), (0.23, 0.14, 0.19), "HV")
    a, b = PORT + Vector((0, 0.03, 0)), PORT + Vector((-0.01, 0.125, 0))
    p.cyl(a, b, 0.062, "Trim", n=28)
    p.cyl(b, b + (b - a) * 0.06, 0.050, "DarkMetal", n=28)
    return p


def spring(p, a, b, r, wire, turns, mat):
    a, b = Vector(a), Vector(b)
    d = (b - a).normalized()
    u = d.cross(Vector((1, 0, 0))).normalized()
    w = d.cross(u)
    n = turns * 14
    p.wire([a.lerp(b, k / n) + (u * math.cos(2 * math.pi * k / 14) + w * math.sin(2 * math.pi * k / 14)) * r for k in range(n + 1)], wire, mat, n=8)


def front_axle():
    p = Part()
    sub, sway, steer, uca, low, knuck, strut = pieces(
        p, "Subframe", "StabilizerBar", "SteeringGear", "UpperControlArm", "LowerLinks", "Knuckle", "StrutAssembly"
    ).values()
    c = AXLE
    sub.box((c - 0.24, 0, 0.225), (0.10, 0.86, 0.06), "DarkMetal")
    sub.box((c + 0.21, 0, 0.225), (0.09, 0.80, 0.06), "DarkMetal")
    for m in (1, -1):
        sub.box((c - 0.01, m * 0.38, 0.225), (0.50, 0.075, 0.07), "DarkMetal")
        hub = (c, m * 0.655, R)
        o_low = low if m == 1 else p
        o_uca = uca if m == 1 else p
        o_knk = knuck if m == 1 else p
        o_str = strut if m == 1 else p
        rod(o_low, (c - 0.20, m * 0.40, 0.235), (c - 0.01, m * 0.655, 0.225), 0.018, "Alu")
        rod(o_low, (c + 0.18, m * 0.40, 0.235), (c + 0.01, m * 0.655, 0.225), 0.018, "Alu")
        rod(o_uca, (c - 0.11, m * 0.50, 0.70), (c, m * 0.635, 0.665), 0.014, "Alu")
        rod(o_uca, (c + 0.12, m * 0.50, 0.70), (c, m * 0.635, 0.665), 0.014, "Alu")
        o_knk.box((c, m * 0.650, 0.44), (0.055, 0.040, 0.46), "Alu")
        o_knk.cyl((c, m * 0.625, R), (c, m * 0.685, R), 0.055, "Alu")
        rod(p, (c + 0.015, m * 0.265, R), hub, 0.016, "Steel")
        rod(o_str, (c, m * 0.575, 0.25), (c, m * 0.575, 0.46), 0.020, "DarkMetal")
        o_str.cyl((c, m * 0.575, 0.44), (c, m * 0.590, 0.64), 0.032, "DarkMetal")
        spring(o_str, (c, m * 0.578, 0.50), (c, m * 0.598, 0.78), 0.058, 0.0085, 6, "Steel")
        o_str.cyl((c, m * 0.598, 0.775), (c, m * 0.60, 0.795), 0.075, "Trim")
        rod(steer, (c - 0.17, m * 0.36, 0.30), (c - 0.12, m * 0.65, 0.33), 0.011, "Steel")
        o_knk.box((c - 0.07, m * 0.650, 0.33), (0.13, 0.025, 0.03), "Alu")
        rod(sway, (c + 0.24, m * 0.58, 0.30), (c + 0.12, m * 0.58, 0.24), 0.008, "Steel", n=8)
    steer.cyl((c - 0.17, -0.36, 0.30), (c - 0.17, 0.36, 0.30), 0.030, "Alu")
    steer.cyl((c - 0.17, -0.22, 0.30), (c - 0.17, 0.02, 0.30), 0.045, "DarkMetal", n=24)
    sway.wire([(c + 0.24, -0.58, 0.30), (c + 0.29, -0.45, 0.29), (c + 0.29, 0.45, 0.29), (c + 0.24, 0.58, 0.30)], 0.012, "DarkMetal", n=10)
    return p


def rear_axle():
    p = Part()
    sub, sway, spr, damp, toe, low, knuck = pieces(
        p, "Subframe", "StabilizerBar", "Spring", "Damper", "ToeLink", "LowerRearLink", "Knuckle"
    ).values()
    c = -AXLE
    sub.box((c + 0.27, 0, 0.240), (0.09, 0.92, 0.06), "DarkMetal")
    sub.box((c - 0.25, 0, 0.240), (0.09, 0.92, 0.06), "DarkMetal")
    # 後防傾桿與連桿（不超出原包圍盒）
    sway.wire([(c - 0.215, -0.56, 0.305), (c - 0.27, -0.46, 0.305), (c - 0.27, 0.46, 0.305), (c - 0.215, 0.56, 0.305)], 0.011, "DarkMetal", n=10)
    for m in (1, -1):
        sway.box((c - 0.27, m * 0.35, 0.290), (0.032, 0.032, 0.036), "Trim")
        rod(sway, (c - 0.215, m * 0.56, 0.305), (c - 0.175, m * 0.56, 0.235), 0.008, "Steel", n=8)
        sub.box((c + 0.01, m * 0.42, 0.245), (0.60, 0.07, 0.07), "DarkMetal")
        sub.box((c + 0.02, m * 0.42, 0.40), (0.40, 0.04, 0.28), "DarkMetal")
        o_low = low if m == 1 else p
        o_knk = knuck if m == 1 else p
        o_spr = spr if m == 1 else p
        o_dmp = damp if m == 1 else p
        o_low.box((c - 0.16, m * 0.545, 0.215), (0.13, 0.27, 0.035), "Alu")
        rod(o_low, (c - 0.16, m * 0.42, 0.22), (c - 0.05, m * 0.66, 0.23), 0.016, "Alu")
        for f, z in ((0.22, 0.24), (0.16, 0.52), (-0.14, 0.52), (0.05, 0.30)):
            o_arm = toe if (m == 1 and f == 0.22) else p
            rod(o_arm, (c + f, m * 0.42, z), (c + f * 0.22, m * 0.655, z * 0.92 + 0.02), 0.014, "Alu")
        o_knk.box((c, m * 0.650, 0.38), (0.075, 0.040, 0.34), "Alu")
        o_knk.cyl((c, m * 0.625, R), (c, m * 0.685, R), 0.055, "Alu")
        rod(p, (c, m * 0.265, R), (c, m * 0.655, R), 0.016, "Steel")
        spring(o_spr, (c - 0.16, m * 0.555, 0.235), (c - 0.16, m * 0.555, 0.50), 0.052, 0.009, 5, "Steel")
        o_spr.cyl((c - 0.16, m * 0.555, 0.50), (c - 0.16, m * 0.555, 0.515), 0.062, "Trim")
        rod(o_dmp, (c + 0.08, m * 0.60, 0.26), (c + 0.06, m * 0.60, 0.52), 0.026, "DarkMetal")
        rod(o_dmp, (c + 0.06, m * 0.60, 0.52), (c + 0.03, m * 0.60, 0.79), 0.014, "Steel")
    return p


def wheel():
    """同側的前後輪。前輪細部掛在 Front 底下，卡鉗直接掛在 Wheel；後輪維持原樣。"""
    p = Part()
    cal_f = p.child("Caliper", (0, 0, 0), (0, 0, 1))
    for name, c, disc in (("Front", AXLE, 0.355 / 2), ("Rear", -AXLE, 0.335 / 2)):
        s = TRACK
        w = p.child(name, (c, s, R), (0, 1, 0))
        half = 0.1275
        prof = [(-half + 0.012, 0.252), (-half, 0.275), (-half + 0.002, 0.318), (-half + 0.022, R - 0.012), (-half + 0.045, R - 0.002), (0, R),
                (half - 0.045, R - 0.002), (half - 0.022, R - 0.012), (half - 0.002, 0.318), (half, 0.275), (half - 0.012, 0.252)]
        face = half - 0.022
        inner = s - 0.055
        if name == "Front":
            tire, rim, hub, rotor = pieces(w, "Tire", "Rim", "Hub", "Rotor").values()
            ring = lambda r, d: [Vector((c + r * math.cos(2 * math.pi * k / 56), s + d, R + r * math.sin(2 * math.pi * k / 56))) for k in range(56)]  # noqa: E731
            # Front 本體保留胎紋溝，維持外緣與 bounds_center 不變
            for g in (-0.050, 0.0, 0.050):
                w.shell([ring(R + 0.0008, g - 0.004), ring(R + 0.0008, g + 0.004)], 0.004, "Trim")
            # 輪胎
            tire.shell([ring(r, d) for d, r in prof], 0.012, "Rubber")
            for g in (-0.050, 0.0, 0.050):
                tire.shell([ring(R + 0.0008, g - 0.004), ring(R + 0.0008, g + 0.004)], 0.004, "Trim")
            # 輪圈
            rim.shell([ring(r, d) for d, r in ((-half + 0.014, 0.254), (-half + 0.03, 0.236), (0.05, 0.228), (half - 0.03, 0.236), (half - 0.012, 0.254))], 0.008, "DarkMetal")
            rim.shell([ring(0.250, face), ring(0.250, face + 0.010)], 0.016, "Alu")
            for k in range(10):
                a = 2 * math.pi * k / 10
                pts = [(0.040, -0.24), (0.040, 0.24), (0.150, 0.13), (0.240, 0.17), (0.240, -0.02), (0.150, -0.04)]
                pts = [(c + r * math.cos(a + d), s + face - (0.022 if r < 0.1 else 0.008 if r < 0.2 else 0.0), R + r * math.sin(a + d)) for r, d in pts]
                rim.plate(pts, 0.018, "Alu" if k % 2 == 0 else "DarkMetal")
            rim.cyl((c, s + face - 0.045, R), (c, s + face - 0.004, R), 0.058, "DarkMetal", n=20)
            for k in range(5):
                a = 2 * math.pi * k / 5
                rim.cyl((c + 0.042 * math.cos(a), s + face - 0.028, R + 0.042 * math.sin(a)),
                        (c + 0.042 * math.cos(a), s + face - 0.007, R + 0.042 * math.sin(a)), 0.009, "Steel", n=8)
            # 碟盤（含通風盤面與中空盤帽）
            rotor.tube((c, inner - 0.013, R), (c, inner + 0.013, R), disc, disc - 0.085, "Steel", n=32)
            rotor.tube((c, inner - 0.013, R), (c, inner + 0.022, R), 0.095, 0.010, "DarkMetal", n=20)
            rotor.tube((c, inner + 0.016, R), (c, inner + 0.022, R), 0.095, 0.030, "DarkMetal", n=20)
            # 輪轂（軸承座、法蘭盤與 5 支輪圈螺栓）
            hub.cyl((c, inner - 0.045, R), (c, inner + 0.010, R), 0.056, "DarkMetal", n=20)
            hub.cyl((c, inner + 0.008, R), (c, inner + 0.020, R), 0.078, "Steel", n=20)
            hub.cyl((c, inner + 0.020, R), (c, inner + 0.030, R), 0.032, "Steel", n=16)
            for k in range(5):
                a = 2 * math.pi * k / 5
                hub.cyl((c + 0.057 * math.cos(a), inner + 0.020, R + 0.057 * math.sin(a)),
                        (c + 0.057 * math.cos(a), inner + 0.043, R + 0.057 * math.sin(a)), 0.006, "Steel", n=6)
        else:
            ring = lambda r, d: [Vector((c + r * math.cos(2 * math.pi * k / 56), s + d, R + r * math.sin(2 * math.pi * k / 56))) for k in range(56)]  # noqa: E731
            w.shell([ring(r, d) for d, r in prof], 0.012, "Rubber")
            for g in (-0.050, 0.0, 0.050):
                w.shell([ring(R + 0.0008, g - 0.004), ring(R + 0.0008, g + 0.004)], 0.004, "Trim")
            w.shell([ring(r, d) for d, r in ((-half + 0.014, 0.254), (-half + 0.03, 0.236), (0.05, 0.228), (half - 0.03, 0.236), (half - 0.012, 0.254))], 0.008, "DarkMetal")
            w.shell([ring(0.250, face), ring(0.250, face + 0.010)], 0.016, "Alu")
            for k in range(10):
                a = 2 * math.pi * k / 10
                pts = [(0.040, -0.24), (0.040, 0.24), (0.150, 0.13), (0.240, 0.17), (0.240, -0.02), (0.150, -0.04)]
                pts = [(c + r * math.cos(a + d), s + face - (0.022 if r < 0.1 else 0.008 if r < 0.2 else 0.0), R + r * math.sin(a + d)) for r, d in pts]
                w.plate(pts, 0.018, "Alu" if k % 2 == 0 else "DarkMetal")
            w.cyl((c, s + face - 0.045, R), (c, s + face - 0.004, R), 0.058, "DarkMetal", n=28)
            w.tube((c, inner - 0.013, R), (c, inner + 0.013, R), disc, disc - 0.085, "Steel", n=48)
            w.cyl((c, inner - 0.015, R), (c, inner + 0.030, R), 0.086, "DarkMetal", n=28)
        # 卡鉗：前輪在後方（掛在 Caliper 細部）、後輪在前方（留在本體）
        e = -1 if name == "Front" else 1
        a0 = 0.0 if e == 1 else math.pi
        grid = []
        for k in range(9):
            a = a0 + (k / 8 - 0.5) * 0.85
            grid.append([Vector((c + r * math.cos(a), inner + d, R + r * math.sin(a))) for r, d in ((disc - 0.055, -0.045), (disc + 0.022, -0.045), (disc + 0.022, 0.034), (disc - 0.055, 0.034), (disc - 0.055, 0.017), (disc + 0.008, 0.017), (disc + 0.008, -0.017), (disc - 0.055, -0.017))])
        cal = cal_f if name == "Front" else p
        cal.loft(grid, "Alu")
        if name == "Front":
            for ds in (-0.021, 0.013):
                span_box(cal, (c - 0.180, c - 0.120), (inner + ds, inner + ds + 0.008), (R - 0.055, R + 0.055), "DarkMetal", bevel=0)
    return p


def build():
    return {
        "BodyShell": body_shell(), "Hood": hood(), "FrontFascia": front_fascia(), "Fender": fender(),
        "FrontDoor": front_door(), "RearDoor": rear_door(), "RoofGlass": roof_glass(), "Liftgate": liftgate(),
        "RearFascia": rear_fascia(), "Frunk": frunk(), "HeatPump": heat_pump(), "Radiator": radiator(),
        "LowVoltageBattery": low_voltage_battery(), "Dashboard": dashboard(), "CenterConsole": center_console(),
        "FrontSeat": front_seat(), "RearSeat": rear_seat(), "HvBattery": hv_battery(), "FrontDrive": drive_unit(1),
        "RearDrive": drive_unit(-1), "HvCable": hv_cable(), "FrontAxle": front_axle(), "RearAxle": rear_axle(), "Wheel": wheel(),
    }


run(build)

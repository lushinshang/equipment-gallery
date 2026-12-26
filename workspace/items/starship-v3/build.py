"""SpaceX 星艦 V3 的分解圖模型。執行：./make.sh starship-v3

座標 (f, s, z)：f = 前方、s = 左側、z = 向上，單位公尺。成對零件只做左側（s > 0）。
原點在推進器軸心、外圈引擎噴口的高度。前方是貼隔熱瓦的向風面，後方是發射塔。
高度、直徑依 SpaceX 與百科；細部位置參考 spacecraft-models 的非官方尺寸整理（照片估算）；
發射塔、發射台、儲槽分界與內部是示意。
方位角 az：0 度朝前，90 度朝左，180 度朝發射塔。
"""
import math
import sys

from mathutils import Vector

sys.path.insert(0, "/workspace/scripts")
from modelkit import PALETTE, Part, circle, run  # noqa: E402

PALETTE.update({
    "Hull": ("#b9bdc1", 0.30, 0.80, 0.0),
    "HullB": ("#b3b7bb", 0.32, 0.80, 0.0),
    "Weld": ("#8b9196", 0.45, 0.70, 0.0),
    "TankIn": ("#8f979d", 0.55, 0.45, 0.0),
    "TileA": ("#1c1e21", 0.80, 0.05, 0.0),
    "TileB": ("#25282b", 0.78, 0.05, 0.0),
    "TileC": ("#2e3135", 0.76, 0.05, 0.0),
    "Aft": ("#2b2e31", 0.60, 0.30, 0.0),
    "Chine": ("#5b6167", 0.42, 0.65, 0.0),
    "Fin": ("#565b60", 0.45, 0.70, 0.0),
    "Bell": ("#84796d", 0.35, 0.85, 0.0),
    "BellIn": ("#3b3430", 0.60, 0.50, 0.0),
    "Methane": ("#4f86b3", 0.45, 0.25, 0.0),
    "Oxygen": ("#9cc3d8", 0.45, 0.20, 0.0),
    "TowerSteel": ("#6d757c", 0.55, 0.45, 0.0),
    "TowerDark": ("#474d53", 0.60, 0.40, 0.0),
    "Concrete": ("#a7a49b", 0.90, 0.00, 0.0),
    "Pad": ("#8a9196", 0.50, 0.55, 0.0),
})

# ---------------------------------------------------------------- 公開尺寸
R = 4.5                                # 直徑 9 公尺
BOOSTER, SHIP = 72.3, 52.1             # 推進器與上段的高度
S0 = BOOSTER                           # 上段底緣在全箭的高度
# ---------------------------------------------------------------- 照片估算（非官方整理）
NOSE_Z, STEP = 38.4, 39.5              # 鼻錐起點、瓦片變寬的高度（從上段底緣算）
SKIRT, WALL = 2.75, 68.3               # 推進器尾段底緣、槽壁頂端
FIN_Z = 64.0                           # 格柵翼中心
# ---------------------------------------------------------------- 示意
SHIP_SPLIT, BAY_Z = 21.5, 32.9         # 上段兩槽分界、酬載艙底
BOOST_SPLIT = 50.0                     # 推進器兩槽分界
GROUND, ROOF = -20.0, 126.0            # 地面、塔頂
TOWER_F, TOWER_W = -17.0, 11.0         # 塔中心、塔寬
FACE = TOWER_F + TOWER_W / 2           # 塔的正面
T = 0.10                               # 外殼厚度（示意）
RING = 1.83                            # 鋼環高度


def at(az, r, z):
    a = math.radians(az)
    return Vector((r * math.cos(a), r * math.sin(a), z))


def out(az):
    return at(az, 1, 0)


def nose_r(z):
    """鼻錐在高度 z（從上段底緣算）的半徑：切線尖拱，尖端修圓。"""
    length, left = SHIP - NOSE_Z + .6, max(SHIP - z, 0)
    rho = (R * R + length * length) / (2 * R)
    x = min(max(z - NOSE_Z, 0), length)
    return min(math.sqrt(rho * rho - x * x) - (rho - R), math.sqrt(2 * 1.15 * left - left * left) if left < 1.15 else R)


def hull(p, z0, z1, n=56, r=R):
    """一圈圈鋼環疊成的外殼，環與環之間有焊道。"""
    count = max(1, round((z1 - z0) / RING))
    h = (z1 - z0) / count
    for i in range(count):
        a, b = z0 + i * h, z0 + (i + 1) * h
        p.shell([circle((0, 0, a), (0, 0, 1), r, n), circle((0, 0, b), (0, 0, 1), r, n)], T, "Hull" if i % 2 else "HullB", "TankIn")
        if i:
            p.shell([circle((0, 0, a - .025), (0, 0, 1), r + .012, n), circle((0, 0, a + .025), (0, 0, 1), r + .012, n)], .05, "Weld")


def dome(p, z, height, mat, r=R - T, n=40):
    """圓頂隔板：height 為正向上凸，為負向下凸。"""
    rings = [circle((0, 0, z + height * math.sin(a)), (0, 0, 1), max(r * math.cos(a), .05), n) for a in [math.radians(d) for d in (0, 15, 30, 45, 60, 75, 88)]]
    p.shell(rings, .06, mat)


def patch(p, a0, a1, zs, radius, thick, mats, step=5.0):
    """貼在外殼上的弧面板，a0 到 a1 度；radius(z) 是外表面半徑。"""
    k = max(1, round((a1 - a0) / step))
    azs = [a0 + (a1 - a0) * i / k for i in range(k + 1)]
    outer = [[at(a, radius(z), z) for a in azs] for z in zs]
    inner = [[at(a, max(radius(z) - thick, .01), z) for a in azs] for z in zs]
    pts = [v for row in outer + inner for v in row]
    w, m = k + 1, len(zs)
    faces, cols = [], []
    for j in range(m - 1):
        for i in range(k):
            q = j * w + i
            faces.append([q, q + 1, q + w + 1, q + w]); cols.append(mats[((i * 73856093) ^ (j * 19349663)) // 7 % len(mats)])
            q += m * w
            faces.append([q, q + w, q + w + 1, q + 1]); cols.append(mats[0])
    for i in range(k):
        for row in (0, m - 1):
            q = row * w + i
            faces.append([q, q + 1, q + 1 + m * w, q + m * w]); cols.append(mats[0])
    for j in range(m - 1):
        for col in (0, k):
            q = j * w + col
            faces.append([q, q + w, q + w + m * w, q + m * w]); cols.append(mats[0])
    p.solid(pts, faces, cols)


def raceway(p, az, z0, z1, width=.5, high=.22, r=R):
    c = at(az, r + high / 2 - .03, (z0 + z1) / 2)
    p.box(c, (high, width, z1 - z0), "Chine", yaw=math.radians(az), bevel=.05)


def drogue(p, az, z):
    """對接接頭：朝正後方伸出的承接錐。"""
    root = at(az, R - .1, z)
    end = Vector((-(R + .12), root.y, z))
    p.tube(root, end, .40, .06, "Weld", 20)
    p.tube(end + Vector((.12, 0, 0)), end + Vector((-.01, 0, 0)), .33, .18, "Aft", 20)


def engine(p, f, s, z, h, r, mat="Bell"):
    """Raptor 外觀：噴口與上方機組，不含內部構造。z 是噴口高度，h 是全高，r 是噴口半徑。"""
    c = lambda t: (f, s, z + h * t)  # noqa: E731
    bell = [(0, r), (.12, r * .93), (.28, r * .74), (.42, r * .47), (.50, r * .26)]
    p.shell([circle(c(t), (0, 0, 1), q, 18) for t, q in bell], .035, mat, "BellIn")
    p.cyl(c(.49), c(.62), r * .30, "Steel", n=12)
    k = min(r, .66)
    p.cyl(c(.60), c(.97), k * .52, "Steel", n=12)
    for d in (-1, 1):
        x, y = f + d * k * .50, s + d * k * .18
        p.cyl((x, y, z + h * .56), (x, y, z + h * .90), k * .24, "HullB", n=10)
        p.wire([(x, y, z + h * .60), (f + d * r * .52, s, z + h * .40)], .04, "Weld")
    p.cyl(c(.95), c(1), k * .66, "DarkMetal", n=12)


# ================================================================ 上段
def ship(parts):
    z = lambda v: S0 + v  # noqa: E731

    nose = parts["NoseCone"] = Part()
    zs = [NOSE_Z, STEP, 41, 42.5, 44, 45.5, 47, 48.5, 49.7, 50.7, 51.4, 51.85]
    for i, (a, b) in enumerate(zip(zs, zs[1:])):
        nose.shell([circle((0, 0, z(v)), (0, 0, 1), nose_r(v), 56) for v in (a, b)], T, "Hull" if i % 2 else "HullB", "TankIn")
    tile = lambda v: nose_r(v - S0) + .06  # noqa: E731
    patch(nose, -105, 105, [z(NOSE_Z), z(STEP)], tile, .10, ["TileA", "TileB", "TileC"])
    rows = [z(STEP + (49.4 - STEP) * i / 11) for i in range(12)]
    patch(nose, -128, 128, rows, tile, .10, ["TileA", "TileB", "TileC"], 6)
    tip = [49.4, 50.2, 50.8, 51.2, 51.5, 51.75, 51.92, 52.03]
    nose.loft([circle((0, 0, z(v)), (0, 0, 1), max(nose_r(v) + .06, .16), 40) for v in tip] + [circle((0, 0, z(SHIP)), (0, 0, 1), .05, 40)], "TileB")

    head = parts["HeaderTanks"] = Part()
    head.revolve((0, 0, z(47.6)), (0, 0, 3.0), [(0, .3), (.08, 1.0), (.25, 1.45), (.5, 1.42), (.75, 1.05), (.94, .55), (1, .2)], "Oxygen", 32)
    head.revolve((0, 0, z(43.6)), (0, 0, 3.7), [(0, .3), (.08, 1.1), (.25, 1.75), (.6, 1.8), (.85, 1.5), (.97, .9), (1, .4)], "Methane", 32)
    head.cyl((0, 0, z(46.9)), (0, 0, z(47.9)), .35, "Weld")
    head.wire([(.0, 1.2, z(44)), (0, 1.9, z(42.2))], .10, "Weld", 8)

    bay = parts["PayloadBay"] = Part()
    hull(bay, z(BAY_Z), z(NOSE_Z))
    patch(bay, 124, 236, [z(35.3), z(36.2)], lambda v: R + .035, .06, ["Aft"], 4)          # 艙門
    patch(bay, 122.5, 237.5, [z(35.14), z(35.24)], lambda v: R + .03, .05, ["Weld"], 4)
    patch(bay, 122.5, 237.5, [z(36.26), z(36.36)], lambda v: R + .03, .05, ["Weld"], 4)
    for a in range(120, 241, 6):
        if abs(a - 140) > 6 and abs(a - 220) > 6:
            patch(bay, a, a + 1.6, [z(33.1), z(33.9)], lambda v: R + .025, .05, ["Aft"], 2)  # 通氣孔
    for a in (140, 220):
        drogue(bay, a, z(34.45))

    pez = parts["PezDispenser"] = Part()
    for x in (-2.5, 2.5):
        for y in (-2.6, 2.6):
            pez.box((x, y, z(38.1)), (.22, .22, 6.2), "DarkMetal")
    for h in (35.1, 38.1, 41.1):
        for y in (-2.6, 2.6):
            pez.box((0, y, z(h)), (5.0, .18, .18), "DarkMetal")
        for x in (-2.5, 2.5):
            pez.box((x, 0, z(h)), (.18, 5.2, .18), "DarkMetal")
    for i in range(12):
        pez.box((0, 0, z(35.65 + i * .44)), (4.5, 4.7, .20), "White" if i % 2 else "PaintLight", bevel=.03)

    # 前襟翼：鉸鏈沿鼻錐表面，翼面再往背風側轉 14 度
    fwd = parts["ForwardFlap"] = Part()
    a, b = at(98, nose_r(43.3) + .12, z(43.3)), at(98, nose_r(48.6) + .12, z(48.6))
    d = out(112)
    lowtip, toptip = a + d * 3.7 + Vector((0, 0, -.9)), a + d * 3.7 + Vector((0, 0, 1.1))
    normal = (b - a).cross(d).normalized()
    if normal.x < 0:
        normal = -normal                                                                    # 朝向風面
    quad = [a, lowtip, toptip, b]
    fwd.plate([v + normal * .10 for v in quad], .16, "TileB", normal)
    fwd.plate([v - normal * .06 for v in quad], .16, "Hull", normal)
    fwd.cyl(a - (b - a) * .03, b + (b - a) * .02, .34, "TileA", r1=.24, n=16)
    fwd.hinge(a, b - a)

    pin = parts["ShipCatchPin"] = Part()
    y0, y1 = nose_r(39.5) - .05, nose_r(39.5) + .50
    pin.solid([(-.75, y0, z(39.0)), (.75, y0, z(39.0)), (.28, y1, z(39.0)), (-.28, y1, z(39.0)),
               (-.5, y0, z(39.95)), (.5, y0, z(39.95)), (.28, y1, z(39.2)), (-.28, y1, z(39.2))],
              [[0, 1, 2, 3], [4, 7, 6, 5], [0, 4, 5, 1], [1, 5, 6, 2], [2, 6, 7, 3], [3, 7, 4, 0]], "TileC")
    pin.box((0, y1 - .16, z(38.95)), (.34, .30, .12), "Steel")
    # 夾取點本身只有半公尺，連同周圍一塊外殼一起拆，才看得到、點得到
    patch(pin, 69, 111, [z(v) for v in (38.5, 39.5, 40.5, 41.5)], lambda v: nose_r(v - S0) + .10, .16, ["TileC", "TileB"], 7)

    shield = parts["HeatShield"] = Part()
    n = 44
    patch(shield, -105, 105, [z(.05 + (NOSE_Z - .07) * i / n) for i in range(n + 1)], lambda v: R + .07, .06, ["TileA", "TileB", "TileC", "TileB"], 10.5)

    ch4 = parts["ShipMethaneTank"] = Part()
    hull(ch4, z(SHIP_SPLIT), z(BAY_Z))
    dome(ch4, z(BAY_Z - .1), 2.0, "TankIn")
    for q in (165, 195):
        raceway(ch4, q, z(SHIP_SPLIT + .05), z(BAY_Z - .05))

    lox = parts["ShipOxygenTank"] = Part()
    hull(lox, z(0), z(SHIP_SPLIT))
    dome(lox, z(SHIP_SPLIT - .1), 2.0, "TankIn")
    dome(lox, z(7.2), -1.7, "TankIn")
    for q in (165, 195):
        raceway(lox, q, z(3.2), z(SHIP_SPLIT - .05))
        patch(lox, q - 4, q + 4, [z(2.0), z(3.1)], lambda v: R + .22, .3, ["Aft"], 4)
    for q in (152, 208):
        drogue(lox, q, z(2.55))
    lox.box((-(R + .04), 0, z(2.5)), (.20, 1.5, 1.1), "Aft")                                # 加注接頭
    for y in (-.38, .38):
        lox.cyl((-(R + .1), y, z(2.5)), (-(R + .20), y, z(2.5)), .22, "Copper", n=16)

    aft = parts["AftFlap"] = Part()
    body = [(R + .3, 15.0), (R + .3, .9), (8.5, .9), (8.5, 8.6)]
    aft.plate([(.09, y, z(h)) for y, h in body], .18, "TileB", (1, 0, 0))
    aft.plate([(-.09, y, z(h)) for y, h in body], .18, "Hull", (1, 0, 0))
    aft.revolve((0, R + .28, z(.7)), (0, 0, 14.9), [(0, .46), (.92, .46), (.98, .30), (1, .08)], "TileA", 18)
    aft.hinge((0, R + .28, z(.9)), (0, 0, 1))

    eng = parts["ShipEngines"] = Part()
    for q in (60, 180, 300):
        engine(eng, *at(q, .98, 0).xy, z(.9), 2.9, .65)
    for q in (0, 120, 240):
        engine(eng, *at(q, 2.95, 0).xy, z(.25), 4.4, 1.15, "Copper")
    eng.revolve((0, 0, z(3.75)), (0, 0, .35), [(0, 1.7), (1, 2.0)], "DarkMetal", 32)
    for q in (0, 120, 240):
        eng.box(at(q, 2.4, z(4.6)), (1.9, .5, .25), "DarkMetal", yaw=math.radians(q))
    eng.revolve((0, 0, z(4.05)), (0, 0, .8), [(0, 1.7), (1, 1.5)], "Weld", 32)


# ================================================================ 推進器
def booster(parts):
    truss = parts["HotStage"] = Part()
    r = R - .12
    truss.shell([circle((0, 0, h), (0, 0, 1), R, 60) for h in (71.86, BOOSTER)], .35, "Hull")
    truss.shell([circle((0, 0, h), (0, 0, 1), R + .03, 60) for h in (WALL, WALL + .22)], .25, "Weld")
    for k in range(20):
        a = k * 18
        truss.box(at(a, r, WALL + .42), (.26, .34, .55), "DarkMetal", yaw=math.radians(a))
        for d in (-1, 1):
            truss.cyl(at(a, r, WALL + .55), at(a + d * 6.8, r, 71.9), .11, "Steel", n=8)

    fins = parts["GridFins"] = Part()
    for name, az in (("Rudder", 0), ("Left", 90), ("Right", 270)):
        u, v = out(az), out(az + 90)
        fins.revolve(at(az, R - .05, FIN_Z), u * .5, [(0, .85), (.7, .75), (1, .5)], "Weld", 24)
        fin = fins.child(name, at(az, R, FIN_Z), u)
        r0, r1, half, deep = R + .95, R + 4.2, 1.6, .5
        p = lambda x, y, h=0: at(az, 0, FIN_Z + h) + u * x + v * y  # noqa: E731
        fin.cyl(p(R + .35, 0), p(r0 + .1, 0), .34, "Fin", n=14)
        fin.plate([p(r0 - .35, -.45), p(r0 - .35, .45), p(r0 + .12, half), p(r0 + .12, -half)], deep, "Fin", (0, 0, 1))
        edge = [p(r0, -half), p(r1 - .5, -half), p(r1, -half + .5), p(r1, half - .5), p(r1 - .5, half), p(r0, half)]
        for i in range(5):
            m, w = (edge[i] + edge[i + 1]) / 2, edge[i + 1] - edge[i]
            fin.box(m, (w.length + .08, .09, deep), "Fin", yaw=math.atan2(w.y, w.x), bevel=0)
        # 斜格：兩組對角薄板，裁到外框內
        width, length = 2 * half, r1 - r0
        for sign in (1, -1):
            for i in range(-6, 13):
                c = i * .55
                pts = []
                for x in (0, length):
                    y = (x - c) * sign
                    pts.append((x, y))
                lo, hi = 0.0, 1.0
                (x0, y0), (x1, y1) = pts
                y0 += -half * sign
                y1 += -half * sign
                for value, delta in ((y0, y1 - y0),):
                    ta, tb = (-half - value) / delta, (half - value) / delta
                    lo, hi = max(lo, min(ta, tb)), min(hi, max(ta, tb))
                if hi - lo < .06:
                    continue
                q0 = p(r0 + (x0 + (x1 - x0) * lo), y0 + (y1 - y0) * lo)
                q1 = p(r0 + (x0 + (x1 - x0) * hi), y0 + (y1 - y0) * hi)
                w = q1 - q0
                fin.box((q0 + q1) / 2, (w.length, .05, deep * .92), "Fin", yaw=math.atan2(w.y, w.x), bevel=0)
        if name != "Rudder":                                                                # 夾取點
            fins.box(p(R + .55, 0, -.70), (.5, .7, .22), "Steel", yaw=math.radians(az))
            fins.box(p(R + .30, 0, -.48), (.5, .4, .5), "Weld", yaw=math.radians(az))

    ch4 = parts["BoosterMethaneTank"] = Part()
    hull(ch4, BOOST_SPLIT, WALL)
    dome(ch4, WALL - .05, 2.9, "HullB")
    raceway(ch4, 180, BOOST_SPLIT + .05, 67.6, .75, .32)

    lox = parts["BoosterOxygenTank"] = Part()
    hull(lox, 5.0, BOOST_SPLIT)
    dome(lox, BOOST_SPLIT - .1, 2.0, "TankIn")
    lox.shell([circle((0, 0, h), (0, 0, 1), R, 56) for h in (SKIRT, 5.0)], T, "Aft")
    lox.revolve((0, 0, SKIRT + .02), (0, 0, .35), [(0, R - T), (1, R - T)], "Aft", 48)        # 推力板
    raceway(lox, 180, 37.0, BOOST_SPLIT - .05, .75, .32)
    for h, w in ((3.53, .07), (3.9, .04), (4.43, .05), (4.68, .05), (4.91, .06)):
        lox.shell([circle((0, 0, h + d * w), (0, 0, 1), R + .10, 56) for d in (-1, 1)], .11, "Weld")
    for k in range(40):
        lox.box(at(k * 9, R + .08, 4.16), (.18, .24, .42), "DarkMetal", yaw=math.radians(k * 9), bevel=0)

    pipe = parts["TransferTube"] = Part()
    pipe.tube((0, 0, 6.0), (0, 0, 52.6), 1.5, .08, "Methane", 36)
    pipe.revolve((0, 0, 3.3), (0, 0, 2.8), [(0, 2.4), (.35, 2.3), (.8, 1.62), (1, 1.5)], "Methane", 36)
    for h in range(10, 52, 6):
        pipe.shell([circle((0, 0, h + d), (0, 0, 1), 1.56, 36) for d in (-.08, .08)], .08, "Weld")

    chines = parts["Chines"] = Part()
    for az, top in ((160, 36.8), (200, 36.8), (59, 28.8), (301, 28.8)):
        u, v = out(az), out(az + 90)

        def ring(h, depth, half):
            base = Vector((0, 0, h))
            return [base + u * (R - .12) - v * half, base + u * (R + depth) - v * half * .72,
                    base + u * (R + depth) + v * half * .72, base + u * (R - .12) + v * half]
        chines.loft([ring(5.0, .12, .72), ring(6.3, 1.35, .72), ring(top - 1.9, 1.35, .72), ring(top, .06, .72)], "Chine", .03)
        for h in range(9, int(top) - 2, 5):
            chines.box(at(az, R + 1.36, h), (.05, 1.0, .10), "Weld", yaw=math.radians(az), bevel=0)

    inner = parts["InnerEngines"] = Part()
    for az in (0, 108, 252):
        engine(inner, *at(az, 1.1, 0).xy, -.5, 2.95, .65)
    for k in range(10):
        engine(inner, *at(18 + 36 * k, 2.5, 0).xy, -.2, 2.9, .65)
    inner.revolve((0, 0, 2.42), (0, 0, .28), [(0, 3.0), (1, 3.1)], "DarkMetal", 40)

    outer = parts["OuterEngines"] = Part()
    for k in range(20):
        engine(outer, *at(9 + 18 * k, 4.35, 0).xy, 0, 2.8, .65)
    outer.shell([circle((0, 0, h), (0, 0, 1), 4.65, 60) for h in (2.62, 2.82)], .7, "DarkMetal")


# ================================================================ 地面設備（示意）
def beam(p, a, b, w, mat):
    p.cyl(a, b, w * .6, mat, n=4)


def ground(parts):
    tower = parts["Tower"] = Part()
    h = TOWER_W / 2 - .5
    cols = [(TOWER_F + i * h, j * h) for i, j in ((1, 1), (1, -1), (-1, -1), (-1, 1))]
    tower.box((TOWER_F, 0, GROUND + 7), (TOWER_W + 1.0, TOWER_W + 1.0, 14), "Concrete", bevel=.2)
    for x, y in cols:
        tower.box((x, y, (GROUND + 14 + ROOF - 4) / 2), (1.0, 1.0, ROOF - 4 - GROUND - 14), "TowerSteel", bevel=.08)
    levels = [GROUND + 14 + (ROOF - 4 - GROUND - 14) * i / 11 for i in range(12)]
    for i, z in enumerate(levels):
        for (a, b), (c, d) in zip(cols, cols[1:] + cols[:1]):
            m = Vector(((a + c) / 2, (b + d) / 2, z))
            tower.box(m, (abs(a - c) or .7, abs(b - d) or .7, .7), "TowerSteel", bevel=.05)
            if i < 11:
                z2 = levels[i + 1]
                beam(tower, (a, b, z), (c, d, z2) if i % 2 else (c, d, z2), .55, "TowerDark")
                beam(tower, (c, d, z), (a, b, z2), .55, "TowerDark")
        tower.box((TOWER_F - 1, 0, z + .1), (TOWER_W - 3.5, TOWER_W - 1.6, .25), "TowerDark", bevel=0)
    tower.box((TOWER_F - 2.6, 2.6, (GROUND + ROOF) / 2 + 5), (2.6, 2.6, ROOF - GROUND - 22), "TowerDark", bevel=.05)   # 電梯井
    tower.box((TOWER_F, 0, ROOF - 2.2), (TOWER_W + .8, TOWER_W + .8, 3.6), "TowerSteel", bevel=.15)
    tower.box((TOWER_F, 0, ROOF - .2), (TOWER_W + 1.4, TOWER_W + 1.4, .4), "TowerDark", bevel=.05)
    for y in (-h, h):
        tower.box((FACE + .05, y, (GROUND + 16 + ROOF - 6) / 2), (.30, .5, ROOF - GROUND - 22), "Steel", bevel=.04)      # 滑軌

    arms = parts["Chopsticks"] = Part()
    f0, top = FACE + .25, 62.5
    for y in (-h, h):
        arms.box((f0 + .45, y, 58.5), (.9, 1.3, 9.0), "TowerDark", bevel=.08)
    for z in (55.0, 62.0):
        arms.box((f0 + .45, 0, z), (.8, 2 * h, .9), "TowerDark", bevel=.08)
    beam(arms, (f0 + .45, -h, 55.4), (f0 + .45, h, 61.6), .5, "TowerDark")
    beam(arms, (f0 + .45, h, 55.4), (f0 + .45, -h, 61.6), .5, "TowerDark")
    for name, d in (("Left", 1), ("Right", -1)):
        pivot = Vector((f0 + 1.2, d * (h + .15), 58.5))
        arm = arms.child(name, pivot, (0, 0, d))                                            # 正角度向外張開
        end = 5.0
        arm.cyl((pivot.x, pivot.y, 55), (pivot.x, pivot.y, 62), .55, "TowerSteel", n=16)
        y = d * 5.45
        for zz, w in ((top - .35, .7), (57.0, .6)):
            arm.box(((pivot.x + end) / 2, y, zz), (end - pivot.x, .9, w), "TowerSteel", bevel=.06)
        n = 6
        for i in range(n + 1):
            x = pivot.x + .3 + (end - pivot.x - .5) * i / n
            arm.box((x, y, 59.6), (.35, .7, 5.0), "TowerSteel", bevel=.03)
            if i < n:
                x2 = pivot.x + .3 + (end - pivot.x - .5) * (i + 1) / n
                beam(arm, (x, y, 57.2), (x2, y, 61.9), .38, "TowerDark")
        arm.box((-1, y - d * .1, top + .06), (9.0, .55, .16), "Steel", bevel=0)             # 承接軌

    sqd = parts["ShipQdArm"] = Part()
    z = S0 + 2.5
    pivot = Vector((FACE + .6, 3.6, z))
    sqd.cyl((pivot.x, pivot.y, z - 3), (pivot.x, pivot.y, z + 3), .5, "TowerSteel", n=16)
    a0, a1 = Vector((pivot.x, 3.2, z)), Vector((-(R + 1.4), .6, z))
    for dz in (-2.3, 2.3):
        for dy in (-.8, .8):
            beam(sqd, a0 + Vector((0, dy * .4, dz)), a1 + Vector((0, dy, dz * .7)), .8, "TowerSteel")
    for t in (.15, .4, .65, .9):
        m = a0.lerp(a1, t)
        q = 2.3 * (1 - .3 * t)
        beam(sqd, m + Vector((0, 0, -q)), m + Vector((0, 0, q)), .6, "TowerDark")
    sqd.box((-(R + 1.1), 0, z), (1.3, 2.6, 3.6), "TowerDark", bevel=.10)
    sqd.box((-(R + .32), 0, z), (.36, 1.3, .9), "Copper", bevel=.03)
    sqd.hinge(pivot, (0, 0, 1))

    mount = parts["LaunchMount"] = Part()
    k, half, hole = 48, 9.6, 5.5

    def square(az, r):
        a = math.radians(az)
        return r / max(abs(math.cos(a)), abs(math.sin(a)))
    azs = [i * 360 / k for i in range(k)]
    lo, hi = -4.0, 2.1
    pts = [at(a, square(a, half), hh) for hh in (lo, hi) for a in azs] + [at(a, hole, hh) for hh in (lo, hi) for a in azs]
    faces = []
    for i in range(k):
        j = (i + 1) % k
        faces += [[i, j, k + j, k + i], [2 * k + j, 2 * k + i, 3 * k + i, 3 * k + j], [k + i, k + j, 3 * k + j, 3 * k + i], [j, i, 2 * k + i, 2 * k + j]]
    mount.solid(pts, faces, "Pad")
    for i in range(20):                                                                     # 固定臂
        a = 9 + 18 * i
        mount.box(at(a, 5.80, 2.28), (1.3, .5, .62), "TowerDark", yaw=math.radians(a), bevel=.05)
    for x in (-1, 1):
        mount.box((x * 8.3, 0, (GROUND + lo) / 2), (2.6, 2 * half, lo - GROUND), "Concrete", bevel=.15)
        mount.box((x * 9.7, 0, -1), (.3, 14, 3.6), "TowerDark", bevel=.05)
    mount.box((0, 0, GROUND + .3), (14.2, 2 * half, .6), "Pad", bevel=0)
    mount.solid([(-7, -5.5, GROUND + .6), (7, -5.5, GROUND + .6), (7, 5.5, GROUND + .6), (-7, 5.5, GROUND + .6), (-7, 0, GROUND + 9), (7, 0, GROUND + 9)],
                [[0, 1, 2, 3], [0, 4, 5, 1], [2, 5, 4, 3], [1, 5, 2], [0, 3, 4]], "Steel")   # 導焰器
    for y in (-3.4, 3.4):                                                                   # 推進器加注接頭護罩
        mount.box((7.9, y, 3.3), (2.6, 2.4, 2.6), "Pad", bevel=.15)


def build():
    parts = {}
    ship(parts)
    booster(parts)
    ground(parts)
    return parts


run(build)

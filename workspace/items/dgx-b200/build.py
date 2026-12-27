"""NVIDIA DGX B200 的分解圖模型。執行：./make.sh dgx-b200

座標 (f, s, z)：f = 前方、s = 左側、z = 向上，單位公尺。原點在機身前後與左右的中心、底面。
外形尺寸依使用手冊（高 0.444、寬 0.4823、深 0.8971）。內部位置依手冊的正面、背面與托盤圖估算比例，為示意。
"""
import math
import random
import sys

sys.path.insert(0, "/workspace/scripts")
from modelkit import PALETTE, Part, run  # noqa: E402

PALETTE.update({
    "Champagne": ("#a99c7c", 0.42, 0.55, 0.0),
    "Foam": ("#8d7950", 0.50, 0.65, 0.0),
    "FoamHi": ("#c0ab7c", 0.40, 0.70, 0.0),
    "Sheet": ("#b9bdc0", 0.45, 0.45, 0.0),
    "SheetDark": ("#7d8388", 0.50, 0.40, 0.0),
    "Pcb": ("#2f6b34", 0.60, 0.05, 0.0),
    "PcbDark": ("#214c2a", 0.60, 0.05, 0.0),
    "Case": ("#8f9498", 0.48, 0.45, 0.0),
    "Graphite": ("#3b4046", 0.42, 0.45, 0.0),
    "Alu": ("#c9cccd", 0.38, 0.60, 0.0),
    "Gold": ("#c9a24a", 0.35, 0.85, 0.0),
    "Cable": ("#6fb3c4", 0.55, 0.00, 0.0),
    "Plastic": ("#24272a", 0.60, 0.05, 0.0),
    "Smoke": ("#4a5157", 0.50, 0.05, 0.0),
    "PortBlue": ("#3c4fa8", 0.55, 0.05, 0.0),
})

W, H = 0.4823, 0.444            # 全寬（含固定耳）、全高
FRONT, REAR = 0.44855, -0.44855
BODY = 0.222                    # 機箱半寬
BEZEL_F = 0.420                 # 前飾板背面
FAN_F, FAN_R = 0.415, 0.300     # 風扇模組前後緣
MID_F = 0.284                   # 中介背板
TRAY_F = 0.270                  # 兩個托盤的前緣
PSU_TOP, BOARD_TOP = 0.046, 0.139  # 背面三層的分界：電源／主機板托盤／GPU 托盤
GPU_BOARD_Z = 0.163
MB_Z = 0.056
GPU_F = (0.079, -0.198)         # 前後兩排 GPU 的中心
GPU_S = (-0.132, -0.044, 0.044, 0.132)
SW_F, SW_S = -0.062, (0.075, -0.075)
SIDE = (0.123, -0.139)          # 背面左、右兩組插槽的中心


def span_box(p, f, s, z, mat, **kw):
    """用範圍（而不是中心）做方塊。"""
    p.box([(a + b) / 2 for a, b in (f, s, z)], [abs(b - a) for a, b in (f, s, z)], mat, **kw)


def fins(p, f, s, z, n, mat, along="s", t=0.0011):
    """一排散熱鰭片，沿 along 方向排列。"""
    lo, hi = s if along == "s" else f
    for i in range(n):
        c = lo + (hi - lo) * (i + 0.5) / n
        r = (c - t / 2, c + t / 2)
        span_box(p, *((f, r) if along == "s" else (r, s)), z, mat)


def holes(p, f, s, z, pitch, mat="Black"):
    """面向後方的通風孔：六角短柱貼在板面。"""
    rows, k = int((z[1] - z[0]) / (pitch * 0.87)), 0
    for j in range(rows + 1):
        zz = z[0] + (z[1] - z[0]) * (j + 0.5) / (rows + 1)
        n = int((s[1] - s[0]) / pitch)
        for i in range(n - j % 2):
            ss = s[0] + (s[1] - s[0]) * (i + 0.5 + 0.5 * (j % 2)) / n
            p.cyl((f, ss, zz), (f - 0.0008, ss, zz), pitch * 0.38, mat, n=6)
            k += 1
    return k


def bezel():
    p, rnd = Part(), random.Random(7)
    span_box(p, (BEZEL_F, 0.436), (-0.2215, 0.2215), (0.002, H), "Champagne", bevel=0.003)
    half, lo, hi = 0.208, 0.012, 0.432
    span_box(p, (0.436, FRONT - 0.002), (-half, half), (lo, hi), "Foam", bevel=0.003)
    n = 50
    for i in range(n):
        for j in range(n):  # 金屬發泡材的顆粒感
            s = -half + 2 * half * (i + 0.5 + rnd.uniform(-0.4, 0.4)) / n
            z = lo + (hi - lo) * (j + 0.5 + rnd.uniform(-0.4, 0.4)) / n
            r = rnd.uniform(0.0022, 0.0040)
            if abs(s) > half - r or not lo + r < z < hi - r:
                continue
            p.cyl((FRONT - 0.0025, s, z), (rnd.uniform(FRONT - 0.0012, FRONT), s, z), r, rnd.choice(["Foam", "FoamHi"]), r1=r * 0.45, n=5)
    for s in (-1, 1):  # 兩側把手
        span_box(p, (BEZEL_F, 0.441), (s * 0.2095, s * 0.2215), (0.15, 0.30), "SheetDark", bevel=0.002)
    return p


def chassis():
    p, t = Part(), 0.0016
    for s in (-1, 1):
        span_box(p, (REAR, 0.418), (s * (BODY - t), s * BODY), (0, H), "Case")
        span_box(p, (0.412, 0.419), (s * (BODY - t), s * W / 2), (0, H), "Champagne", bevel=0.001)  # 機櫃固定耳
        for z in (0.036, 0.155, 0.288, 0.407):
            p.cyl((0.419, s * 0.2315, z), (0.4235, s * 0.2315, z), 0.0055, "Steel", n=16)
        for f in (-0.25, 0.10):  # 側面長條壓痕
            for z in (0.085, 0.215):
                span_box(p, (f - 0.13, f + 0.13), (s * (BODY - 0.0004), s * (BODY + 0.0008)), (z, z + 0.004), "SheetDark")
            for z, w in ((0.085, 0.004), (0.215, 0.004)):
                p.cyl((f - 0.13, s * (BODY - 0.0004), z + 0.002), (f - 0.13, s * (BODY + 0.0008), z + 0.002), w, "SheetDark", n=12)
                p.cyl((f + 0.13, s * (BODY - 0.0004), z + 0.002), (f + 0.13, s * (BODY + 0.0008), z + 0.002), w, "SheetDark", n=12)
    for i, z in enumerate((0.368, 0.347, 0.326)):  # 電源鍵、識別鍵、故障燈
        p.cyl((0.419, -0.2315, z), (0.4215, -0.2315, z), 0.003, ("Green", "Blue", "Yellow")[i], n=12)
    span_box(p, (REAR, 0.418), (-BODY, BODY), (0, t), "Sheet")
    span_box(p, (REAR, 0.418), (-BODY, BODY), (H - t, H), "Case")
    span_box(p, (REAR, 0.27), (-BODY, BODY), (PSU_TOP, PSU_TOP + 0.0012), "SheetDark")
    span_box(p, (REAR, 0.27), (-BODY, BODY), (BOARD_TOP, BOARD_TOP + 0.0012), "SheetDark")
    span_box(p, (0.400, 0.415), (-BODY, BODY), (0.049, 0.087), "Plastic")  # 風扇與硬碟之間的面板
    for i in range(9):
        z = 0.053 + i * 0.0036
        span_box(p, (0.4148, 0.4156), (-0.20, 0.20), (z, z + 0.0014), "Black")
    return p


def fan_module():
    p = Part()
    pitch_s, z0 = 2 * (BODY - 0.003) / 5, 0.090
    pitch_z = (H - 0.003 - z0) / 4
    for i in range(5):
        for j in range(4):
            s, z = -BODY + 0.003 + pitch_s * (i + 0.5), z0 + pitch_z * (j + 0.5)
            a, b = pitch_s / 2 - 0.0012, pitch_z / 2 - 0.0012
            for k in (-1, 1):  # 方框
                span_box(p, (FAN_R, FAN_F), (s + k * a, s + k * (a - 0.003)), (z - b, z + b), "Plastic")
                span_box(p, (FAN_R, FAN_F), (s - a, s + a), (z + k * b, z + k * (b - 0.003)), "Plastic")
                for m in (-1, 1):  # 正面四角的導角片
                    span_box(p, (FAN_F - 0.004, FAN_F - 0.001), (s + k * a, s + k * (a - 0.011)), (z + m * b, z + m * (b - 0.011)), "Plastic")
            for f, turn in ((FAN_F - 0.030, 1), (FAN_R + 0.030, -1)):  # 每組兩顆風扇，前後排列
                p.cyl((f - 0.010, s, z), (f + 0.012, s, z), 0.0155, "SheetDark", n=16)
                for q in range(7):
                    ang = 2 * math.pi * q / 7
                    c, d = math.cos(ang), math.sin(ang)
                    r0, r1, h, w = 0.014, 0.0375, 0.008, 0.0085 * turn
                    pts = []
                    for r, ww in ((r0, w * 0.7), (r1, w * 1.5)):
                        for u in (-1, 1):
                            for t in (0, 0.0012):
                                pts.append((f + u * h + t, s + c * r - d * u * ww, z + d * r + c * u * ww))
                    p.solid(pts, [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]], "Smoke")
            span_box(p, (FAN_F - 0.003, FAN_F + 0.003), (s - 0.006, s + 0.006), (z - b + 0.004, z + b - 0.004), "Plastic")  # 直式把手
            span_box(p, (FAN_F - 0.0005, FAN_F + 0.0008), (s - a + 0.003, s - a + 0.007), (z + b - 0.012, z + b - 0.006), "Yellow")
    return p


def data_drive():
    p = Part()
    for s in (-0.172, -0.092, 0.092, 0.172):
        for z in (0.0135, 0.0325):
            span_box(p, (0.294, 0.408), (s - 0.035, s + 0.035), (z - 0.0075, z + 0.0075), "Alu")
            span_box(p, (0.408, 0.4155), (s - 0.037, s + 0.037), (z - 0.0088, z + 0.0088), "Plastic")
            for i in range(8):
                x = s - 0.031 + i * 0.0068
                span_box(p, (0.4153, 0.4163), (x, x + 0.0036), (z - 0.006, z + 0.006), "Black")
            span_box(p, (0.4153, 0.4172), (s + 0.0245, s + 0.0335), (z - 0.006, z + 0.006), "SheetDark")
            span_box(p, (0.288, 0.294), (s - 0.018, s + 0.018), (z - 0.003, z + 0.003), "Black")
    return p


def console_board():
    p = Part()
    span_box(p, (0.330, 0.410), (-0.045, 0.045), (0.010, 0.0118), "Pcb")
    span_box(p, (0.409, 0.4145), (-0.052, 0.052), (0.004, 0.042), "Plastic")
    for s in (0.034, 0.016):
        span_box(p, (0.392, 0.4155), (s - 0.0066, s + 0.0066), (0.013, 0.0195), "Steel")
        span_box(p, (0.4150, 0.4160), (s - 0.005, s + 0.005), (0.0145, 0.018), "Black")
    span_box(p, (0.394, 0.4165), (-0.037, -0.009), (0.012, 0.024), "PortBlue")
    for s in (-0.041, -0.005):
        p.cyl((0.4145, s, 0.018), (0.4175, s, 0.018), 0.0022, "Steel", n=8)
    for f, s in ((0.36, 0.02), (0.35, -0.02), (0.375, -0.005)):
        span_box(p, (f - 0.006, f + 0.006), (s - 0.006, s + 0.006), (0.0118, 0.0142), "Black")
    span_box(p, (0.322, 0.332), (-0.025, 0.025), (0.0118, 0.019), "Black")
    return p


def midplane():
    p = Part()
    f = (MID_F - 0.0018, MID_F + 0.0018)
    span_box(p, f, (-0.216, 0.216), (0.004, 0.072), "Pcb")
    span_box(p, f, (-0.216, 0.216), (0.128, 0.205), "Pcb")
    for i in range(7):  # 中段留通風口
        s = -0.216 + 0.432 * i / 6
        span_box(p, f, (max(-0.216, s - 0.009), min(0.216, s + 0.009)), (0.072, 0.128), "Pcb")
    for z, n in ((0.060, 8), (0.165, 9)):  # 接托盤的插座
        for i in range(n):
            s = -0.19 + 0.38 * i / (n - 1)
            span_box(p, (MID_F - 0.011, MID_F - 0.0018), (s - 0.015, s + 0.015), (z - 0.006, z + 0.006), "Black")
    for s in (-0.172, -0.092, 0.092, 0.172):  # 接硬碟的插座
        for z in (0.0135, 0.0325):
            span_box(p, (MID_F + 0.0018, MID_F + 0.006), (s - 0.018, s + 0.018), (z - 0.004, z + 0.004), "Black")
    for i in range(6):  # 供電銅條
        s = -0.185 + 0.074 * i
        span_box(p, (MID_F - 0.007, MID_F - 0.0018), (s - 0.013, s + 0.013), (0.017, 0.030), "Copper")
    for i in range(12):
        s = -0.19 + 0.0345 * i
        span_box(p, (MID_F + 0.0018, MID_F + 0.0045), (s - 0.004, s + 0.004), (0.185, 0.193), "Black")
    return p


def power_supply():
    p, pitch = Part(), 2 * (BODY - 0.002) / 6
    for i in range(6):
        s = -BODY + 0.002 + pitch * (i + 0.5)
        h = pitch / 2 - 0.001
        span_box(p, (-0.105, REAR + 0.004), (s - h, s + h), (0.003, 0.0445), "Sheet", bevel=0.001)
        span_box(p, (-0.098, -0.105), (s - 0.020, s + 0.020), (0.016, 0.032), "Black")
        span_box(p, (REAR + 0.004, REAR + 0.001), (s - h, s + h), (0.003, 0.0445), "SheetDark")
        span_box(p, (REAR + 0.002, REAR - 0.0005), (s - 0.018, s + 0.018), (0.010, 0.038), "Black")
        for k in (-1, 0, 1):
            span_box(p, (REAR, REAR - 0.002), (s + k * 0.009 - 0.0012, s + k * 0.009 + 0.0012), (0.019, 0.029), "Steel")
        span_box(p, (REAR + 0.001, REAR - 0.0045), (s - h + 0.002, s - h + 0.006), (0.014, 0.034), "Green")  # 卡榫
        holes(p, REAR + 0.001, (s + 0.021, s + h - 0.002), (0.006, 0.042), 0.005)
        for f in (-0.16, -0.22, -0.28, -0.34):
            span_box(p, (f, f + 0.03), (s - 0.024, s + 0.024), (0.0443, 0.0450), "SheetDark")
    return p


def gpu_tray():
    p, z0, z1, hs = Part(), 0.143, 0.4405, BODY - 0.003
    span_box(p, (REAR + 0.006, TRAY_F), (-hs, hs), (z0, z0 + 0.0015), "Sheet")
    for s in (-1, 1):
        span_box(p, (REAR + 0.006, TRAY_F), (s * hs, s * (hs - 0.0015)), (z0, z1), "Sheet")
        span_box(p, (-0.31, 0.21), (s * hs, s * (hs - 0.020)), (z1 - 0.0015, z1), "Sheet")
        for f in (-0.24, -0.05, 0.14):
            p.cyl((f, s * hs, 0.30), (f, s * (hs + 0.001), 0.30), 0.005, "Steel", n=12)
    span_box(p, (0.205, 0.262), (-hs, hs), (z1 - 0.012, z1), "Sheet", bevel=0.002)  # 前橫樑
    span_box(p, (REAR + 0.006, REAR + 0.003), (-hs, hs), (z0, z1), "Sheet")          # 背面通風板
    holes(p, REAR + 0.003, (-0.212, 0.212), (0.172, 0.436), 0.0112)
    for s in (-1, 1):  # 背面下緣的兩個拉桿
        span_box(p, (REAR + 0.003, REAR), (s * 0.004, s * 0.150), (0.148, 0.160), "SheetDark", bevel=0.001)
        p.cyl((REAR + 0.003, s * 0.013, 0.154), (REAR - 0.004, s * 0.013, 0.154), 0.006, "Green", n=14)
    return p


def hgx_board():
    p, rnd, z = Part(), random.Random(3), GPU_BOARD_Z
    span_box(p, (-0.305, 0.258), (-0.205, 0.205), (z - 0.0016, z + 0.0016), "PcbDark")
    for i in range(9):  # 前緣高密度接頭
        s = -0.19 + 0.38 * i / 8
        span_box(p, (0.246, 0.272), (s - 0.015, s + 0.015), (z - 0.004, z + 0.012), "Black")
    for f in GPU_F:
        for s in GPU_S:  # GPU 插座
            for k in (-1, 1):
                span_box(p, (f + k * 0.034 - 0.008, f + k * 0.034 + 0.008), (s - 0.030, s + 0.030), (z + 0.0016, z + 0.005), "Gold")
    for s in SW_S:
        span_box(p, (SW_F - 0.034, SW_F + 0.034), (s - 0.034, s + 0.034), (z + 0.0016, z + 0.0024), "Gold")
    for f0, f1 in ((-0.302, -0.276), (0.150, 0.168), (0.225, 0.240)):
        for _ in range(26):
            f, s = rnd.uniform(f0 + 0.004, f1 - 0.004), rnd.uniform(-0.19, 0.19)
            span_box(p, (f - 0.003, f + 0.003), (s - 0.004, s + 0.004), (z + 0.0016, z + rnd.uniform(0.004, 0.008)), rnd.choice(["Black", "Steel", "DarkMetal"]))
    return p


def gpu_module():
    p, z = Part(), GPU_BOARD_Z + 0.006
    for f in GPU_F:
        for s in GPU_S:
            span_box(p, (f - 0.066, f + 0.066), (s - 0.038, s + 0.038), (z, z + 0.0025), "PcbDark")
            span_box(p, (f - 0.035, f + 0.035), (s - 0.032, s + 0.032), (z + 0.0025, z + 0.0042), "Gold")
            span_box(p, (f - 0.031, f + 0.031), (s - 0.029, s + 0.029), (z + 0.0025, z + 0.0050), "Steel", bevel=0.0006)
            for k in (-1, 1):  # 兩顆晶粒並排，外側是記憶體
                span_box(p, (f + k * 0.0125 - 0.0118, f + k * 0.0125 + 0.0118), (s - 0.0135, s + 0.0135), (z + 0.0050, z + 0.0064), "Glass")
                for q in range(4):
                    c = f - 0.0225 + q * 0.015
                    span_box(p, (c - 0.006, c + 0.006), (s + k * 0.0215 - 0.0055, s + k * 0.0215 + 0.0055), (z + 0.0050, z + 0.0064), "Black")
                for q in range(7):  # 供電元件
                    c = s - 0.030 + q * 0.010
                    span_box(p, (f + k * 0.048 - 0.007, f + k * 0.048 + 0.007), (c - 0.0038, c + 0.0038), (z + 0.0025, z + 0.0085), "DarkMetal")
    return p


def gpu_heatsink():
    p, z0, z1 = Part(), GPU_BOARD_Z + 0.016, 0.424
    for f in GPU_F:
        for s in GPU_S:
            r = (f - 0.067, f + 0.067)
            span_box(p, r, (s - 0.039, s + 0.039), (z0, z0 + 0.008), "Copper", bevel=0.001)
            fins(p, r, (s - 0.037, s + 0.037), (z0 + 0.008, z1 - 0.006), 20, "Graphite")
            for k in (-1, 1):  # 兩側導風板，讓氣流由前往後穿過鰭片
                span_box(p, r, (s + k * 0.0395, s + k * 0.0383), (z0 + 0.008, z1), "Graphite")
                span_box(p, (f - 0.060, f + 0.060), (s + k * 0.017 - 0.0055, s + k * 0.017 + 0.0055), (z1 - 0.001, z1 + 0.0012), "Gold")
            span_box(p, r, (s - 0.0385, s + 0.0385), (z1 - 0.006, z1 - 0.001), "Plastic")
            for u in (-0.063, 0.063):
                span_box(p, (f + u - 0.004, f + u + 0.004), (s - 0.0385, s + 0.0385), (z1 - 0.001, z1 + 0.0008), "Graphite")
    return p


def nv_switch():
    p, z, top = Part(), GPU_BOARD_Z + 0.0026, 0.365
    for s in SW_S:
        span_box(p, (SW_F - 0.032, SW_F + 0.032), (s - 0.032, s + 0.032), (z, z + 0.003), "Pcb")
        span_box(p, (SW_F - 0.020, SW_F + 0.020), (s - 0.020, s + 0.020), (z + 0.003, z + 0.0055), "Steel", bevel=0.0006)
        span_box(p, (SW_F - 0.040, SW_F + 0.040), (s - 0.066, s + 0.066), (z + 0.0060, z + 0.0130), "Alu", bevel=0.001)
        fins(p, (SW_F - 0.040, SW_F + 0.040), (s - 0.066, s + 0.066), (z + 0.0130, top - 0.003), 26, "Graphite")
    span_box(p, (SW_F - 0.043, SW_F + 0.043), (-0.146, 0.146), (top - 0.003, top), "Plastic", bevel=0.0006)  # 遮罩：上蓋與兩側，前後開口
    for k in (-1, 1):
        span_box(p, (SW_F - 0.043, SW_F + 0.043), (k * 0.1445, k * 0.146), (z + 0.006, top - 0.003), "Plastic")
    return p


def retimer():
    p, z = Part(), GPU_BOARD_Z + 0.0018
    for i in range(8):
        s = -0.168 + 0.048 * i
        span_box(p, (0.182, 0.212), (s - 0.013, s + 0.013), (z, z + 0.0025), "Pcb")
        span_box(p, (0.179, 0.215), (s - 0.017, s + 0.017), (z + 0.0025, z + 0.006), "Alu")
        fins(p, (0.179, 0.215), (s - 0.017, s + 0.017), (z + 0.006, z + 0.024), 8, "Alu", t=0.0014)
    return p


def board_tray():
    p, z0, z1, hs = Part(), 0.0485, 0.1365, BODY - 0.003
    span_box(p, (REAR + 0.003, TRAY_F), (-hs, hs), (z0, z0 + 0.0014), "Sheet")
    for s in (-1, 1):
        span_box(p, (REAR + 0.003, TRAY_F), (s * hs, s * (hs - 0.0014)), (z0, z1), "Sheet")
        span_box(p, (REAR + 0.003, REAR - 0.0005), (s * hs, s * (hs - 0.016)), (z0, z1), "SheetDark", bevel=0.0008)  # 退出拉桿
    for f0, f1 in ((0.029, 0.072), (0.206, 0.249), (-0.250, -0.238)):  # 橫樑
        span_box(p, (f0, f1), (-hs, hs), (z1 - 0.008, z1), "Sheet", bevel=0.001)
    # 背板：下緣一條，插槽之間用直條隔開
    r = (REAR + 0.003, REAR + 0.0012)
    for a, b in ((0.176, 0.203), (0.054, 0.070), (-0.085, -0.054), (-0.203, -0.193)):
        span_box(p, r, (a, b), (z0, z1), "Sheet")
    for a, b in ((0.070, 0.176), (-0.193, -0.085)):  # 空插槽
        span_box(p, r, (a, b), (0.069, 0.089), "Sheet")
        holes(p, REAR + 0.0012, (a + 0.004, b - 0.004), (0.072, 0.086), 0.0058)
    span_box(p, r, (-0.054, 0.054), (0.110, z1), "Sheet")
    holes(p, REAR + 0.0012, (-0.050, 0.050), (0.113, 0.134), 0.0058)
    span_box(p, r, (-0.203, 0.203), (z0, 0.0525), "Sheet")
    span_box(p, (REAR + 0.0034, REAR + 0.0025), (-0.203, 0.203), (z0, z1), "Sheet")  # 整片背板；開孔用深色片表示
    for s, w, z, h in ([(s, 0.022, 0.0885, 0.014) for s in (0.0375, 0.0125, -0.0125, -0.0375)]
                       + [(0.166, 0.011, 0.058, 0.005), (0.148, 0.011, 0.058, 0.005), (0.112, 0.024, 0.058, 0.009), (0.044, 0.014, 0.058, 0.011),
                          (0.022, 0.014, 0.058, 0.011), (-0.052, 0.026, 0.058, 0.011), (-0.140, 0.022, 0.058, 0.008)]):
        span_box(p, (REAR + 0.0026, REAR + 0.0022), (s - w / 2, s + w / 2), (z, z + h), "Black")
    return p


def motherboard():
    p, rnd, z = Part(), random.Random(11), MB_Z
    span_box(p, (-0.436, 0.258), (-0.212, 0.212), (z - 0.0012, z + 0.0012), "Pcb")
    for i in range(8):  # 接中介背板
        s = -0.19 + 0.38 * i / 7
        span_box(p, (0.250, 0.273), (s - 0.015, s + 0.015), (z - 0.002, z + 0.011), "Black")
    for s in (0.105, -0.1035):  # 處理器插座
        span_box(p, (-0.205, -0.095), (s - 0.037, s + 0.037), (z + 0.0012, z + 0.004), "Steel")
    for bank, n in ((0.1795, 8), (0.001, 16), (-0.178, 8)):  # 記憶體插槽
        for i in range(n):
            s = bank + (i - (n - 1) / 2) * 0.0077
            span_box(p, (-0.218, -0.073), (s - 0.0027, s + 0.0027), (z + 0.0012, z + 0.007), "Black")
    r = (-0.436, REAR)  # 背面接頭，由左到右
    for s, w, h, m in ((0.166, 0.013, 0.007, "Steel"), (0.148, 0.013, 0.007, "Steel"), (0.112, 0.028, 0.011, "PortBlue"),
                       (0.044, 0.016, 0.013, "Steel"), (0.022, 0.016, 0.013, "Steel"), (-0.052, 0.030, 0.014, "Black"), (-0.140, 0.026, 0.010, "Steel")):
        span_box(p, r, (s - w / 2, s + w / 2), (z + 0.0012, z + 0.0012 + h), m)
        if m == "Steel":
            span_box(p, (REAR + 0.001, REAR - 0.0004), (s - w * 0.36, s + w * 0.36), (z + 0.0030, z + h - 0.0010), "Black")
    for s, m in ((-0.004, "Blue"), (-0.018, "Green"), (-0.028, "Red")):
        p.cyl((-0.436, s, z + 0.006), (REAR - 0.0004, s, z + 0.006), 0.0028, m, n=10)
    for f0, f1, s0, s1, n in ((-0.060, -0.034, -0.20, 0.20, 34), (0.078, 0.092, -0.20, 0.20, 18), (0.196, 0.246, -0.20, 0.20, 40), (0.024, 0.074, -0.20, 0.20, 30)):
        for _ in range(n):
            f, s = rnd.uniform(f0 + 0.004, f1 - 0.004), rnd.uniform(s0, s1)
            span_box(p, (f - 0.0035, f + 0.0035), (s - 0.004, s + 0.004), (z + 0.0012, z + rnd.uniform(0.003, 0.007)), rnd.choice(["Black", "DarkMetal", "Steel"]))
    return p


def cpu():
    p, z = Part(), MB_Z + 0.004
    for s in (0.105, -0.1035):
        span_box(p, (-0.189, -0.111), (s - 0.028, s + 0.028), (z, z + 0.004), "Steel", bevel=0.0008)
        span_box(p, (-0.209, -0.091), (s - 0.0385, s + 0.0385), (z + 0.004, z + 0.011), "Alu", bevel=0.001)
        fins(p, (-0.209, -0.091), (s - 0.0385, s + 0.0385), (z + 0.011, z + 0.058), 22, "Alu")
        for f in (-0.202, -0.098):
            for k in (-1, 1):
                p.cyl((f, s + k * 0.031, z + 0.011), (f, s + k * 0.031, z + 0.061), 0.0034, "Steel", n=10)
    return p


def memory():
    p, z = Part(), MB_Z + 0.006
    for bank, n in ((0.1795, 8), (0.001, 16), (-0.178, 8)):
        for i in range(n):
            s = bank + (i - (n - 1) / 2) * 0.0077
            span_box(p, (-0.212, -0.079), (s - 0.0007, s + 0.0007), (z, z + 0.031), "Pcb")
            for q in range(5):
                for f in (-0.2015 + q * 0.0125, -0.1395 + q * 0.0125):
                    span_box(p, (f, f + 0.0095), (s - 0.0018, s + 0.0018), (z + 0.007, z + 0.027), "Black")
    return p


def air_baffle():
    p, z0, z1 = Part(), 0.1235, 0.1275
    for a, b in ((0.149, 0.211), (-0.060, 0.062), (-0.209, -0.147)):  # 三段罩在三排記憶體上
        span_box(p, (-0.222, -0.069), (a, b), (z1 - 0.0016, z1), "Smoke")
        for s in (a, b - 0.0014):
            span_box(p, (-0.222, -0.069), (s, s + 0.0014), (0.098, z1), "Smoke")
        for f in (-0.18, -0.146, -0.112):
            span_box(p, (f, f + 0.003), (a + 0.004, b - 0.004), (z1, z1 + 0.0025), "Plastic")
    for a, b in ((0.062, 0.149), (-0.147, -0.060)):  # 跨過處理器散熱器的連接片
        span_box(p, (-0.222, -0.213), (a, b), (z1 - 0.0016, z1), "Smoke")
        span_box(p, (-0.082, -0.069), (a, b), (z1 - 0.0016, z1), "Smoke")
    return p


def net_module():
    p, z = Part(), MB_Z + 0.004
    for s in (0.1035, -0.1035):
        span_box(p, (0.096, 0.190), (s - 0.084, s + 0.084), (z, z + 0.002), "PcbDark")
        span_box(p, (0.098, 0.188), (s - 0.083, s + 0.083), (z + 0.002, z + 0.006), "Alu")
        for i in range(4):
            c = s - 0.0615 + 0.041 * i
            fins(p, (0.106, 0.180), (c - 0.0185, c + 0.0185), (z + 0.006, z + 0.030), 11, "Alu")
            span_box(p, (0.110, 0.122), (c - 0.004, c + 0.004), (z + 0.030, z + 0.0312), "Black")
        for k in (-1, 1):
            span_box(p, (0.086, 0.098), (s + k * 0.042 - 0.010, s + k * 0.042 + 0.010), (z + 0.002, z + 0.011), "Black")
    return p


def osfp_port():
    p = Part()
    span_box(p, (-0.444, -0.315), (-0.051, 0.051), (0.0855, 0.0870), "Pcb")
    ports = (0.0375, 0.0125, -0.0125, -0.0375)
    for s in ports:
        span_box(p, (REAR + 0.0008, -0.345), (s - 0.0118, s + 0.0118), (0.0872, 0.1040), "Steel", bevel=0.0006)
        span_box(p, (REAR + 0.0012, REAR + 0.0002), (s - 0.0098, s + 0.0098), (0.0895, 0.1015), "Black")
        fins(p, (-0.430, -0.352), (s - 0.0105, s + 0.0105), (0.1040, 0.1100), 6, "Alu", t=0.0012)
        span_box(p, (-0.345, -0.325), (s - 0.009, s + 0.009), (0.0872, 0.0960), "Black")
    # 四束線纜：由埠往前，繞過記憶體外側或上方，接到網路模組
    for s, side, end in ((0.0375, 0.2135, 0.1455), (0.0125, 0.2055, 0.0615), (-0.0125, -0.2045, -0.0615), (-0.0375, -0.2125, -0.1455)):
        k = 1 if side > 0 else -1
        for d in (0, 0.0052):
            p.wire([(-0.325, s, 0.0915 + d), (-0.290, s + k * 0.006, 0.0930 + d), (-0.238, k * 0.060, 0.112 + d / 2), (-0.226, side - k * 0.02, 0.112 + d / 2),
                    (-0.205, side, 0.106 + d), (-0.060, side, 0.106 + d), (0.000, side - k * 0.022, 0.092 + d), (0.055, end, 0.076 + d), (0.092, end, 0.066 + d)], 0.0024, "Cable", n=7)
        span_box(p, (0.080, 0.094), (end - 0.008, end + 0.008), (0.062, 0.073), "Smoke")
    return p


def card(p, side, z, ports, rj45=False, mat="Pcb"):
    """背面插槽裡的一張卡：電路板、擋板、網路埠。z 是電路板高度。"""
    span_box(p, (-0.444, -0.262), (side - 0.049, side + 0.049), (z - 0.0008, z + 0.0008), mat)
    span_box(p, (REAR + 0.0024, REAR + 0.0008), (side - 0.053, side + 0.053), (z - 0.0095, z + 0.0105), "Alu")
    for k in range(ports):
        s = side + 0.013 - k * 0.022
        span_box(p, (REAR + 0.001, -0.385), (s - 0.0098, s + 0.0098), (z + 0.0008, z + 0.0092), "Steel")
        span_box(p, (REAR + 0.0010, REAR), (s - 0.0084, s + 0.0084), (z + 0.0016, z + 0.0082), "Black")
    if rj45:
        span_box(p, (REAR + 0.0010, REAR), (side - 0.043, side - 0.031), (z - 0.001, z + 0.009), "Black")
    holes(p, REAR + 0.0008, (side + 0.026, side + 0.050), (z - 0.007, z + 0.009), 0.005)


def bluefield():
    p, z = Part(), 0.0985
    for side in SIDE:
        card(p, side, z, 2, rj45=True)
        span_box(p, (-0.372, -0.278), (side - 0.042, side + 0.042), (z + 0.0008, z + 0.004), "Alu")
        fins(p, (-0.372, -0.278), (side - 0.042, side + 0.042), (z + 0.004, z + 0.0125), 18, "Alu", t=0.0014)
        k = 1 if side > 0 else -1
        span_box(p, (-0.41, -0.262), (side + k * 0.053, side + k * 0.0555), (0.066, 0.132), "Pcb")   # 直立轉接板
        span_box(p, (-0.36, -0.275), (side + k * 0.046, side + k * 0.053), (z - 0.004, z + 0.004), "Black")
    return p


def ethernet_card():
    p, z = Part(), 0.1215
    card(p, SIDE[0], z, 2)
    span_box(p, (-0.360, -0.310), (SIDE[0] - 0.022, SIDE[0] + 0.022), (z + 0.0008, z + 0.003), "Alu")
    fins(p, (-0.360, -0.310), (SIDE[0] - 0.022, SIDE[0] + 0.022), (z + 0.003, z + 0.0115), 11, "Alu", t=0.0014)
    rnd = random.Random(5)
    for _ in range(22):
        f, s = rnd.uniform(-0.300, -0.268), SIDE[0] + rnd.uniform(-0.044, 0.044)
        span_box(p, (f - 0.003, f + 0.003), (s - 0.003, s + 0.003), (z + 0.0008, z + 0.003), "Black")
    return p


def boot_drive():
    p, z = Part(), 0.1215
    card(p, SIDE[1], z, 0)
    holes(p, REAR + 0.0008, (SIDE[1] - 0.050, SIDE[1] + 0.024), (z - 0.007, z + 0.009), 0.005)
    for k in (-1, 1):  # 兩支 M.2
        s = SIDE[1] + k * 0.022
        span_box(p, (-0.405, -0.325), (s - 0.011, s + 0.011), (z + 0.003, z + 0.0042), "PcbDark")
        for f in (-0.396, -0.374, -0.352):
            span_box(p, (f, f + 0.017), (s - 0.009, s + 0.009), (z + 0.0042, z + 0.0058), "Black")
        span_box(p, (-0.325, -0.316), (s - 0.012, s + 0.012), (z + 0.0008, z + 0.0055), "DarkMetal")
        p.cyl((-0.408, s, z + 0.0008), (-0.408, s, z + 0.0055), 0.003, "Gold", n=10)
    return p


def pcie_switch():
    p, z = Part(), MB_Z + 0.0013
    for s in (0.037, -0.034):
        span_box(p, (-0.022, 0.014), (s - 0.018, s + 0.018), (z, z + 0.003), "Black")
        span_box(p, (-0.030, 0.022), (s - 0.028, s + 0.028), (z + 0.003, z + 0.007), "Alu", bevel=0.0008)
        fins(p, (-0.030, 0.022), (s - 0.028, s + 0.028), (z + 0.007, z + 0.034), 15, "Alu", t=0.0014)
    return p


def build():
    return {
        "Bezel": bezel(), "FanModule": fan_module(), "DataDrive": data_drive(), "ConsoleBoard": console_board(),
        "Chassis": chassis(), "Midplane": midplane(), "PowerSupply": power_supply(),
        "GpuTray": gpu_tray(), "HgxBoard": hgx_board(), "GpuModule": gpu_module(), "GpuHeatsink": gpu_heatsink(),
        "NvSwitch": nv_switch(), "Retimer": retimer(),
        "BoardTray": board_tray(), "Motherboard": motherboard(), "Cpu": cpu(), "Memory": memory(), "AirBaffle": air_baffle(),
        "NetModule": net_module(), "OsfpPort": osfp_port(), "BlueField": bluefield(), "EthernetCard": ethernet_card(),
        "BootDrive": boot_drive(), "PcieSwitch": pcie_switch(),
    }


run(build)

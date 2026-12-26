"""正投影比對：畫出側、俯、前三視圖；有參考圖時疊上去。由 ortho.sh 呼叫。

參考圖設定放 .build/ref/<代號>.json（不進 git），座標是參考圖上的像素：
{"image": "3view.png", "ppm": 61.4,
 "side":  {"at": [712, 885], "point": [0, 0, 2.03], "nose": "left"},
 "top":   {"at": [397, 55],  "point": [0, 0, 2.03], "nose": "up"},
 "front": {"at": [1114, 448], "point": [0, 0, 2.03]}}
at = 建模座標 point 這一點在圖上的位置；ppm = 每公尺幾像素。
"""
import json
import math
import os
import sys

import bpy
import numpy as np
from mathutils import Vector

slug = sys.argv[-1]
OUT = f"/workspace/.verify/{slug}"
REF = f"/workspace/.build/ref/{slug}.json"
os.makedirs(OUT, exist_ok=True)
ref = json.load(open(REF, encoding="utf-8")) if os.path.exists(REF) else {}
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=f"/workspace/.build/{slug}.raw.glb")
sc = bpy.context.scene
pts = [o.matrix_world @ Vector(c) for o in sc.objects if o.type == "MESH" for c in o.bound_box]
lo, hi = [Vector([fn(p[i] for p in pts) for i in range(3)]) for fn in (min, max)]
mid, size = (lo + hi) / 2, hi - lo  # Blender：x = 左、-y = 前、z = 上
ppm = ref.get("ppm", 1400 / max(size))
sc.render.engine, sc.cycles.samples, sc.cycles.use_denoising = "CYCLES", 8, False
sc.render.film_transparent, sc.view_settings.view_transform = True, "Standard"
world = bpy.data.worlds.new("w")
sc.world, world.use_nodes = world, True
world.node_tree.nodes["Background"].inputs[0].default_value = (0.8, 0.8, 0.85, 1)
sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
sun.data.energy, sun.rotation_euler = 3, (math.radians(35), math.radians(30), 0)
cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
cam.data.type = "ORTHO"
for o in (sun, cam):
    sc.collection.objects.link(o)
sc.camera = cam
far, h = max(size) * 3, math.pi / 2


def pixels(path):
    im = bpy.data.images.load(path)
    w, hh = im.size
    a = np.array(im.pixels[:], dtype=np.float32).reshape(hh, w, 4)[::-1].copy()
    a[..., :3] = a[..., :3] * a[..., 3:] + (1 - a[..., 3:]) if not path.startswith(OUT) else a[..., :3]
    return a


base = pixels(f"/workspace/.build/ref/{ref['image']}")[..., :3] if ref else None
VIEWS = {  # 名稱: (相機方向, 旋轉, 畫面寬, 畫面高)
    ("side", "left"): ((1, 0, 0), (h, 0, h), size.y, size.z), ("side", "right"): ((-1, 0, 0), (h, 0, -h), size.y, size.z),
    ("top", "up"): ((0, 0, 1), (0, 0, math.pi), size.x, size.y), ("top", "left"): ((0, 0, 1), (0, 0, h), size.y, size.x),
    ("top", "right"): ((0, 0, 1), (0, 0, -h), size.y, size.x), ("front", None): ((0, -1, 0), (h, 0, 0), size.x, size.z),
}
for name, nose in (("side", "left"), ("top", "up"), ("front", None)):
    conf = ref.get(name)
    nose = conf.get("nose", nose) if conf else nose
    d, rot, w_m, h_m = VIEWS[(name, nose)]
    cam.location, cam.rotation_euler = mid + Vector(d) * far, rot
    w, hh = math.ceil(w_m * ppm) + 8, math.ceil(h_m * ppm) + 8
    sc.render.resolution_x, sc.render.resolution_y = w, hh
    cam.data.ortho_scale = max(w, hh) / ppm
    sc.render.filepath = f"{OUT}/ortho_{name}.png"
    bpy.ops.render.render(write_still=True)
    if not conf:
        continue
    layer = pixels(sc.render.filepath)
    f, s, z = conf["point"]
    rel = cam.rotation_euler.to_matrix().transposed() @ (Vector((s, -f, z)) - mid)
    x0, y0 = round(conf["at"][0] - w / 2 - rel.x * ppm), round(conf["at"][1] - hh / 2 + rel.y * ppm)
    H, W = base.shape[:2]
    sx, sy, ex, ey = max(0, -x0), max(0, -y0), min(w, W - x0), min(hh, H - y0)
    a = layer[sy:ey, sx:ex, 3:] * 0.55
    reg = base[y0 + sy:y0 + ey, x0 + sx:x0 + ex]
    reg[:] = reg * (1 - a) + layer[sy:ey, sx:ex, :3] * np.array([1, 0.45, 0.45], dtype=np.float32) * a
if ref:
    H, W = base.shape[:2]
    out = bpy.data.images.new("o", W, H)
    out.pixels = np.dstack([base, np.ones((H, W, 1), dtype=np.float32)])[::-1].ravel()
    out.filepath_raw, out.file_format = f"{OUT}/ortho_overlay.png", "PNG"
    out.save()
print("ORTHO_OK", "已疊上參考圖" if ref else "沒有參考圖設定，只輸出三視圖")

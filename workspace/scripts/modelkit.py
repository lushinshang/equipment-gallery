"""分解圖建模工具（headless Blender）。用法見 skill 的 references/modeling.md。

建模座標 (f, s, z)：f = 前方、s = 左側、z = 向上，單位公尺。
匯出後在網頁裡：前方 = +Z、左側 = +X、上方 = +Y。
"""
import hashlib
import json
import math
import os
import struct
import subprocess
import sys

import bmesh
import bpy
from mathutils import Vector

UV_SCALE = 1.0
MATS = {}
# 名稱: (顏色, 粗糙度, 金屬度, 自發光)。build.py 可用 PALETTE["新名稱"] = (...) 增加
PALETTE = {
    "Paint": ("#8a949c", 0.55, 0.15, 0.0),
    "PaintDark": ("#5f6a73", 0.55, 0.15, 0.0),
    "PaintLight": ("#b4bcc2", 0.55, 0.10, 0.0),
    "Olive": ("#5d6146", 0.70, 0.05, 0.0),
    "Sand": ("#b8a57f", 0.70, 0.05, 0.0),
    "Steel": ("#a9aeb3", 0.32, 0.90, 0.0),
    "DarkMetal": ("#3a3e43", 0.42, 0.80, 0.0),
    "Burnt": ("#6b5a4c", 0.40, 0.85, 0.0),
    "Copper": ("#b87445", 0.35, 0.90, 0.0),
    "Rubber": ("#1f2123", 0.90, 0.00, 0.0),
    "Glass": ("#2b3f4a", 0.08, 0.30, 0.0),
    "White": ("#e4e6e5", 0.50, 0.00, 0.0),
    "Black": ("#17191b", 0.70, 0.10, 0.0),
    "Red": ("#a8322a", 0.55, 0.05, 0.0),
    "Yellow": ("#d2a02c", 0.55, 0.05, 0.0),
    "Green": ("#3f6b4c", 0.55, 0.05, 0.0),
    "Blue": ("#2f5f94", 0.55, 0.10, 0.0),
}


def srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def make_materials():
    for name, (hex_color, rough, metal, glow) in PALETTE.items():
        rgb = [srgb_to_linear(int(hex_color[i:i + 2], 16) / 255) for i in (1, 3, 5)]
        mat = bpy.data.materials.new(name)
        mat.use_nodes = True
        bsdf = mat.node_tree.nodes["Principled BSDF"]
        bsdf.inputs["Base Color"].default_value = (*rgb, 1.0)
        bsdf.inputs["Metallic"].default_value = metal
        bsdf.inputs["Roughness"].default_value = rough
        if glow:
            bsdf.inputs["Emission Color"].default_value = (*rgb, 1.0)
            bsdf.inputs["Emission Strength"].default_value = glow
        MATS[name] = mat


def lerp(a, b, t):
    return a + (b - a) * t


def section(f, half_s, half_z, z=0.0, s=0.0, power=2.0, n=40):
    """機身／車體的橫切面環：power=2 橢圓，越大越方。用於 loft() 與 shell()。"""
    out = []
    for i in range(n):
        a = 2 * math.pi * i / n
        c, d = math.cos(a), math.sin(a)
        out.append(Vector((f, s + half_s * math.copysign(abs(c) ** (2 / power), c),
                           z + half_z * math.copysign(abs(d) ** (2 / power), d))))
    return out


def section2(f, half_s, top, bottom, mid, ptop=2.0, pbot=2.0, s=0.0, n=48, rake=0.0):
    """上下不對稱的截面環：mid 是最寬處的高度，ptop／pbot 是上下半的方正程度；rake 讓下緣往後退（斜切口）。"""
    out = []
    for i in range(n):
        a = 2 * math.pi * i / n
        c, d = math.cos(a), math.sin(a)
        p, h = (ptop, top - mid) if d >= 0 else (pbot, mid - bottom)
        z = mid + h * math.copysign(abs(d) ** (2 / p), d)
        out.append(Vector((f - rake * (top - z), s + half_s * math.copysign(abs(c) ** (2 / p), c), z)))
    return out


def circle(center, axis, r, n=32):
    """垂直於 axis 的圓環。"""
    c, d = Vector(center), Vector(axis).normalized()
    u = d.cross(Vector((0, 0, 1)) if abs(d.z) < 0.9 else Vector((1, 0, 0))).normalized()
    w = d.cross(u)
    return [c + (u * math.cos(a) + w * math.sin(a)) * r for a in (2 * math.pi * i / n for i in range(n))]


class Part:
    """收集多個封閉幾何體，最後輸出為單一具名 Mesh。"""

    def __init__(self):
        self.verts, self.faces, self.mats = [], [], []
        self.axis_of, self.children = None, {}

    def hinge(self, pivot, axis):
        """這個零件可以繞 pivot 轉動。axis 是轉軸方向，正角度依右手定則。"""
        self.axis_of = (Vector(pivot), Vector(axis).normalized())

    def child(self, name, pivot, axis):
        """會動的子件（舵面、艙門）；點選時仍算原零件。回傳 Part，照常加形狀。"""
        part = self.children[name] = Part()
        part.hinge(pivot, axis)
        return part

    def all_verts(self):
        return self.verts + [v for c in self.children.values() for v in c.verts]

    def solid(self, pts, faces, mat, bevel=0.0):
        if bevel:
            pts, faces = self._bevelled(pts, faces, bevel)
        base = len(self.verts)
        self.verts += [Vector(p) for p in pts]
        for i, f in enumerate(faces):
            self.faces.append([base + v for v in f])
            self.mats.append(mat[i] if isinstance(mat, list) else mat)

    @staticmethod
    def _bevelled(pts, faces, width):
        """邊緣倒角：讓硬邊能抓到高光，不像純幾何積木。"""
        bm = bmesh.new()
        vs = [bm.verts.new(p) for p in pts]
        for f in faces:
            bm.faces.new([vs[i] for i in f])
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=width, offset_type="OFFSET",
                        segments=1, profile=0.5, affect="EDGES", clamp_overlap=True)
        bm.verts.index_update()
        out = [v.co.copy() for v in bm.verts], [[v.index for v in f.verts] for f in bm.faces]
        bm.free()
        return out

    def loft(self, rings, mat, bevel=0.0):
        """rings：等點數的封閉環；兩端封口。"""
        n = len(rings[0])
        pts = [p for r in rings for p in r]
        faces = [[k * n + i, k * n + (i + 1) % n, (k + 1) * n + (i + 1) % n, (k + 1) * n + i]
                 for k in range(len(rings) - 1) for i in range(n)]
        faces += [list(range(n)), list(range(len(pts) - n, len(pts)))]
        self.solid(pts, faces, mat, bevel)

    def prism(self, bottom, top, mat, s=0.0, bevel=0.008):
        """斜面梯形體。bottom/top = (f_aft, f_fwd, z, half_aft, half_fwd)，回傳四個側面 quad。"""
        def ring(d):
            fa, ff, z, wa, wf = d
            return [Vector(p) for p in
                    ((fa, s - wa, z), (ff, s - wf, z), (ff, s + wf, z), (fa, s + wa, z))]
        b, t = ring(bottom), ring(top)
        self.loft([b, t], mat, bevel)
        c = sum(b + t, Vector()) / 8
        quads = {"stbd": (0, 1), "fwd": (1, 2), "port": (2, 3), "aft": (3, 0)}
        return {k: (b[i], b[j], t[j], t[i], c) for k, (i, j) in quads.items()}

    def box(self, center, size, mat, pitch=0.0, axis="s", yaw=0.0, bevel=None):
        """size = (f, s, z) 全長；pitch 為繞 s 軸（艏向上仰）或 f 軸（側向上仰）的角度。"""
        c, (lf, ls, lz) = Vector(center), size
        ca, sa = math.cos(pitch), math.sin(pitch)
        if axis == "s":
            ef, es, ez = Vector((ca, 0, sa)), Vector((0, 1, 0)), Vector((-sa, 0, ca))
        else:
            ef, es, ez = Vector((1, 0, 0)), Vector((0, ca, sa)), Vector((0, -sa, ca))
        if yaw:
            cy, sy = math.cos(yaw), math.sin(yaw)
            ef, es, ez = [Vector((v.x * cy - v.y * sy, v.x * sy + v.y * cy, v.z)) for v in (ef, es, ez)]
        rings = [[c + ef * (i * lf / 2) + es * (j * ls / 2) + ez * (k * lz / 2)
                  for i, j in ((-1, -1), (1, -1), (1, 1), (-1, 1))] for k in (-1, 1)]
        if bevel is None:
            bevel = min(size) * 0.12 if min(size) >= 0.03 else 0.0
        self.loft(rings, mat, bevel)

    def cyl(self, p0, p1, r0, mat, r1=None, n=20):
        p0, p1 = Vector(p0), Vector(p1)
        r1 = r0 if r1 is None else r1
        self.revolve(p0, p1 - p0, [(0, r0), (1, r1)], mat, n)

    def revolve(self, p0, axis, profile, mat, n=24):
        """沿 axis 的旋轉體；profile = [(軸向比例, 半徑)]。"""
        p0, axis = Vector(p0), Vector(axis)
        d = axis.normalized()
        u = d.cross(Vector((0, 0, 1)) if abs(d.z) < 0.9 else Vector((1, 0, 0))).normalized()
        w = d.cross(u)
        angs = [2 * math.pi * i / n for i in range(n)]
        self.loft([[p0 + axis * t + (u * math.cos(a) + w * math.sin(a)) * r for a in angs]
                   for t, r in profile], mat)

    def wire(self, pts, r, mat, n=6):
        for a, b in zip(pts, pts[1:]):
            self.cyl(a, b, r, mat, n=n)

    def ball(self, center, r, mat, n=24, m=12, zmin=-0.97, scale=(1, 1, 1)):
        c = Vector(center)
        a0 = math.asin(zmin)
        rings = []
        for k in range(m + 1):
            a = lerp(a0, math.radians(86), k / m)
            rings.append([c + Vector((math.cos(a) * math.cos(b) * scale[0],
                                      math.cos(a) * math.sin(b) * scale[1],
                                      math.sin(a) * scale[2])) * r
                          for b in (2 * math.pi * i / n for i in range(n))])
        self.loft(rings, mat)

    # ---- 曲面與中空件
    def shell(self, rings, t, mat, inner=None):
        """中空薄殼：rings 為外形環（等點數、同方向），往環心縮 t 當內壁，前後開口。"""
        outer = [[Vector(p) for p in r] for r in rings]
        inside = []
        for r in outer:
            c = sum(r, Vector()) / len(r)
            inside.append([p + (c - p).normalized() * min(t, (c - p).length * 0.5) for p in r])
        n, m = len(outer[0]), len(outer)
        pts = [p for r in outer + inside for p in r]
        faces, mats = [], []
        for base, col in ((0, mat), (m * n, inner or mat)):
            for k in range(m - 1):
                for i in range(n):
                    a, b = base + k * n + i, base + k * n + (i + 1) % n
                    faces.append([a, b, b + n, a + n])
                    mats.append(col)
        for k in (0, m - 1):  # 前後端緣
            for i in range(n):
                j = (i + 1) % n
                faces.append([k * n + i, k * n + j, (m + k) * n + j, (m + k) * n + i])
                mats.append(mat)
        self.solid(pts, faces, mats)

    def tube(self, p0, p1, r, t, mat, n=32, inner=None):
        """圓管（中空、兩端開口）。"""
        self.shell([circle(p0, Vector(p1) - Vector(p0), r, n), circle(p1, Vector(p1) - Vector(p0), r, n)], t, mat, inner)

    def foil(self, root, tip, mat, up=(0, 0, 1), n=12):
        """翼面。root／tip = (前緣點, 弦長, 厚度比)；弦由前緣往後；up 為厚度方向。"""
        up = Vector(up).normalized()
        rings = []
        for (lead, chord, thick) in (root, tip):
            lead = Vector(lead)
            top, low = [], []
            for i in range(n + 1):
                x = (1 - math.cos(math.pi * i / n)) / 2
                y = 5 * thick * chord * (0.2969 * math.sqrt(x) - 0.126 * x - 0.3516 * x ** 2
                                         + 0.2843 * x ** 3 - 0.1015 * x ** 4) + 0.001 * chord
                p = lead - Vector((x * chord, 0, 0))
                top.append(p + up * y)
                low.append(p - up * y)
            rings.append(top + low[::-1][:-1])
        self.loft(rings, mat)

    def wing(self, stations, mat, n=12):
        """多站位翼面，可做折線前緣與翼身融合。stations = [(s, 前緣 f, 後緣 f, 最大厚度, z), …]，由翼根到翼尖。"""
        rings = []
        for s, lead, trail, thick, z in stations:
            top, low = [], []
            for i in range(n + 1):
                x = (1 - math.cos(math.pi * i / n)) / 2
                y = 5 * thick * (0.2969 * math.sqrt(x) - 0.126 * x - 0.3516 * x ** 2
                                 + 0.2843 * x ** 3 - 0.1015 * x ** 4) + 0.001 * abs(lead - trail)
                f = lerp(lead, trail, x)
                top.append(Vector((f, s, z + y)))
                low.append(Vector((f, s, z - y)))
            rings.append(top + low[::-1][:-1])
        self.loft(rings, mat)

    def plate(self, pts, thick, mat, axis=(0, 1, 0)):
        """任意多邊形平板；pts 依序繞一圈，沿 axis 長出厚度。"""
        off = Vector(axis).normalized() * (thick / 2)
        n = len(pts)
        verts = [Vector(p) - off for p in pts] + [Vector(p) + off for p in pts]
        faces = [list(range(n, 2 * n)), list(range(n))]
        faces += [[i, (i + 1) % n, n + (i + 1) % n, n + i] for i in range(n)]
        self.solid(verts, faces, mat)

    def bounds_center(self):
        return Vector([(min(v[i] for v in self.verts) + max(v[i] for v in self.verts)) / 2
                       for i in range(3)])

    def build(self, name, parent, origin):
        """origin 為此 Mesh 節點的世界位置 (f,s,z)；頂點以其為區域原點。"""
        def conv(p):
            return Vector((p.y, -p.x, p.z))
        mesh = bpy.data.meshes.new(f"{name}_mesh")
        mesh.from_pydata([conv(v - origin) for v in self.verts], [], self.faces)
        used = sorted(set(self.mats))
        for m in used:
            mesh.materials.append(MATS[m])
        for poly, m in zip(mesh.polygons, self.mats):
            poly.material_index = used.index(m)
        bm = bmesh.new()
        bm.from_mesh(mesh)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        uv = bm.loops.layers.uv.new("UVMap")
        for face in bm.faces:
            nx, ny, nz = (abs(c) for c in face.normal)  # Blender 軸：x=s、y=-f、z=z
            for loop in face.loops:
                src = self.verts[loop.vert.index]
                if nz >= nx and nz >= ny:
                    st = (src.x, src.y)
                elif nx >= ny:
                    st = (src.x, src.z)
                else:
                    st = (src.y, src.z)
                loop[uv].uv = (st[0] * UV_SCALE, st[1] * UV_SCALE)
        bm.to_mesh(mesh)
        bm.free()
        mesh.shade_smooth()
        mesh.set_sharp_from_angle(angle=math.radians(28))
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.scene.collection.objects.link(obj)
        obj.parent = parent
        obj.location = conv(origin) if parent is None else conv(origin - Vector(parent["origin"]))
        if self.axis_of:  # 網頁座標：X 左、Y 上、Z 前
            (f, s, z), (af, as_, az) = self.axis_of
            obj["hinge"], obj["axis"] = [s, z, f], [as_, az, af]
        obj["origin"] = origin
        for key, part in self.children.items():
            part.build(f"{name}__{key}", obj, part.bounds_center())
        del obj["origin"]
        return obj


def mirrored(part):
    """左右鏡射的複本（s 取負），用於成對零件的右側。"""
    out = Part()
    out.verts = [Vector((v.x, -v.y, v.z)) for v in part.verts]
    out.faces = [f[::-1] for f in part.faces]
    out.mats = list(part.mats)
    if part.axis_of:  # 鏡射後同一個角度要做出左右對稱的動作，轉軸的前、上分量要反號
        (f, s, z), (af, as_, az) = part.axis_of
        out.hinge((f, -s, z), (-af, as_, -az))
    out.children = {k: mirrored(c) for k, c in part.children.items()}
    return out


def glb_roots(path):
    """讀回實際匯出的 GLB，回傳最上層節點名稱。"""
    with open(path, "rb") as fh:
        fh.read(12)
        length, _ = struct.unpack("<II", fh.read(8))
        doc = json.loads(fh.read(length))
    return [doc["nodes"][i]["name"] for i in doc["scenes"][doc.get("scene", 0)]["nodes"]]


def expected_nodes(spec):
    return [n for p in spec["parts"] for n in ([f"{p['id']}_L", f"{p['id']}_R"] if p.get("mirror") else [p["id"]])]


def bounds(part, offset=(0, 0, 0)):
    vs = part.all_verts()
    return [(min(v[i] for v in vs) + offset[i], max(v[i] for v in vs) + offset[i]) for i in range(3)]


def exploded_overlaps(nodes, spec):
    """完全拆開後包圍盒兩兩相交的零件；和 verify.mjs 的判定相同，建模時就能先看到。"""
    boxes = []
    for p in spec["parts"]:
        f, s, z = p["explode"]
        if p.get("mirror"):
            boxes += [(p["id"] + "_L", bounds(nodes[p["id"] + "_L"], (f, s, z))), (p["id"] + "_R", bounds(nodes[p["id"] + "_R"], (f, -s, z)))]
        else:
            boxes.append((p["id"], bounds(nodes[p["id"]], (f, s, z))))
    return [f"{a}×{b}" for i, (a, p) in enumerate(boxes) for b, q in boxes[i + 1:]
            if all(p[k][0] < q[k][1] - 1e-4 and q[k][0] < p[k][1] - 1e-4 for k in range(3))]


def source_hash(here):
    """寫進模型檔，讓 verify.mjs 看得出 build.py 改過卻沒重新建模。"""
    digest = hashlib.sha256()
    for path in (os.path.join(here, "build.py"), os.path.abspath(__file__)):
        with open(path, "rb") as fh:
            digest.update(fh.read())
    return digest.hexdigest()


def export(parts, here):
    """parts = {零件 id: Part}；成對零件（parts.json 的 mirror: true）只給左側，右側自動鏡射。

    匯出 → 讀回核對 → 壓縮成 here/model.glb。節點與 parts.json 不符就中止。
    """
    spec = json.load(open(os.path.join(here, "parts.json"), encoding="utf-8"))
    nodes = {}
    for p in spec["parts"]:
        part = parts.get(p["id"])
        if part is None or not part.verts:
            raise RuntimeError(f"build.py 沒有做零件 {p['id']}（{p['name']}）")
        if p.get("mirror"):
            nodes[f"{p['id']}_L"], nodes[f"{p['id']}_R"] = part, mirrored(part)
        else:
            nodes[p["id"]] = part
    extra = set(parts) - {p["id"] for p in spec["parts"]}
    if extra:
        raise RuntimeError(f"parts.json 沒有這些零件：{sorted(extra)}")
    bpy.ops.wm.read_factory_settings(use_empty=True)
    make_materials()
    for name, part in nodes.items():
        part.build(name, None, part.bounds_center())
    bpy.context.scene["source"] = source_hash(here)
    raw = os.path.join("/workspace/.build", os.path.basename(here.rstrip("/")) + ".raw.glb")
    os.makedirs(os.path.dirname(raw), exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=raw, export_format="GLB", export_yup=True, export_apply=True, export_extras=True)
    out = os.path.join(here, "model.glb")
    subprocess.run(["npx", "gltf-transform", "optimize", raw, out, "--compress", "meshopt", "--simplify", "false",
                    "--join", "false", "--flatten", "false", "--instance", "false", "--palette", "false"],
                   check=True, cwd="/workspace", stdout=subprocess.DEVNULL)
    got = glb_roots(out)
    if sorted(got) != sorted(expected_nodes(spec)):
        raise RuntimeError(f"匯出的節點與 parts.json 不符：{sorted(set(got) ^ set(expected_nodes(spec)))}")
    tris = sum(len(p.vertices) - 2 for m in bpy.data.meshes for p in m.polygons)
    size = [max(b[i][1] for b in map(bounds, nodes.values())) - min(b[i][0] for b in map(bounds, nodes.values())) for i in range(3)]
    print(f"MODEL_OK nodes={len(got)} triangles={tris} bytes={os.path.getsize(out)}")
    print(f"SIZE 長(前後)={size[0]:.2f} 寬(左右)={size[1]:.2f} 高={size[2]:.2f}（全部零件，含外掛）")
    for name, part in nodes.items():
        if not name.endswith("_R"):
            b = bounds(part)
            print(f"  {name:<18} 前後 {b[0][0]:.2f}～{b[0][1]:.2f}  左右 {b[1][0]:.2f}～{b[1][1]:.2f}  上下 {b[2][0]:.2f}～{b[2][1]:.2f}")
    print(f"EXPLODE_OVERLAP {exploded_overlaps(nodes, spec) or '無'}")


def run(build):
    """build.py 的入口。Blender 背景模式遇到例外仍可能回傳 0，這裡明確以非零碼結束。"""
    here = os.path.dirname(os.path.abspath(sys.modules["__main__"].__file__ if hasattr(sys.modules["__main__"], "__file__")
                                           else sys.argv[sys.argv.index("--python") + 1]))
    try:
        export(build(), here)
    except Exception:
        import traceback
        traceback.print_exc()
        sys.stdout.flush()
        sys.exit(1)

// 改自 Moh4696/open-3d-skills 的 exploded-view/assets/explode.js（commit abb53d2，MIT，見 explode.LICENSE.txt）。
// 修改：每個零件用自己的材質（isolateMaterials）、高亮可完整還原（Tint）、拖曳不算點擊、標籤可個別隱藏。
//
// Exploded views for any three.js assembly: staged explode, x-ray, section cut, pinned labels
// with leader lines, and hover/click picking.
//
//   import { Exploder, Labels, Xray, Section, Picker } from "./explode.js";
//   const ex = new Exploder(motor, { axis: new THREE.Vector3(1, 0, 0) });   // parts = motor.children
//   ex.set(0.6);                                 // 0 = assembled, 1 = fully exploded
//   const labels = new Labels(document.querySelector(".labels"), camera, canvas);
//   labels.add(rotor, "Rotor", { anchor: [0, 0.4, 0] });
//   // every frame, after rendering: labels.update();
//
// Per-part options on part.userData:
//   explode: [x, y, z]  offset at full explosion (overrides the computed direction)
//   stage: n            parts with lower stages move first (outer shells before inner parts)
//   shell: true         an outer casing: x-ray makes it ghostly, the section cut opens it
import * as THREE from "three";

// GLB 的零件常共用材質；不分開的話，透視與高亮會影響別的零件
export function isolateMaterials(parts) {
  for (const part of parts) {
    const own = new Map();
    const copy = (m) => { if (!own.has(m)) own.set(m, m.clone()); return own.get(m); };
    part.traverse((o) => { if (o.isMesh) o.material = Array.isArray(o.material) ? o.material.map(copy) : copy(o.material); });
  }
}

const shown = (o) => { for (; o; o = o.parent) if (!o.visible) return false; return true; };
const smooth = (t) => t * t * (3 - 2 * t);
const _v = new THREE.Vector3(), _b = new THREE.Box3();

export class Exploder {
  constructor(root, { parts = null, axis = null, spread = 1, center = null } = {}) {
    this.root = root;
    this.parts = parts || [...root.children];
    root.updateMatrixWorld(true);
    const all = new THREE.Box3().setFromObject(root);
    const c = center ? new THREE.Vector3(...center) : all.getCenter(new THREE.Vector3());
    const size = all.getSize(new THREE.Vector3()).length();
    const stages = new Set();
    this.items = this.parts.map((p) => {
      const home = p.position.clone();
      let off;
      if (p.userData.explode) off = new THREE.Vector3(...p.userData.explode);
      else {
        // away from the assembly centre (along `axis` if given), scaled by distance from it
        const pc = _b.setFromObject(p).getCenter(_v).clone();
        const d = pc.sub(c);
        if (axis) d.copy(axis).multiplyScalar(d.dot(axis));
        off = d.lengthSq() < 1e-8 ? new THREE.Vector3(0, size * 0.25, 0) : d.multiplyScalar(spread * 1.2);
        if (p.parent) off.applyQuaternion(p.parent.getWorldQuaternion(new THREE.Quaternion()).invert());
      }
      const stage = p.userData.stage ?? 0;
      stages.add(stage);
      return { p, home, off, stage };
    });
    this.stages = [...stages].sort((a, b) => a - b);
    this.t = 0;
  }

  // staged: each stage gets its own window of t, overlapping by half, so outer parts lead
  set(t) {
    this.t = THREE.MathUtils.clamp(t, 0, 1);
    const n = this.stages.length, w = n > 1 ? 2 / (n + 1) : 1;
    for (const it of this.items) {
      const i = this.stages.indexOf(it.stage), start = n > 1 ? i * w / 2 : 0;
      const k = smooth(THREE.MathUtils.clamp((this.t - start) / w, 0, 1));
      it.p.position.copy(it.home).addScaledVector(it.off, k);
    }
  }
}

// HTML labels pinned to points on parts, laid out in two columns beside the model with
// leader lines, so they never cover the thing they name. Container must overlay the canvas.
export class Labels {
  constructor(container, camera, canvas, { margin = 24, gap = 6 } = {}) {
    Object.assign(this, { container, camera, canvas, margin, gap, items: [], compact: false, near: null, far: false });
    container.style.pointerEvents = "none";
    this.svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    Object.assign(this.svg.style, { position: "absolute", inset: "0", width: "100%", height: "100%", overflow: "visible" });
    container.appendChild(this.svg);
  }

  add(object, text, { anchor = [0, 0, 0], note = "" } = {}) {
    const el = document.createElement("div");
    el.className = "label";
    el.innerHTML = `<b></b>${note ? "<span></span>" : ""}`;
    el.querySelector("b").textContent = text;
    if (note) el.querySelector("span").textContent = note;
    Object.assign(el.style, { position: "absolute", left: "0", top: "0", whiteSpace: "nowrap" });
    const line = document.createElementNS("http://www.w3.org/2000/svg", "path");
    line.setAttribute("class", "leader");
    this.container.appendChild(el);
    this.svg.appendChild(line);
    const item = { object, el, line, anchor: new THREE.Vector3(...anchor), focus: false, hidden: false };
    this.items.push(item);
    return item;
  }

  update() {
    const r = this.canvas.getBoundingClientRect();
    const mid = r.width / 2;
    const shown = [];
    for (const it of this.items) {
      _v.copy(it.anchor);
      it.object.localToWorld(_v);
      _v.project(this.camera);
      const visible = !it.hidden && it.object.visible && _v.z < 1 && Math.abs(_v.x) < 1.05 && Math.abs(_v.y) < 1.05;
      it.el.style.display = it.line.style.display = visible ? "" : "none";
      if (!visible) continue;
      it.sx = (_v.x * 0.5 + 0.5) * r.width;
      it.sy = (-_v.y * 0.5 + 0.5) * r.height;
      it.h = it.el.offsetHeight || 20;
      it.w = it.el.offsetWidth || 80;
      shown.push(it);
    }
    if (this.compact) return this.updateCompact(shown, r);
    // two columns; within each, keep the anchors' vertical order and push apart overlaps
    for (const left of [true, false]) {
      const col = shown.filter((it) => (it.sx < mid) === left).sort((a, b) => a.sy - b.sy);
      let y = this.margin;
      for (const it of col) { it.ly = Math.max(it.sy - it.h / 2, y); y = it.ly + it.h + this.gap; }
      const over = y - this.gap - (r.height - this.margin);
      if (over > 0) for (const it of col) it.ly -= over;   // shift the column up if it runs off
      for (const it of col) {
        // near = [左, 右]：模型在畫面上的範圍；有給就把標籤放在模型旁邊
        const x = left ? Math.max(this.margin, (this.near?.[0] ?? 0) - it.w - 40) : Math.min(r.width - this.margin - it.w, (this.near?.[1] ?? Infinity) + 40);
        it.el.style.transform = `translate(${x}px, ${it.ly}px)`;
        it.el.style.textAlign = left ? "left" : "right";
        const ex = left ? x + it.w + 6 : x - 6, ey = it.ly + it.h / 2;
        const bend = left ? ex + 18 : ex - 18;
        it.line.setAttribute("d", `M${ex},${ey} L${bend},${ey} L${it.sx},${it.sy}`);
        it.el.classList.toggle("focus", it.focus);
        it.line.classList.toggle("focus", it.focus);
      }
    }
  }

  // small screens: a tag beside each part; the focused one first, those that don't fit are skipped
  updateCompact(shown, r) {
    const placed = [];
    for (const it of [...shown].sort((a, b) => b.focus - a.focus)) {
      const { sx, sy, w, h } = it;
      it.el.classList.toggle("focus", it.focus);
      it.line.classList.toggle("focus", it.focus);
      // far：旁邊擠不下就往外找，不略過
      const spots = (this.far ? [12, 40, 70, 100] : [12]).flatMap((d) => [[sx - w / 2, sy - h - d], [sx - w / 2, sy + d], [sx + d, sy - h / 2], [sx - w - d, sy - h / 2]]);
      const clamp = (v, size, max) => Math.min(Math.max(v, 4), max - size - 4);
      const free = ([x, y]) => placed.every((q) => x > q.x + q.w + 3 || q.x > x + w + 3 || y > q.y + q.h + 3 || q.y > y + h + 3);
      const spot = spots.map(([x, y]) => [clamp(x, w, r.width), clamp(y, h, r.height)]).find(free);
      it.el.style.display = it.line.style.display = spot ? "" : "none";
      if (!spot) continue;
      const [x, y] = spot;
      placed.push({ x, y, w, h });
      it.el.style.transform = `translate(${x}px, ${y}px)`;
      it.line.setAttribute("d", `M${Math.min(Math.max(sx, x), x + w)},${Math.min(Math.max(sy, y), y + h)} L${sx},${sy}`);
    }
  }
}

// X-ray: shells turn into faint, depth-sorted glass so the inside shows; other parts stay solid
export class Xray {
  constructor(root) {
    this.mats = [];
    root.traverse((o) => {
      if (!o.isMesh) return;
      let shell = false;
      for (let p = o; p; p = p.parent) if (p.userData.shell) shell = true;
      if (!shell) return;
      for (const m of [].concat(o.material)) if (!this.mats.find((e) => e.m === m)) this.mats.push({ m, opacity: m.opacity, transparent: m.transparent, depthWrite: m.depthWrite });
    });
    this.on = false;
  }
  set(on, opacity = 0.14) {
    this.on = on;
    for (const e of this.mats) {
      e.m.transparent = on || e.transparent;
      e.m.opacity = on ? opacity : e.opacity;
      e.m.depthWrite = on ? false : e.depthWrite;
      e.m.needsUpdate = true;
    }
  }
}

// Section cut: a clipping plane through the shells. renderer.localClippingEnabled must be true.
export class Section {
  constructor(root, normal = [0, 0, -1]) {
    this.plane = new THREE.Plane(new THREE.Vector3(...normal), 1e6);
    this.mats = new Set();
    root.traverse((o) => {
      if (!o.isMesh) return;
      let shell = false;
      for (let p = o; p; p = p.parent) if (p.userData.shell) shell = true;
      if (shell) for (const m of [].concat(o.material)) { m.clippingPlanes = [this.plane]; m.clipShadows = true; m.side = THREE.DoubleSide; this.mats.add(m); }
    });
  }
  // offset along the normal; Infinity (or null) switches the cut off
  set(offset) { this.plane.constant = offset == null || !isFinite(offset) ? 1e6 : offset; }
}

// 高亮：一開始就記住每個材質的原色，之後永遠由原色計算，不會殘留
export class Tint {
  constructor(parts, color = "#ff5a36") {
    this.glow = new THREE.Color(color);
    this.base = new Map();
    for (const part of parts) part.traverse((o) => { if (o.isMesh) for (const m of [].concat(o.material)) if (m.emissive) this.base.set(m, m.emissive.clone()); });
  }
  set(part, amount) {
    part?.traverse((o) => { if (o.isMesh) for (const m of [].concat(o.material)) if (this.base.has(m)) m.emissive.copy(this.base.get(m)).lerp(this.glow, amount); });
  }
}

// Hover and click selection of whole parts. 移動超過 6px 視為拖曳，不觸發點選
export class Picker {
  constructor(canvas, camera, parts, { onPick = null, onHover = null, isCut = null } = {}) {
    Object.assign(this, { canvas, camera, parts, isCut });
    this.ray = new THREE.Raycaster();
    this.hot = null;
    let down = null;
    const hover = (p) => { if (p === this.hot) return; this.hot = p; canvas.style.cursor = p ? "pointer" : ""; onHover && onHover(p); };
    canvas.addEventListener("pointerdown", (e) => { down = { x: e.clientX, y: e.clientY, far: false }; });
    canvas.addEventListener("pointermove", (e) => {
      if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) down.far = true;
      if (e.pointerType === "mouse" && !e.buttons) hover(this.at(e.clientX, e.clientY));
    });
    canvas.addEventListener("pointerleave", () => hover(null));
    canvas.addEventListener("click", (e) => { const dragged = down?.far; down = null; if (!dragged && onPick) onPick(this.at(e.clientX, e.clientY)); });
  }
  at(clientX, clientY) {
    const r = this.canvas.getBoundingClientRect();
    this.ray.setFromCamera(new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1), this.camera);
    const hit = this.ray.intersectObjects(this.parts, true).find((h) => shown(h.object) && !([].concat(h.object.material)[0].opacity < 0.3) && !this.isCut?.(h));
    let o = hit?.object;
    while (o && !this.parts.includes(o)) o = o.parent;
    return o ?? null;
  }
}

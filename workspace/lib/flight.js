// 飛行模式：天空、收放、動作。只有 parts.json 填了 motions 的裝備才會用到。
// 轉軸來自模型（build.py 的 hinge／child），角度來自 parts.json。
import * as THREE from 'three';
import { makeRunway } from './runway.js';

const smooth = (t) => t * t * (3 - 2 * t);
const rad = THREE.MathUtils.degToRad;
const TRAVEL = 1.6; // 收放、開合所需秒數
const ROLL = 6; // 滾轉一次的秒數
const HOLD = 0.2; // 減少動態時，滾轉停在這個時間點
const envelope = (u) => Math.sin(2 * Math.PI * u) * Math.sin(Math.PI * u);

export class Flight {
  constructor({ root, spec, centre, span, reduced, floor, paper }) {
    Object.assign(this, { root, centre, span, reduced, flying: false, fly: 0, time: 0 });
    this.items = new Map();
    const find = (move) => {
      const part = spec.parts.find((p) => p.id === move.part);
      return (part.mirror ? ['_L', '_R'] : ['']).map((side, i) => {
        const name = `${move.part}${side}${move.child ? `__${move.child}` : ''}`;
        const node = root.getObjectByName(name);
        if (!node?.userData.hinge) throw new Error(`模型的 ${name} 沒有轉軸`);
        if (!this.items.has(node)) {
          node.updateWorldMatrix(true, false);
          const pivot = node.parent.worldToLocal(new THREE.Vector3(...node.userData.hinge));
          this.items.set(node, { node, home: node.position.clone(), pivot, axis: new THREE.Vector3(...node.userData.axis).normalize(), angle: 0, shift: new THREE.Vector3() });
        }
        const [f, s, z] = move.shift ?? [0, 0, 0];
        return { item: this.items.get(node), angle: rad(move.angle) * (move.opposite && i ? -1 : 1), shift: new THREE.Vector3(i ? -s : s, z, f) };
      });
    };
    this.stow = (spec.motions.stow ?? []).flatMap(find);
    this.actions = spec.motions.actions.map((def) => ({ def, moves: (def.moves ?? []).flatMap(find), on: false, v: 0, flame: def.flame ? this.makeFlame(def.flame) : null }));
    const { runway } = spec.motions;
    this.runway = runway ? makeRunway(runway, span) : null;
    this.floor = floor;
    this.seq = null;
    this.rate = 1;
    this.paused = false;
    this.drift = runway ? 0 : 1;
    if (runway) {
      const [f, s, z] = runway.axle;
      this.axle = new THREE.Vector3(s, z, f);
      this.flaps = runway.flaps.flatMap(find);
      this.brake = this.actions.find((a) => a.def.id === runway.brake);
      this.burner = this.actions.find((a) => a.def.id === runway.burner);
    }
    this.sky = this.makeSky(paper);
  }

  // 收放與回正完成前保留「略過」，姿勢仍由巡航動作控制。
  get ready() { return this.fly === this.goal(false) && this.actions.every((a) => a.v === 0); }
  get sample() { return this.seq && this.ready ? this.runway.state(this.seq.mode, this.seq.t) : null; }
  get groundY() { return this.floor - (this.sample?.height ?? 0); }
  get isHome() { return !this.seq && this.fly === 0 && this.actions.every((a) => a.v === 0); }
  // held：正在拆解，一切要回到原位
  goal(held) { return this.flying && !held && this.seq?.mode !== 'takeoff' ? 1 : 0; }
  idle(held) { return !this.seq && this.fly === this.goal(held) && this.actions.every((a) => a.v === this.want(a, held)); }
  want(a, held) { return a.on && this.goal(held) ? (a.def.roll && this.reduced ? HOLD : 1) : 0; }

  setFlying(on) {
    if (this.seq) { this.finish(); return; }
    if (this.runway && !this.reduced) {
      this.cancel();
      this.seq = { mode: on ? 'takeoff' : 'landing', t: 0 };
      this.sky.visible = this.flying = true;
      return;
    }
    this.flying = on;
    this.sky.visible = on;
    if (!on) this.cancel();
  }
  finish() {
    this.sky.visible = this.flying = this.seq.mode === 'takeoff';
    this.seq = null;
    this.paused = false;
    this.drift = 0;
    this.cancel();
    this.snap(false);
  }
  seek(mode, t) {
    this.cancel();
    this.seq = mode ? { mode, t } : null;
    this.paused = this.sky.visible = this.flying = !!mode;
    this.drift = 0;
    this.snap(false);
  }
  cancel() { for (const a of this.actions) a.on = false; }
  press(a) { a.on = a.def.roll && !this.reduced ? true : !a.on; }

  step(dt, held) {
    if (held && this.seq) this.finish();
    if (held) this.cancel();
    if (this.paused) return;
    if (this.reduced) { this.snap(held); return; }
    if (this.seq) dt *= this.rate;
    this.time += dt;
    // 避免逐幀加總的尾差讓收輪角度已到位，進度卻比 1 少一點。
    const toward = (v, to, rate) => (Math.abs(to - v) <= rate + 1e-12 ? to : v + Math.sign(to - v) * rate);
    if (this.runway) this.drift = this.seq ? toward(this.drift, 0, dt) : toward(this.drift, this.goal(held), dt / 1.5);
    if (this.seq && this.ready) {
      this.seq.t += dt;
      if (this.seq.t >= this.runway.duration[this.seq.mode]) this.finish();
      return;
    }
    this.fly = toward(this.fly, this.goal(held), dt / TRAVEL);
    for (const a of this.actions) {
      if (!a.def.roll) { a.v = toward(a.v, this.want(a, held), dt / (TRAVEL * 0.6)); continue; }
      // 淡出時保留新的滾轉要求，等回正後再從零開始。
      if (a.on && a.fade === undefined) { a.v += dt / ROLL; if (a.v >= 1) { a.v = 0; a.on = false; } }
      else if (a.v) { // 中途取消：從目前的傾斜平順回正
        a.fade = (a.fade ?? 1) - dt / 0.8;
        if (a.fade <= 0) { a.v = 0; a.fade = undefined; }
      }
    }
  }
  snap(held) {
    if (held && this.seq) this.finish();
    this.fly = this.goal(held);
    for (const a of this.actions) { a.v = this.want(a, held); a.fade = undefined; }
  }

  neutral() {
    for (const it of this.items.values()) { it.node.position.copy(it.home); it.node.quaternion.identity(); it.node.visible = true; }
    this.root.position.set(0, 0, 0);
    this.root.quaternion.identity();
    for (const a of this.actions) if (a.flame) a.flame.visible = false;
  }

  // 依目前進度擺姿勢；只在完全組合時呼叫
  pose() {
    this.neutral();
    if (this.isHome) return;
    for (const it of this.items.values()) { it.angle = 0; it.shift.set(0, 0, 0); }
    const add = (moves, k) => { for (const m of moves) { m.item.angle += m.angle * k; m.item.shift.addScaledVector(m.shift, k); } };
    const s = this.sample, fly = smooth(this.fly);
    const stow = s?.stow ?? fly;
    add(this.stow, stow);
    if (s) add(this.flaps, s.flaps);
    if (s && this.brake) add(this.brake.moves, s.brake);
    let roll = 0;
    for (const a of this.actions) {
      if (a.def.roll && a.v) {
        const fade = a.fade ?? 1;
        roll += rad(a.def.roll) * envelope(a.v) * 1.3 * fade;
        // 翼面偏轉跟著滾轉的快慢走，不是跟著傾斜角度走
        add(a.moves, THREE.MathUtils.clamp((envelope(a.v + 0.01) - envelope(a.v - 0.01)) / 0.02 / 4.5, -1, 1) * fade);
      } else {
        const k = smooth(a.v);
        add(a.moves, k);
        const power = s && a === this.burner && !a.v ? s.burner : k;
        if (a.flame && power) {
          a.flame.visible = true;
          a.flame.scale.set(1, 1, 0.15 + 0.85 * power);
          a.flame.material.uniforms.time.value = this.reduced ? 0 : this.time;
          a.flame.material.uniforms.power.value = power;
        }
      }
    }
    const v = new THREE.Vector3();
    for (const it of this.items.values()) {
      it.node.quaternion.setFromAxisAngle(it.axis, it.angle);
      it.node.position.copy(v.copy(it.home).sub(it.pivot).applyQuaternion(it.node.quaternion)).add(it.pivot).add(it.shift);
    }
    if (stow === 1) for (const m of this.stow) m.item.node.visible = false;
    const t = this.reduced ? 0 : this.time;
    const drift = fly * this.drift, pivot = s?.pitch ? this.axle : this.centre;
    this.root.quaternion.setFromEuler(new THREE.Euler(rad(0.7) * Math.sin(t * 0.7) * drift - rad(s?.pitch ?? 0), 0, roll + rad(1.3) * Math.sin(t * 0.5) * drift));
    this.root.position.copy(pivot).sub(v.copy(pivot).applyQuaternion(this.root.quaternion));
    this.root.position.y += this.span * 0.004 * Math.sin(t * 0.9) * drift;
  }

  makeFlame({ at: [f, s, z], radius, length }) {
    const g = new THREE.CylinderGeometry(radius * 0.25, radius, length, 32, 24, true).rotateX(-Math.PI / 2).translate(0, 0, -length / 2);
    const mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      uniforms: { time: { value: 0 }, power: { value: 0 }, len: { value: length } },
      vertexShader: 'uniform float len; varying float k; varying vec3 n; varying vec3 e; void main(){ k = -position.z / len; vec4 p = modelViewMatrix * vec4(position, 1.0); n = normalize(normalMatrix * normal); e = normalize(-p.xyz); gl_Position = projectionMatrix * p; }',
      fragmentShader: `uniform float time, power; varying float k; varying vec3 n; varying vec3 e;
        void main() {
          float core = pow(abs(dot(normalize(n), e)), 1.6);
          float rings = 0.72 + 0.28 * cos(k * 34.0);
          float flick = 0.92 + 0.08 * sin(time * 47.0 + k * 11.0);
          vec3 c = mix(vec3(0.75, 0.82, 1.0), vec3(1.0, 0.45, 0.14), smoothstep(0.0, 0.55, k));
          gl_FragColor = vec4(c * 1.5, core * rings * flick * pow(1.0 - k, 1.3) * power);
          #include <colorspace_fragment>
        }`,
    }));
    mesh.position.set(s, z, f);
    mesh.visible = false;
    mesh.renderOrder = 5;
    this.root.add(mesh);
    return mesh;
  }

  // 從雲層上方看：地平線以上是藍天，以下是流動的雲
  makeSky(paper) {
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(this.span * 8, 48, 32), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, depthTest: false, uniforms: { time: { value: 0 }, fade: { value: 1 }, paper: { value: paper } },
      vertexShader: 'varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `uniform float time, fade; uniform vec3 paper; varying vec3 d;
        float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
        float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += a * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 7.3; a *= 0.5; } return s; }
        void main() {
          vec3 v = normalize(d), haze = vec3(0.72, 0.83, 0.92), c;
          if (v.y > 0.0) c = mix(haze, vec3(0.20, 0.44, 0.76), pow(v.y, 0.6));
          else {
            vec2 p = v.xz / (-v.y + 0.10) * 1.5 + vec2(0.0, time * 0.22);
            float cloud = smoothstep(0.40, 0.72, fbm(p)), shade = smoothstep(0.35, 0.8, fbm(p + vec2(0.10, 0.07)));
            c = mix(mix(haze, vec3(0.33, 0.56, 0.78), smoothstep(0.0, 0.5, -v.y)), mix(vec3(0.97), vec3(0.80, 0.86, 0.92), shade), cloud * 0.9);
            c = mix(haze, c, smoothstep(0.0, 0.16, -v.y));
          }
          gl_FragColor = vec4(mix(paper, c, fade), 1.0);
        }`,
    }));
    mesh.renderOrder = -10;
    mesh.frustumCulled = false;
    mesh.visible = false;
    return mesh;
  }
}

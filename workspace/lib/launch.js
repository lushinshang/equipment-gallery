// 火箭情境：起飛、熱分離、推進器夾回、上段夾回。只有 parts.json 填了 launch 的裝備才會用到。
// 誰在什麼時候該在哪裡由 timeline.js 算；這裡只負責擺姿勢、畫火焰、煙霧、天空與地面。
import * as THREE from 'three';
import { FADE, locate, makeTimeline } from './timeline.js';

const rad = THREE.MathUtils.degToRad;
const shader = (vertexShader, fragmentShader, uniforms) => new THREE.ShaderMaterial({ ...GLOW, uniforms, vertexShader, fragmentShader });
const VEIL = 0.35; // 進出情境時淡出、淡入各幾秒
const HAZE = 'const vec3 haze = vec3(0.76, 0.85, 0.92);';
const NOISE = `
  float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
  float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { s += a * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 7.3; a *= 0.5; } return s; }`;
// 顏色本身會發光，又能蓋住後面的亮背景
const GLOW = { transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor };

export class Launch {
  constructor({ root, spec, reduced, floor }) {
    Object.assign(this, { reduced, floor, time: 0, mode: null, t: 0, veil: 0, pending: undefined, paused: false, shot: 0 });
    const def = this.def = spec.launch;
    this.modes = def.modes.map((m) => ({ def: m }));
    this.line = makeTimeline(def);
    this.group = new THREE.Group();
    this.group.visible = false;
    this.items = [];
    const bodyOf = (id) => ['booster', 'ship'].find((b) => def[b].parts.includes(id)) ?? 'ground';
    for (const p of spec.parts) for (const side of p.mirror ? ['_L', '_R'] : ['']) this.add(root, `${p.id}${side}`, bodyOf(p.id));
    const joint = (name, factor = 1) => {
      const node = root.getObjectByName(name), item = this.items.find((i) => i.node === node) ?? this.add(root, name, null);
      if (!node?.userData.hinge) throw new Error(`模型的 ${name} 沒有轉軸`);
      node.updateWorldMatrix(true, false);
      item.pivot = node.parent.worldToLocal(new THREE.Vector3(...node.userData.hinge));
      item.axis = new THREE.Vector3(...node.userData.axis).normalize();
      return { item, factor };
    };
    this.arms = ['Left', 'Right'].map((c) => joint(`${def.tower.arms}__${c}`));
    this.carriage = this.items.find((i) => i.node.name === def.tower.arms);
    this.qd = joint(def.tower.umbilical.part, def.tower.umbilical.angle);
    this.flaps = def.ship.flaps.flatMap((f) => ['_L', '_R'].map((s) => joint(f.part + s, f.angle)));
    this.body = { booster: new THREE.Matrix4(), ship: new THREE.Matrix4(), ground: new THREE.Matrix4() };
    this.fire = { booster: this.makeFire(def.booster), ship: this.makeFire(def.ship) };
    this.trench = this.makeTrench(def.tower.trench);
    this.smoke = this.makeSmoke();
    this.sky = this.makeSky();
    this.land = this.makeLand();
  }
  add(root, name, body) {
    const node = root.getObjectByName(name);
    if (!node) throw new Error(`模型缺少 ${name}`);
    const item = { node, body, home: node.position.clone(), angle: 0, pivot: null, axis: null };
    this.items.push(item);
    return item;
  }

  get duration() { return this.mode ? this.line.duration(this.mode.def.id) : 0; }
  get sample() { return this.mode ? this.line.state(this.mode.def.id, this.t) : null; }
  get playing() { return !!this.mode && !this.reduced && !this.paused && this.t < this.duration; }
  get isHome() { return !this.mode && this.pending === undefined; }
  get cover() { return Math.max(this.veil, this.sample?.cover ?? 0); }
  idle(held) { return this.pending === undefined && !this.veil && !this.playing && !(held && this.mode); }
  // 目前的字幕：完整飛行沿用各段的字幕
  get steps() { return this.stepsOf(this.mode?.def.id); }
  stepsOf(id) {
    if (!id) return [];
    if (id !== 'full') return this.modes.find((m) => m.def.id === id).def.steps;
    const out = [];
    for (let t = 0; t < this.line.duration('full');) {
      const { scene, start } = locate('full', t);
      const steps = scene ? this.stepsOf(scene) : [this.modes.find((m) => m.def.id === 'full').def.card];
      // 每段結尾會淡出，定格要避開
      const last = scene === 'ship-catch' ? Infinity : scene ? this.line.duration(scene) - FADE : steps[0].length;
      out.push(...steps.map((s) => ({ ...s, card: !scene, t: start + s.t, still: start + Math.min(s.still, last) })));
      t = start + (scene ? this.line.duration(scene) : steps[0].length) + 1e-6;
    }
    return out;
  }
  get stepIndex() { return Math.max(0, this.steps.findLastIndex((s) => s.t <= this.t + 1e-6)); }

  press(m) { this.go((this.pending === undefined ? this.mode : this.pending) === m ? null : m); } // 換場途中以剛按的為準
  go(m) {
    this.paused = false;
    this.pending = m;
    if (this.reduced) this.enter();
  }
  enter() {
    this.mode = this.pending;
    this.pending = undefined;
    this.shot++;
    this.t = this.mode && this.reduced ? this.steps[0].still : 0;
  }
  // 減少動態：一步一張靜止畫面
  next() {
    const i = this.stepIndex + 1;
    if (i >= this.steps.length) this.go(null);
    else this.t = this.steps[i].still;
  }
  seek(id, t) {
    this.snap(true);
    this.pending = this.modes.find((m) => m.def.id === id) ?? null;
    this.enter();
    this.t = t;
    this.paused = !!this.mode;
  }
  step(dt, held) {
    if (this.reduced) { if (held) this.snap(true); return; }
    if (held && this.mode && this.pending !== null) this.go(null);
    this.time += dt;
    if (this.pending !== undefined) {
      this.veil = Math.min(1, this.veil + dt / VEIL);
      if (this.veil === 1) this.enter();
      return;
    }
    this.veil = Math.max(0, this.veil - dt / VEIL);
    if (this.playing) this.t = Math.min(this.duration, this.t + dt);
  }
  snap(held) {
    if (!held) return;
    this.mode = null;
    this.pending = undefined;
    this.veil = this.t = 0;
    this.paused = false;
  }

  neutral() {
    for (const it of this.items) { it.node.position.copy(it.home); it.node.quaternion.identity(); it.node.visible = true; it.angle = 0; }
    this.group.visible = false;
  }
  // 依目前進度擺姿勢；只在完全組合時呼叫
  pose() {
    this.neutral();
    const s = this.sample;
    if (!s) return;
    this.group.visible = true;
    const place = (name, body) => {
      const ref = this.def[name].ref, turn = new THREE.Matrix4().makeRotationX(rad(body.pitch));
      this.body[name].makeTranslation(0, body.z, body.f).multiply(turn).multiply(new THREE.Matrix4().makeTranslation(0, -ref, 0));
    };
    for (const name of ['booster', 'ship']) {
      const fire = this.fire[name];
      fire.group.visible = !!s[name] && s.lit[name] > 0;
      if (!s[name]) continue;
      place(name, s[name]);
      fire.group.matrix.copy(this.body[name]);
      this.setFire(fire, s.lit[name], s, name);
    }
    for (const a of this.arms) a.item.angle = rad(s.arms);
    this.qd.item.angle = rad(this.qd.factor) * s.qd;
    for (const f of this.flaps) f.item.angle = rad(f.factor) * s.flaps;
    const m = new THREE.Matrix4(), turn = new THREE.Matrix4(), scale = new THREE.Vector3();
    for (const it of this.items) {
      m.makeTranslation(it.home);
      if (it.angle) m.premultiply(turn.makeTranslation(it.pivot).multiply(new THREE.Matrix4().makeRotationAxis(it.axis, it.angle)).multiply(new THREE.Matrix4().makeTranslation(it.pivot.clone().negate())));
      if (it.body && it.body !== 'ground') m.premultiply(this.body[it.body]);
      m.decompose(it.node.position, it.node.quaternion, scale);
      if (it.body) it.node.visible = it.body === 'ground' ? s.ground : !!s[it.body];
    }
    this.carriage.node.position.y += s.raise;
    this.sky.material.uniforms.space.value = s.space;
    this.sky.material.uniforms.drift.value = this.reduced ? 0 : this.t;
    this.land.visible = s.ground;
    this.setSmoke(s.smoke);
    for (const { visible, material: { uniforms: u } } of this.trench.map((x) => { x.visible = s.trench > 0; return x; })) {
      if (!visible) continue;
      u.power.value = Math.min(1, s.trench * 1.4);
      u.len.value = 10 + 34 * s.trench;
      u.time.value = this.reduced ? 0 : this.time;
    }
  }

  // ---------------------------------------------------------------- 火焰
  // 每具引擎一小段，合併成一次繪製；外加一條合流的長尾焰
  makeFire({ engines }) {
    const spots = engines.flatMap((e) => e.angles.map((a) => ({ f: e.ring * Math.cos(rad(a)), s: e.ring * Math.sin(rad(a)), z: e.z, r: e.radius })));
    const geo = new THREE.InstancedBufferGeometry().copy(new THREE.CylinderGeometry(1, 0.45, 1, 12, 6, true).translate(0, -0.5, 0));
    const power = new THREE.InstancedBufferAttribute(new Float32Array(spots.length), 1).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('spot', new THREE.InstancedBufferAttribute(new Float32Array(spots.flatMap((p) => [p.s, p.z, p.f, p.r])), 4));
    geo.setAttribute('power', power);
    geo.instanceCount = spots.length;
    const jets = new THREE.Mesh(geo, shader(
      `attribute vec4 spot; attribute float power; uniform float len; varying float k, on; varying vec3 n, e;
       void main() { k = -position.y; on = power; vec3 p = spot.xyz + vec3(position.x * spot.w * 0.92, position.y * len * spot.w * power, position.z * spot.w * 0.92);
         vec4 v = modelViewMatrix * vec4(p, 1.0); n = normalize(normalMatrix * vec3(position.x, 0.0, position.z)); e = normalize(-v.xyz); gl_Position = projectionMatrix * v; }`,
      `uniform float time; varying float k, on; varying vec3 n, e;
       void main() { float core = pow(abs(dot(normalize(n), e)), 1.4), a = on * core * pow(1.0 - k, 0.8) * (0.9 + 0.1 * sin(time * 53.0 + k * 9.0));
         vec3 c = mix(vec3(0.90, 0.92, 1.0), vec3(1.0, 0.62, 0.30), smoothstep(0.1, 0.9, k)); gl_FragColor = vec4(c * 1.25 * a, a * 0.8);
         #include <colorspace_fragment>
       }`, { time: { value: 0 }, len: { value: 9 } }));
    const plume = this.makePlume();
    plume.position.y = Math.min(...spots.map((p) => p.z)) - 0.3;
    const group = new THREE.Group();
    group.matrixAutoUpdate = false;
    group.add(plume, jets);
    Object.assign(jets, { frustumCulled: false, renderOrder: 5, raycast: () => {} });
    this.group.add(group);
    return { group, jets, plume, power, spots };
  }
  // 合流的長尾焰：從原點往下噴
  makePlume() {
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 40, 24, true).translate(0, -0.5, 0), shader(
      `uniform float base, len, spread; varying float k, turn; varying vec3 n, e;
       void main() { k = -position.y; turn = atan(position.z, position.x); float r = base * (1.0 + spread * k) * (1.0 - 0.35 * smoothstep(0.0, 0.12, k) * (1.0 - smoothstep(0.12, 0.5, k)));
         vec4 v = modelViewMatrix * vec4(position.x * r, position.y * len, position.z * r, 1.0); n = normalize(normalMatrix * vec3(position.x, 0.0, position.z)); e = normalize(-v.xyz); gl_Position = projectionMatrix * v; }`,
      `uniform float time, power, space, len; varying float k, turn; varying vec3 n, e; ${NOISE}
       void main() { float core = pow(abs(dot(normalize(n), e)), 1.2 + space);
         float churn = 0.72 + 0.5 * noise(vec2(turn * 2.5, k * len * 0.10 - time * 9.0));
         float a = power * core * churn * smoothstep(0.0, 0.05, k) * pow(1.0 - k, 1.1);
         vec3 near = mix(vec3(1.0, 0.80, 0.55), vec3(0.80, 0.84, 1.0), space), far = mix(vec3(1.0, 0.36, 0.10), vec3(0.34, 0.44, 0.90), space);
         gl_FragColor = vec4(mix(near, far, smoothstep(0.0, 0.45, k)) * mix(0.95, 0.75, space) * a, a * mix(0.8, 0.35, space));
         #include <colorspace_fragment>
       }`, { time: { value: 0 }, power: { value: 0 }, space: { value: 0 }, base: { value: 1 }, len: { value: 1 }, spread: { value: 0 } }));
    Object.assign(mesh, { frustumCulled: false, renderOrder: 5, raycast: () => {} });
    return mesh;
  }
  // 導焰槽：點火時火焰從發射台下方往兩側噴出
  makeTrench({ side, z, radius }) {
    return [1, -1].map((d) => {
      const mesh = this.makePlume(), u = mesh.material.uniforms;
      mesh.position.set(d * side, z, 0);
      mesh.rotation.z = d * Math.PI / 2;
      u.base.value = radius;
      u.spread.value = 0.9;
      this.group.add(mesh);
      return mesh;
    });
  }
  setFire(fire, lit, s, name) {
    fire.spots.forEach((_, i) => fire.power.setX(i, THREE.MathUtils.clamp(lit - i, 0, 1)));
    fire.power.needsUpdate = true;
    const share = Math.min(1, lit / fire.spots.length), u = fire.plume.material.uniforms, time = this.reduced ? 0 : this.time;
    const on = Math.ceil(lit - 1e-6), reach = Math.max(0, ...fire.spots.slice(0, on).map((p) => Math.hypot(p.f, p.s) + p.r));
    // 熱分離時上段的尾焰先被推進器頂住，拉開後才伸長
    const room = name === 'ship' && s.scene === 'staging' ? THREE.MathUtils.clamp(s.gap / 30, 0.14, 1) : 1;
    u.base.value = reach * 0.9;
    u.len.value = (16 + 60 * Math.sqrt(share)) * (name === 'ship' ? (s.space ? 0.7 : 0.55) : 1) * room + 0.01;
    u.spread.value = s.space ? 2.2 : 0.35;
    u.power.value = Math.min(1, 0.55 + share) * Math.min(1, lit);
    u.space.value = s.space;
    u.time.value = fire.jets.material.uniforms.time.value = time;
    fire.jets.material.uniforms.len.value = name === 'ship' && s.scene === 'staging' ? 3 + 6 * room : 9;
  }

  // ---------------------------------------------------------------- 煙霧：位置完全由時間決定
  makeSmoke() {
    const count = 44, geo = new THREE.InstancedBufferGeometry().copy(new THREE.PlaneGeometry(1, 1));
    geo.instanceCount = count;
    const seed = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) seed.set([(i * 0.6180339) % 1, (i * 0.7548777) % 1, (i * 0.5698403) % 1, i / count], i * 4);
    geo.setAttribute('seed', new THREE.InstancedBufferAttribute(seed, 4));
    const mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { age: { value: 0 }, strength: { value: 0 }, floor: { value: this.floor } },
      vertexShader: `attribute vec4 seed; uniform float age, strength, floor; varying vec2 q; varying float a, shade;
        void main() { float t = max(0.0, age - seed.w * 2.6), side = seed.x < 0.5 ? -1.0 : 1.0;
          float far = (16.0 + 62.0 * seed.y) * (1.0 - exp(-t * 0.75)), size = (9.0 + 30.0 * (1.0 - exp(-t * 0.6))) * (0.7 + 0.6 * seed.z);
          vec3 at = vec3(side * far, floor + size * 0.30 + seed.z * 10.0 * (1.0 - exp(-t * 0.4)), (seed.z - 0.5) * (14.0 + far * 1.1));
          q = uv * 2.0 - 1.0; shade = 0.86 + 0.14 * seed.y; a = strength * smoothstep(0.0, 0.4, t) * (1.0 - smoothstep(4.0, 7.5, t));
          vec4 v = modelViewMatrix * vec4(at, 1.0); v.xy += position.xy * size; gl_Position = projectionMatrix * v; }`,
      fragmentShader: `varying vec2 q; varying float a, shade; ${NOISE}
        void main() { float d = length(q) + (noise(q * 2.7 + shade * 40.0) - 0.5) * 0.55, m = 1.0 - smoothstep(0.35, 0.95, d);
          if (m * a < 0.01) discard; gl_FragColor = vec4(vec3(shade + 0.08 * q.y), m * a * 0.62); }`,
    }));
    mesh.frustumCulled = false;
    mesh.renderOrder = 4;
    mesh.raycast = () => {};
    this.group.add(mesh);
    return mesh;
  }
  setSmoke(smoke) {
    this.smoke.visible = !!smoke && smoke.age > 0;
    if (!this.smoke.visible) return;
    this.smoke.material.uniforms.age.value = smoke.age;
    this.smoke.material.uniforms.strength.value = smoke.strength;
  }

  // ---------------------------------------------------------------- 天空與地面
  makeSky() {
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(1200, 40, 24), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, depthTest: false, uniforms: { space: { value: 0 }, drift: { value: 0 } },
      vertexShader: 'varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `uniform float space, drift; varying vec3 d; ${HAZE} ${NOISE}
        void main() { vec3 v = normalize(d), c;
          if (space < 0.5) c = mix(haze, vec3(0.30, 0.53, 0.80), pow(max(v.y, 0.0), 0.65));
          else { float y = v.y + 0.16; // 高空：地平線壓低，上面是暗藍，下面是雲與海
            if (y > 0.0) c = mix(vec3(0.62, 0.80, 0.95), mix(vec3(0.10, 0.22, 0.42), vec3(0.03, 0.06, 0.14), smoothstep(0.15, 0.7, y)), smoothstep(0.0, 0.16, y));
            else { vec2 p = v.xz / (0.06 - y) * 0.9 + vec2(0.0, drift * 0.05); float cloud = smoothstep(0.42, 0.75, fbm(p));
              c = mix(vec3(0.62, 0.80, 0.95), mix(vec3(0.16, 0.36, 0.58), vec3(0.92), cloud * 0.8), smoothstep(0.0, 0.2, -y)); } }
          gl_FragColor = vec4(c, 1.0); }`,
    }));
    Object.assign(mesh, { renderOrder: -10, frustumCulled: false, raycast: () => {} });
    this.group.add(mesh);
    return mesh;
  }
  // 海邊的平地：近處水泥地，前方是海。只畫正面，從下面看不擋住模型
  makeLand() {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(9000, 9000).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
      vertexShader: 'varying vec3 w; void main(){ w = (modelMatrix * vec4(position, 1.0)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0); }',
      fragmentShader: `varying vec3 w; ${HAZE} ${NOISE}
        void main() { vec2 p = w.xz; float far = length(cameraPosition - w);
          vec3 c = mix(vec3(0.60, 0.59, 0.49), vec3(0.52, 0.55, 0.43), smoothstep(0.35, 0.65, fbm(p * 0.018)));
          vec2 q = abs(p - vec2(0.0, -4.0)) - vec2(58.0, 46.0); float pad = 1.0 - smoothstep(-1.0, 1.0, max(q.x, q.y));
          c = mix(c, vec3(0.70, 0.69, 0.66) - 0.05 * noise(p * 0.4), pad);
          c *= 1.0 - 0.35 * exp(-dot(p, p) / 420.0);
          float shore = p.y - 330.0 - 40.0 * noise(vec2(p.x * 0.008, 3.0));
          c = mix(c, vec3(0.32, 0.52, 0.62), smoothstep(-6.0, 6.0, shore));
          gl_FragColor = vec4(mix(c, haze, smoothstep(350.0, 2400.0, far)), 1.0); }`,
    }));
    mesh.position.y = this.floor;
    Object.assign(mesh, { renderOrder: -6, raycast: () => {} });
    this.group.add(mesh);
    return mesh;
  }
}

// 車輛情境：道路行駛、能量流、開門、模組化組裝。只有 parts.json 填了 drive 的裝備才會用到。
// 轉軸來自模型（build.py 的 hinge／child），路徑、角度與速度來自 parts.json。
import * as THREE from 'three';

const smooth = (t) => t * t * (3 - 2 * t);
const rad = THREE.MathUtils.degToRad;
const toward = (v, to, rate) => (Math.abs(to - v) <= rate + 1e-12 ? to : v + Math.sign(to - v) * rate);
const world = ([f, s, z]) => new THREE.Vector3(s, z, f);
const TRAVEL = 1.1; // 開關門、淡入淡出所需秒數
const TURN = 0.5; // 能量流換方向所需秒數
const FLOW = 0.9; // 光點每秒走幾公尺
const OUT = new THREE.Color('#d9421c'), INTO = new THREE.Color('#0c8f4f'); // 由起點流出、反向流回

export class Drive {
  constructor({ root, spec, span, reduced, floor }) {
    Object.assign(this, { reduced, time: 0, angle: 0, mode: null });
    this.def = spec.drive;
    this.group = new THREE.Group();
    this.items = new Map();
    const find = ({ part: id, child, angle }) => {
      const part = spec.parts.find((p) => p.id === id);
      return (part.mirror ? ['_L', '_R'] : ['']).map((side) => {
        const name = `${id}${side}${child ? `__${child}` : ''}`, node = root.getObjectByName(name);
        if (!node?.userData.hinge) throw new Error(`模型的 ${name} 沒有轉軸`);
        if (!this.items.has(node)) {
          node.updateWorldMatrix(true, false);
          this.items.set(node, {
            node, home: node.position.clone(), angle: 0, axis: new THREE.Vector3(...node.userData.axis).normalize(),
            pivot: node.parent.worldToLocal(new THREE.Vector3(...node.userData.hinge)),
          });
        }
        return { item: this.items.get(node), angle: rad(angle ?? 0) };
      });
    };
    // 模組移動整個零件，不需要轉軸。車輪等有轉軸的零件也能登記在這裡。
    this.homes = new Map();
    const stepsOf = ({ groups }) => {
      const steps = [];
      for (const { name, parts, order, shift, mirror } of groups) {
        if (!order) continue; // 基準不動
        const step = steps[order - 1] ??= { names: new Set(), shifts: [] };
        step.names.add(name);
        for (const id of parts) {
          const part = spec.parts.find((p) => p.id === id);
          for (const side of part.mirror ? ['_L', '_R'] : ['']) {
            const node = root.getObjectByName(id + side), offset = world(shift);
            if (mirror && side === '_R') offset.x *= -1;
            // 世界座標的位移轉回父節點座標，只取旋轉與縮放。
            node.parent.updateWorldMatrix(true, false);
            offset.applyMatrix3(new THREE.Matrix3().setFromMatrix4(node.parent.matrixWorld).invert());
            this.homes.set(node, node.position.clone());
            step.shifts.push({ node, offset });
          }
        }
      }
      return steps;
    };
    this.wheels = (this.def.wheels ?? []).flatMap((w) => find(w).map((m) => ({ item: m.item, radius: w.radius })));
    this.modes = this.def.modes.map((def) => ({
      def, v: 0, reverse: false, dir: 1,
      moves: (def.moves ?? []).flatMap(find),
      steps: def.modules && stepsOf(def.modules),
      flows: (def.flows ?? []).map((f) => this.makeFlow(f, span, def.charge)),
    }));
    this.speed = 0;
    this.road = this.modes.some((m) => m.def.speed) ? this.makeRoad(span, floor) : null;
    this.show();
  }

  want(m) { return m === this.mode ? 1 : 0; }
  wantDir(m) { return m.reverse ? -1 : 1; }
  // 有東西持續在動（行駛、光點），畫面要一直重畫
  get live() { return !this.reduced && this.modes.some((m) => m.v && (m.def.speed || m.flows.length)); }
  get isHome() { return !this.mode && this.modes.every((m) => m.v === 0); }
  get split() { return this.modes.find((m) => m.steps && m.v); }
  get assembling() {
    const m = this.split;
    if (!m || this.mode) return ''; // 切到別的情境是快速收回，不逐一唸出
    const i = Math.min(m.steps.length - 1, Math.floor((1 - m.v) * m.steps.length));
    return `裝上：${[...m.steps[i].names].join('、')}`;
  }
  // 模組的縮放只在最後裝的那一段變化：先拉遠再分開，全部裝好才拉近，途中不會跑出畫面
  get zoom() { return this.modes.reduce((z, m) => z + ((m.def.zoom ?? 1) - 1) * smooth(m.steps ? Math.min(1, m.v * m.steps.length) : m.v), 1); }
  // held：正在拆解，一切要回到停放
  idle(held) { return !(held && this.mode) && this.modes.every((m) => m.v === this.want(m) && m.dir === this.wantDir(m)); }

  press(m) { this.set(this.mode === m ? null : m); }
  set(m) {
    if (m) m.reverse = false; // 每次進入都從正向開始
    this.mode = m;
  }
  step(dt, held) {
    if (held) this.mode = null;
    if (this.reduced) { this.snap(held); return; }
    this.time += dt;
    // 進出模組情境都先等上一個動作收完，反按同一個情境則直接沿原路折返。
    const wait = this.mode && this.modes.some((m) => m !== this.mode && m.v && (m.steps || this.mode.steps));
    for (const m of this.modes) {
      if (wait && m === this.mode) continue;
      let seconds = TRAVEL;
      if (m.steps) {
        const { duration } = m.def.modules;
        seconds = m === this.mode ? duration / 2 : held || this.mode ? TRAVEL : duration;
      }
      m.v = toward(m.v, this.want(m), dt / seconds);
      m.dir = toward(m.dir, this.wantDir(m), (2 * dt) / TURN);
      for (const f of m.flows) f.phase += FLOW * m.dir * dt;
    }
    const road = this.modes.find((m) => m.def.speed && m.v);
    if (!road) { this.speed = this.angle = 0; return; }
    if (this.mode === road) {
      this.stop = null;
      this.speed = toward(this.speed, road.reverse ? road.def.toggle.speed ?? road.def.speed : road.def.speed, dt * 6);
      this.angle += this.speed * dt;
    } else { // 離開時把剩下不到一圈滾完，停在原本的角度
      const round = this.wheels.length ? 2 * Math.PI * this.wheels[0].radius : 1;
      this.stop ??= { from: this.angle, to: Math.ceil(this.angle / round) * round, v: road.v };
      this.angle = THREE.MathUtils.lerp(this.stop.to, this.stop.from, smooth(road.v / this.stop.v));
    }
  }
  snap(held) {
    if (held) this.mode = null;
    this.angle = this.speed = 0;
    this.stop = null;
    for (const m of this.modes) { m.v = this.want(m); m.dir = this.wantDir(m); }
  }

  neutral() {
    for (const [node, home] of this.homes) node.position.copy(home);
    for (const it of this.items.values()) { it.node.position.copy(it.home); it.node.quaternion.identity(); it.angle = 0; }
    this.group.visible = false;
  }
  // 依目前進度擺姿勢；只在完全組合時呼叫
  pose() {
    this.neutral();
    this.show();
    // 換情境的交界也要精確停在原位，不用零角度繞轉軸算一次。
    if (!this.modes.some((m) => m.v)) return;
    const split = this.split;
    if (split) {
      // 每個順序各佔一段；組裝與分開共用同一條路徑。
      const done = (1 - split.v) * split.steps.length;
      split.steps.forEach(({ shifts }, i) => {
        const k = smooth(THREE.MathUtils.clamp(i + 1 - done, 0, 1));
        for (const { node, offset } of shifts) node.position.addScaledVector(offset, k);
      });
      return;
    }
    for (const m of this.modes) for (const { item, angle } of m.moves) item.angle += angle * smooth(m.v);
    for (const w of this.wheels) w.item.angle += this.angle / w.radius; // angle 是走過的距離
    const v = new THREE.Vector3();
    for (const it of this.items.values()) {
      it.node.quaternion.setFromAxisAngle(it.axis, it.angle % (2 * Math.PI));
      it.node.position.copy(v.copy(it.home).sub(it.pivot).applyQuaternion(it.node.quaternion)).add(it.pivot);
    }
  }
  show() {
    this.group.visible = !this.isHome;
    let road = 0;
    for (const m of this.modes) {
      if (m.def.speed) road = Math.max(road, smooth(m.v));
      for (const f of m.flows) this.placeDots(f, m);
    }
    if (this.road) {
      this.road.visible = road > 0;
      this.road.material.uniforms.fade.value = road;
      this.road.material.uniforms.travel.value = this.angle;
    }
  }

  // ---------------------------------------------------------------- 能量流
  makeFlow(def, span, charge) {
    const path = new THREE.CurvePath(), points = def.path.map(world);
    for (let i = 1; i < points.length; i++) path.add(new THREE.LineCurve3(points[i - 1], points[i]));
    const length = path.getLength(), r = span * 0.0062, count = Math.max(3, Math.round(length / (span * 0.034)));
    const look = { transparent: true, depthTest: false, depthWrite: false, toneMapped: false };
    // 減少動態時光點不動，改用箭頭標方向
    const shape = this.reduced ? new THREE.ConeGeometry(r * 1.25, r * 3.6, 12) : new THREE.SphereGeometry(r, 14, 10);
    const dots = new THREE.InstancedMesh(shape, new THREE.MeshBasicMaterial(look), count);
    const line = new THREE.Mesh(new THREE.TubeGeometry(path, points.length * 24, r * 0.3, 8), new THREE.MeshBasicMaterial(look));
    dots.renderOrder = 7;
    line.renderOrder = 6;
    dots.frustumCulled = false;
    this.group.add(line, dots);
    // 充電口亮起
    const halo = charge ? new THREE.Mesh(new THREE.SphereGeometry(r * 2.8, 24, 16), new THREE.MeshBasicMaterial({ ...look, color: INTO })) : null;
    if (halo) { halo.position.copy(points[0]); halo.renderOrder = 6; this.group.add(halo); }
    return { def, path, length, count, dots, line, halo, phase: 0 };
  }
  placeDots(f, m) {
    f.dots.visible = f.line.visible = m.v > 0;
    if (f.halo) {
      f.halo.visible = m.v > 0;
      f.halo.material.opacity = (this.reduced ? 0.5 : 0.45 + 0.2 * Math.sin(this.time * 3)) * smooth(m.v);
    }
    if (!m.v) return;
    const up = new THREE.Vector3(0, 1, 0), at = new THREE.Vector3(), q = new THREE.Quaternion(), size = new THREE.Vector3(), mat = new THREE.Matrix4();
    for (let i = 0; i < f.count; i++) {
      const u = THREE.MathUtils.euclideanModulo((i + 0.5) / f.count + f.phase / f.length, 1);
      f.path.getPointAt(u, at);
      q.setFromUnitVectors(up, f.path.getTangentAt(u).multiplyScalar(m.dir < 0 ? -1 : 1));
      size.setScalar(Math.min(1, Math.min(u, 1 - u) * f.count * 1.5)); // 兩端縮小，不會突然冒出來
      f.dots.setMatrixAt(i, mat.compose(at, q, size));
    }
    f.dots.instanceMatrix.needsUpdate = true;
    const colour = (m.def.charge ? INTO : OUT);
    f.dots.material.color.copy(colour).lerp(m.def.charge ? OUT : INTO, (1 - m.dir) / 2);
    f.line.material.color.copy(f.dots.material.color);
    f.dots.material.opacity = smooth(m.v);
    f.line.material.opacity = 0.35 * smooth(m.v);
  }

  // ---------------------------------------------------------------- 道路
  // 只畫正面：從車底往上看時不擋住底盤。左側是車道虛線，右側是路邊實線（靠右行駛）
  makeRoad(span, floor) {
    const lane = this.def.lane ?? 3.5;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(span * 14, span * 14).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { travel: { value: 0 }, fade: { value: 0 }, lane: { value: lane }, reach: { value: span * 5 } },
      vertexShader: 'varying vec2 p; void main(){ p = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `uniform float travel, fade, lane, reach; varying vec2 p;
        float band(float x, float c, float w) { float e = fwidth(x); return 1.0 - smoothstep(w - e, w + e, abs(x - c)); }
        void main() {
          float z = p.y + travel, e = fwidth(z);
          float road = smoothstep(-lane * 0.72, -lane * 0.66, p.x) * (1.0 - smoothstep(lane * 1.60, lane * 1.66, p.x));
          float dash = mod(z, 5.0), gap = smoothstep(0.0, e, dash) * (1.0 - smoothstep(2.0, 2.0 + e, dash));
          gap = mix(gap, 0.4, clamp(e / 2.0, 0.0, 1.0));
          float mark = max(band(p.x, lane * 0.5, 0.06) * gap, max(band(p.x, -lane * 0.5, 0.07), band(p.x, lane * 1.5, 0.07)));
          vec3 c = mix(vec3(0.67, 0.70, 0.72), vec3(0.98), mark);
          c *= 1.0 - 0.45 * exp(-dot(p / vec2(1.0, 2.5), p / vec2(1.0, 2.5)) * 1.6);
          gl_FragColor = vec4(c, road * fade * (1.0 - smoothstep(0.35, 1.0, length(p) / reach)));
        }`,
    }));
    mesh.position.y = floor;
    mesh.renderOrder = -5;
    this.group.add(mesh);
    return mesh;
  }
}

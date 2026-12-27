// 分解圖頁面。內容全部來自 parts.json；做新裝備不需要改這個檔案。
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Exploder, Labels, Picker, Section, Tint, Xray, isolateMaterials } from './explode.js';
import { Flight } from './flight.js';
import { Drive } from './drive.js';
import { Launch } from './launch.js';
import { makeGround } from './runway.js';
import './viewer.css';

const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const NARROW = matchMedia('(max-width: 1000px), (max-height: 560px)');
const LABEL_COLUMN = 150; // 兩側留給標籤的寬度
const PAPER = '#e8ecee';
const STATUS = { verified: '已查證', family: '同系列資料：來源說的是同系列其他型號', illustrative: '示意，未查證' };
const KINDS = { official: '官方網站與文件', manual: '原廠維修手冊', media: '媒體報導', reference: '百科與專業網站' };
const MADE_BY_AI = '本站由 AI 查詢網路公開資料製作，可能有錯，請以原始來源為準。';
const ISSUES = 'https://github.com/lushinshang/equipment-gallery/issues';
const toWorld = ([f, s, z]) => [s, z, f]; // 建模座標 (前, 左, 上) → three.js (X 左, Y 上, Z 前)

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) k in node ? (node[k] = v) : node.setAttribute(k, v);
  node.append(...children);
  return node;
}

const sourceLink = (s) => (s.url ? el('a', { href: s.url, target: '_blank', rel: 'noopener', textContent: s.title }) : s.title);

// 頁面下方：零件表、資料來源與權利說明。不收合，讓人直接看得到
function about(spec) {
  const groups = Object.entries(KINDS).map(([kind, name]) => [kind, name, Object.entries(spec.sources).filter(([, s]) => s.kind === kind)]).filter(([, , list]) => list.length);
  const number = new Map(groups.flatMap(([, , list]) => list).map(([id], i) => [id, i + 1]));
  const refs = (ids = []) => ids.map((id) => el('a', { href: `#source-${id}`, textContent: `[${number.get(id)}]`, ariaLabel: `來源 ${number.get(id)}` }));
  // 細部零件：有依據的逐件寫，示意的併成一行
  const details = spec.parts.filter((p) => p.details);
  const pieces = (p) => {
    const guess = p.details.filter((d) => d.status === 'illustrative').map((d) => d.name);
    return [el('dt', { textContent: p.name }),
      ...p.details.filter((d) => d.status !== 'illustrative').map((d) => el('dd', {}, `${d.name}：${STATUS[d.status]}。${d.evidence}`, ...refs(d.sources))),
      ...(guess.length ? [el('dd', { textContent: `${guess.join('、')}：${STATUS.illustrative}。` })] : [])];
  };
  const row = (p) => el('tr', {},
    el('th', { scope: 'row', textContent: p.name }), el('td', { textContent: STATUS[p.status] }), el('td', { textContent: p.evidence ?? '沒有找到來源' }),
    el('td', {}, ...refs(p.sources)));
  return el('section', { className: 'about', id: 'about' },
    el('p', { className: 'made-by-ai', textContent: MADE_BY_AI }),
    el('h2', { textContent: `零件表（${spec.parts.length} 件）` }),
    el('p', { textContent: '本站自行整理，不是原廠零件清單，沒有料號與數量。方括號是下方資料來源的編號。' }),
    el('table', {}, el('thead', {}, el('tr', {}, ...['零件', '查證狀態', '依據', '來源'].map((t) => el('th', { scope: 'col', textContent: t })))), el('tbody', {}, ...spec.parts.map(row))),
    ...(details.length ? [
      el('h2', { textContent: `細部零件（${details.length} 項，共 ${details.reduce((n, p) => n + p.details.length, 0)} 件）` }),
      el('p', { textContent: '點選零件後按「拆解內部」看到的內容。同一種零件有好幾個時，只拆其中一個。' }),
      el('dl', { className: 'pieces' }, ...details.flatMap(pieces))] : []),
    el('h2', { id: 'sources', textContent: '資料來源與權利說明' }),
    el('dl', {},
      el('dt', { textContent: '怎麼使用來源' }), el('dd', {}, spec.rights.use, ...refs(spec.rights.sources)),
      el('dt', { textContent: '權利屬於誰' }), el('dd', { textContent: spec.rights.owners }),
      el('dt', { textContent: '本站的立場' }), el('dd', { textContent: '個人製作的非官方網站，不收費、沒有廣告，與上述公司和機構沒有合作或授權關係。列出來源是為了讓人查證，不代表已取得授權。' }),
      el('dt', { textContent: '有疑慮時' }), el('dd', {}, '權利人或讀者可到 ', el('a', { href: ISSUES, target: '_blank', rel: 'noopener', textContent: 'GitHub Issues' }), ' 提出。收到權利人通知，會先下架有疑慮的內容再確認。')),
    ...groups.flatMap(([kind, name, list]) => [
      el('h3', { textContent: `${name}（${list.length}）` }),
      ...(kind === 'manual' ? [el('p', { textContent: spec.rights.manual })] : []),
      el('ol', { start: number.get(list[0][0]) }, ...list.map(([id, s]) => el('li', { id: `source-${id}` }, sourceLink(s), s.section ? `，章節 ${s.section}` : '', `（查閱 ${s.accessed}）`)))]));
}

export async function start(spec, modelUrl) {
  document.title = `${spec.title}｜分解圖`;
  const canvas = el('canvas', { ariaLabel: `${spec.title} 的 3D 模型。拖曳可旋轉，點零件看說明。`, role: 'img' });
  const labelLayer = el('div', { className: 'labels', ariaHidden: 'true' });
  const tearLayer = el('div', { className: 'labels', ariaHidden: 'true', hidden: true });
  const loading = el('p', { className: 'loading', textContent: '模型載入中…' });
  const slider = el('input', { type: 'range', min: 0, max: 1, step: 0.01, value: 0, id: 'explode' });
  const cut = el('input', { type: 'range', min: 0, max: 1, step: 0.01, value: 0, id: 'cut' });
  const toggle = el('button', { type: 'button', className: 'primary', id: 'toggle', textContent: '全部拆開' });
  const xrayBtn = el('button', { type: 'button', id: 'xray', textContent: '透視外殼', ariaPressed: 'false' });
  const labelsBtn = el('button', { type: 'button', id: 'labels' });
  const resetBtn = el('button', { type: 'button', id: 'reset', textContent: '重設視角' });
  const flyBtn = el('button', { type: 'button', id: 'fly', textContent: spec.motions?.runway ? '起飛' : '飛行' });
  const actionBar = el('div', { className: 'actions', hidden: true });
  const hasShell = spec.parts.some((p) => p.shell);
  const card = el('section', { className: 'card', id: 'card', ariaLive: 'polite' });
  const list = el('ul', { className: 'parts' });
  const controlsBar = el('div', { className: spec.motions ? 'controls has-flight' : 'controls' },
    toggle, ...(spec.motions ? [flyBtn] : []),
    el('label', { htmlFor: 'explode' }, '分解', slider),
    ...(hasShell ? [el('label', { htmlFor: 'cut' }, '剖面', cut), xrayBtn] : []),
    labelsBtn, resetBtn);
  const stage = el('div', { className: spec.launch ? 'stage has-launch' : 'stage' }, canvas, labelLayer, tearLayer, actionBar, loading);
  document.body.append(
    el('header', {}, el('a', { href: '../../index.html', className: 'home', textContent: '全部裝備' }), el('h1', { textContent: spec.title }), el('p', { textContent: spec.summary }),
      el('a', { href: '#sources', className: 'to-sources', textContent: '資料來源（AI 查詢網路資料製作）' })),
    el('main', {}, stage, controlsBar, el('aside', {}, card, el('h2', { textContent: '零件' }), list)),
    about(spec),
    el('footer', {},
      el('p', { textContent: '依公開資料製作的外觀示意模型，不可作為製造、維修或操作依據。' }),
      ...[spec.motions, spec.drive, spec.launch].filter(Boolean).map((m) => el('p', { textContent: m.note })),
      el('p', {}, el('a', { href: '../../licenses.txt', textContent: '第三方程式授權' }))));

  // ---------------------------------------------------------------- 場景
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setClearColor(PAPER);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.localClippingEnabled = true;
  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.75;
  const key = new THREE.DirectionalLight('#fff4e4', 2.2);
  const fill = new THREE.DirectionalLight('#cfe0ee', 0.7);
  scene.add(key, fill);
  const camera = new THREE.PerspectiveCamera(28, 1, 0.01, 1000);
  const orbit = new OrbitControls(camera, canvas);
  orbit.enableDamping = !REDUCED;

  // ---------------------------------------------------------------- 模型
  const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(modelUrl);
  const root = gltf.scene;
  scene.add(root);
  const parts = spec.parts.map((p) => {
    const nodes = (p.mirror ? [`${p.id}_L`, `${p.id}_R`] : [p.id]).map((name, side) => {
      const node = root.getObjectByName(name);
      if (!node) throw new Error(`模型缺少零件 ${name}`);
      const off = toWorld(p.explode);
      if (side === 1) off[0] *= -1;
      Object.assign(node.userData, { explode: off, stage: p.stage, shell: !!p.shell, part: p.id });
      return node;
    });
    // 細部零件：掛在零件底下的子節點，平常不動，「拆解內部」時才分開
    const pieces = (p.details ?? []).map((d) => {
      const name = `${nodes[0].name}${d.in ? `__${d.in}` : ''}__${d.id}`;
      const node = nodes[0].getObjectByName(name);
      if (!node) throw new Error(`模型缺少細部零件 ${name}`);
      return { spec: d, node, home: node.position.clone(), off: new THREE.Vector3(...toWorld(d.explode)) };
    });
    return { spec: p, nodes, pieces };
  });
  const nodes = parts.flatMap((p) => p.nodes);
  const byId = new Map(parts.map((p) => [p.spec.id, p]));
  isolateMaterials(nodes);
  isolateMaterials(parts.flatMap((p) => p.pieces.map((x) => x.node)));
  root.updateMatrixWorld(true);
  const exploder = new Exploder(root, { parts: nodes });
  const xray = new Xray(root);
  const home = new THREE.Box3().setFromObject(root, true);
  const size = home.getSize(new THREE.Vector3());
  const span = size.length();
  Object.assign(camera, { near: span / 500, far: span * 60 });
  key.position.copy(home.getCenter(new THREE.Vector3())).add(new THREE.Vector3(0.6, 1, 0.5).multiplyScalar(span));
  fill.position.set(-span, span * 0.2, -span);

  const paper = new THREE.Color(PAPER).convertLinearToSRGB();
  const flight = spec.motions ? new Flight({ root, spec, centre: home.getCenter(new THREE.Vector3()), span, reduced: REDUCED, floor: home.min.y, paper }) : null;
  const ground = flight?.runway ? makeGround(renderer, scene, flight.centre, span, paper) : null;
  if (ground) scene.add(ground);
  if (flight) scene.add(flight.sky);
  const drive = spec.drive ? new Drive({ root, spec, span, reduced: REDUCED, floor: home.min.y }) : null;
  if (drive) scene.add(drive.group);
  const launch = spec.launch ? new Launch({ root, spec, reduced: REDUCED, floor: home.min.y }) : null;
  if (launch) scene.add(launch.group);
  const rig = flight ?? drive ?? launch; // 會改變零件姿勢的東西；拆解前要先歸位

  // 剖面沿左右方向切開外殼
  const section = new Section(root, [-1, 0, 0]);
  const tint = new Tint(nodes);

  // ---------------------------------------------------------------- 取景
  let labelsChoice = null; // 使用者按過按鈕才有值；沒按過時，大畫面開、小畫面關
  let explode = 0, target = 0, dirty = true, userMoved = false, selected = null, hovered = null;
  const viewDir = new THREE.Vector3(...toWorld(spec.view)).normalize();
  let fits = [], reach = 0; // reach：不讓開按鈕列時，看得到整個模型的距離
  let framed = null; // 上次自動取景的結果，用來判斷使用者有沒有自己縮放或平移
  let lift = 0, releaseFrom = 0, releaseTime = 0;
  const STEPS = 8;

  // 發射按鈕列佔掉的高度：組合時取景要讓開；拆開後按鈕列會隱藏，就不用讓
  function barSpace() {
    if (!launch) return 18;
    const was = [launchBar.hidden, nextBtn.hidden];
    launchBar.hidden = false;
    nextBtn.hidden = true;
    const bottom = launchBar.offsetTop + launchBar.offsetHeight + 8;
    [launchBar.hidden, nextBtn.hidden] = was;
    return bottom;
  }
  function fitAt(t, dir = viewDir, top = THREE.MathUtils.lerp(barSpace(), 18, t)) {
    exploder.set(t);
    root.updateMatrixWorld(true);
    return fitNodes(nodes, dir, top);
  }
  function fitNodes(list, dir, top) {
    const points = list.flatMap((n) => {
      const b = new THREE.Box3().setFromObject(n);
      return [0, 1, 2, 3, 4, 5, 6, 7].map((i) => new THREE.Vector3(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z));
    });
    const w = canvas.clientWidth, h = canvas.clientHeight;
    const pad = NARROW.matches ? 14 : LABEL_COLUMN;
    const maxX = 1 - (2 * pad) / w, maxY = 1 - (top + 18) / h;
    const centre = new THREE.Box3().setFromPoints(points).getCenter(new THREE.Vector3());
    const cam = camera.clone();
    cam.zoom = 1;
    cam.updateProjectionMatrix();
    let dist = span;
    for (let k = 0; k < 14; k++) {
      cam.position.copy(centre).addScaledVector(dir, dist);
      cam.lookAt(centre);
      cam.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromPoints(points.map((p) => p.clone().project(cam)));
      const mid = box.getCenter(new THREE.Vector3());
      const tan = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
      centre.addScaledVector(new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0), mid.x * tan * cam.aspect * dist)
        .addScaledVector(new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1), (mid.y + (top - 18) / h) * tan * dist);
      dist *= Math.max((box.max.x - box.min.x) / 2 / maxX, (box.max.y - box.min.y) / 2 / maxY);
    }
    return { centre, dist };
  }
  function layout() {
    // 細部拆解中改變視窗大小：先收回再重新取景，之後照使用者目前的方向與遠近接回去
    const again = torn && tearWant ? { part: torn, ...tearView() } : null;
    closeTear(true);
    const w = stage.clientWidth, h = stage.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    syncLabels();
    // 情境中改變視窗大小：先回到原本的鏡頭再重新取景，之後照使用者目前的方向與遠近接回去
    const back = !!launch?.mode && !!before;
    if (back) {
      const offset = camera.position.clone().sub(orbit.target);
      keep = { away: offset.length() / reach, dir: offset.normalize() };
    }
    leaveShot();
    rig?.neutral();
    fits = Array.from({ length: STEPS + 1 }, (_, i) => fitAt(i / STEPS));
    reach = fitAt(0, viewDir, 18).dist;
    orbit.minDistance = span * 0.15;
    orbit.maxDistance = Math.max(...fits.map((f) => f.dist)) * 2.5;
    exploder.set(explode);
    frameCamera();
    if (back) { shot = -1; moved = true; }
    if (explode === 0) rig?.pose();
    if (again) openTear(again.part, true, again);
    dirty = true;
  }
  function frameCamera() {
    // 重新取景前先移除地面造成的偏移，避免 followUser 把它當成平移。
    camera.position.y -= lift;
    orbit.target.y -= lift;
    lift = releaseTime = 0;
    if (userMoved) { followUser(); return; }
    const x = explode * STEPS, i = Math.min(STEPS - 1, Math.floor(x));
    orbit.target.lerpVectors(fits[i].centre, fits[i + 1].centre, x - i);
    camera.position.copy(orbit.target).addScaledVector(viewDir, THREE.MathUtils.lerp(fits[i].dist, fits[i + 1].dist, x - i));
    framed = { centre: orbit.target.clone(), dist: camera.position.distanceTo(orbit.target), t: explode };
  }
  // 使用者轉過視角：保留方向，重新取景；自己縮放或平移過的，保留相對的遠近與偏移
  function followUser() {
    const offset = camera.position.clone().sub(orbit.target), dist = offset.length(), dir = offset.normalize();
    const moved = Math.abs(dist / framed.dist - 1) > 0.01 || orbit.target.distanceTo(framed.centre) > framed.dist * 0.01;
    const before = moved ? fitAt(framed.t, dir) : null, now = fitAt(explode, dir);
    const next = moved ? now.dist * (dist / before.dist) : now.dist;
    orbit.target.copy(now.centre).add(moved ? orbit.target.clone().sub(before.centre) : new THREE.Vector3());
    camera.position.copy(orbit.target).addScaledVector(dir, next);
    if (!moved) framed = { centre: now.centre, dist: now.dist };
    framed.t = explode;
  }

  // ---------------------------------------------------------------- 標籤
  const labels = new Labels(labelLayer, camera, canvas, { margin: 14, gap: 5 });
  for (const p of parts) {
    p.label = labels.add(p.nodes[0], p.spec.name + (p.spec.mirror ? ' ×2' : ''));
    if (p.spec.status === 'illustrative') p.label.el.classList.add('illustrative');
  }
  const tearLabels = new Labels(tearLayer, camera, canvas, { margin: 14, gap: 5 });
  tearLabels.far = true;
  for (const p of parts) for (const x of p.pieces) {
    x.label = tearLabels.add(x.node, x.spec.name);
    x.label.hidden = true;
    if (x.spec.status === 'illustrative') x.label.el.classList.add('illustrative');
  }
  function syncLabels() {
    const on = labelsChoice ?? !NARROW.matches;
    labels.compact = tearLabels.compact = NARROW.matches;
    labelLayer.hidden = !on;
    for (const layer of [labelLayer, tearLayer]) layer.classList.toggle('compact', NARROW.matches);
    labelsBtn.textContent = on ? '隱藏標籤' : '顯示標籤';
    dirty = true;
  }
  const ray = new THREE.Raycaster();
  // 引線指向零件朝鏡頭的那一面；包圍盒中心可能是空的（例如圓管）
  function placeAnchors() {
    for (const p of parts) {
      anchor(p.nodes[0], p.label);
      p.label.hidden = !!p.spec.inner && p !== selected && explode < 0.12 && !xray.on && +cut.value === 0;
      p.label.focus = p === selected || p === hovered;
    }
  }
  function anchor(node, label) {
    const box = new THREE.Box3(), c = new THREE.Vector3(), v = new THREE.Vector3();
    box.setFromObject(node).getCenter(c);
    ray.set(camera.position, v.copy(c).sub(camera.position).normalize());
    let point = ray.intersectObject(node, true)[0]?.point;
    if (!point) {
      let best = Infinity;
      node.traverse((o) => {
        if (!o.isMesh) return;
        const pos = o.geometry.attributes.position, step = Math.max(1, Math.floor(pos.count / 300));
        for (let i = 0; i < pos.count; i += step) {
          o.localToWorld(v.fromBufferAttribute(pos, i));
          const d = v.distanceTo(c) + v.distanceTo(camera.position) * 0.2;
          if (d < best) { best = d; point = v.clone(); }
        }
      });
    }
    label.anchor.copy(node.worldToLocal(point.clone()));
  }

  // ---------------------------------------------------------------- 選取
  function paint() {
    for (const p of parts) for (const n of p.nodes) tint.set(n, torn ? 0 : p === selected ? 0.32 : p === hovered ? 0.16 : 0);
    if (piece) tint.set(piece.node, 0.3);
    dirty = true;
  }
  function select(p) {
    if (p !== torn) closeTear(true);
    selected = p;
    for (const b of list.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.id === p?.spec.id));
    if (!p) {
      card.replaceChildren(el('p', { className: 'hint', textContent: '點模型上的零件，或從下方清單選一個。' }));
    } else {
      const s = p.spec;
      card.replaceChildren(
        el('h3', { textContent: s.name }),
        el('p', { className: `status ${s.status}`, textContent: STATUS[s.status] }),
        ...(s.details ? [tearBtn] : []),
        el('p', { textContent: s.text }),
        ...(s.details ? [pieceList(p)] : []),
        ...(s.evidence ? [el('p', { className: 'evidence', textContent: `依據：${s.evidence}` })] : []),
        ...(s.sources?.length ? [el('p', { className: 'evidence' }, '來源：', ...s.sources.flatMap((id, i) => [i ? '、' : '', sourceLink(spec.sources[id])]))] : []));
    }
    paint();
  }
  for (const p of parts) {
    const b = el('button', { type: 'button', textContent: p.spec.name, ariaPressed: 'false', onclick: () => select(selected === p ? null : p) });
    b.dataset.id = p.spec.id;
    if (p.spec.status === 'illustrative') b.append(el('small', { textContent: '示意' }));
    list.append(el('li', {}, b));
  }
  const cutAway = (h) => h.object && section.plane.distanceToPoint(h.point) < 0 && [].concat(h.object.material)[0].clippingPlanes?.length > 0;
  const partOf = (node) => (node ? byId.get(node.userData.part) : torn); // 細部拆解中點到空白處，不取消選取
  const picker = new Picker(canvas, camera, nodes, {
    isCut: cutAway,
    onHover: (n) => { hovered = partOf(n); paint(); },
    onPick: (n) => select(partOf(n)),
  });

  // ---------------------------------------------------------------- 細部拆解：只留一個零件，拆成更小的子零件
  let torn = null, tearK = 0, tearWant = 0, tearFrom = null, tearTo = null, tearHome = null, tearFree = false, piece = null;
  const TEAR = 1.1; // 秒
  const tearBtn = el('button', { type: 'button', id: 'teardown', textContent: '拆解內部', onclick: () => {
    if (torn && tearWant) { closeTear(); return; }
    openTear(selected);
    if (NARROW.matches) stage.scrollIntoView({ block: 'start', behavior: REDUCED ? 'auto' : 'smooth' });
  } });
  const pieceList = (p) => el('ul', { className: 'pieces' }, ...p.pieces.map((x) => {
    x.row = el('li', {}, x.spec.name, el('small', { textContent: x.spec.status === 'verified' ? '已查證' : x.spec.status === 'family' ? '同系列資料' : '示意' }));
    return x.row;
  }));
  // 用 layers 隱藏：子零件掛在零件底下，用 visible 會一起消失
  function showOnly(p) {
    const keep = new Set();
    p?.pieces.forEach((x) => x.node.traverse((o) => keep.add(o)));
    root.traverse((o) => { if (o.isMesh) p && !keep.has(o) ? o.layers.disable(0) : o.layers.enable(0); });
  }
  function poseTear(k) {
    for (const x of torn.pieces) x.node.position.copy(x.home).addScaledVector(x.off, THREE.MathUtils.smoothstep(k, 0, 1));
    root.updateMatrixWorld(true);
  }
  function tearFit(dir) {
    poseTear(1);
    const fit = fitNodes(torn.pieces.map((x) => x.node), dir, 18);
    poseTear(tearK);
    if (NARROW.matches) fit.dist *= 1.3; // 小畫面的標籤貼在零件旁，要留位置
    return fit;
  }
  const tearDir = (p) => new THREE.Vector3(...toWorld(p.spec.detailView ?? spec.view)).normalize();
  const cameraNow = () => ({ position: camera.position.clone(), target: orbit.target.clone() });
  // 使用者轉過或縮放過，就記下方向與遠近
  function tearView() {
    if (!tearFree) return {};
    const offset = camera.position.clone().sub(orbit.target), dist = offset.length(), dir = offset.normalize();
    return { dir, away: dist / tearFit(dir).dist };
  }
  function openTear(p, instant = REDUCED, { dir, away = 1 } = {}) {
    if (torn === p) { tearWant = 1; tearFrom = null; aimTear(); syncTear(); return; } // 收到一半又按拆解
    closeTear(true);
    pendingSlide = false;
    if (flight?.seq) flight.finish();
    rig?.snap(true);
    leaveShot();
    target = explode;
    syncToggle();
    apply();
    if (+cut.value) { cut.value = 0; section.set(null); }
    if (xray.on) { autoXray = false; setXray(false); }
    stopSpin();
    tearHome = { ...cameraNow(), userMoved };
    torn = p;
    tearK = instant ? 1 : 0;
    tearWant = 1;
    orbit.minDistance = span * 0.02;
    showOnly(p);
    for (const x of p.pieces) x.label.hidden = false;
    aimTear(dir, away);
    if (dir) tearFree = true;
    syncTear();
  }
  function aimTear(dir = tearDir(torn), away = 1) {
    const fit = tearFit(dir);
    tearFrom = tearK === 1 ? null : { ...cameraNow(), k: tearK };
    tearTo = { target: fit.centre, position: fit.centre.clone().addScaledVector(dir, fit.dist * away) };
    tearFree = false;
    if (tearK === 1) moveTear();
    dirty = true;
  }
  function moveTear() {
    const k = tearFrom ? THREE.MathUtils.smoothstep(Math.abs(tearK - tearFrom.k) / Math.abs(tearWant - tearFrom.k), 0, 1) : 1, from = tearFrom ?? tearTo;
    camera.position.lerpVectors(from.position, tearTo.position, k);
    orbit.target.lerpVectors(from.target, tearTo.target, k);
  }
  function closeTear(instant = REDUCED) {
    if (!torn) return;
    tearWant = 0;
    if (!instant && tearK) {
      stopSpin();
      tearFrom = { ...cameraNow(), k: tearK };
      tearTo = tearHome;
      tearFree = false;
      syncTear();
      return;
    }
    poseTear(0);
    showOnly(null);
    for (const x of torn.pieces) { x.node.position.copy(x.home); x.label.hidden = true; }
    torn = piece = null;
    tearK = 0;
    stopSpin();
    camera.position.copy(tearHome.position);
    orbit.target.copy(tearHome.target);
    ({ userMoved } = tearHome);
    orbit.minDistance = span * 0.15;
    syncTear();
  }
  function stepTear(dt) {
    if (tearK === tearWant) return;
    const step = dt / TEAR;
    tearK = Math.abs(tearWant - tearK) <= step ? tearWant : tearK + Math.sign(tearWant - tearK) * step;
    poseTear(tearK);
    if (!tearFree) moveTear();
    if (tearK === 0) closeTear(true);
    dirty = true;
  }
  function syncTear() {
    tearBtn.textContent = torn && tearWant ? '收合內部' : '拆解內部';
    tearLayer.hidden = !torn;
    stage.classList.toggle('torn', !!torn);
    labelsBtn.disabled = !!torn;
    if (rig) moved = true;
    paint();
  }
  // 子零件太小時，標籤靠近零件，不要貼在畫面兩側
  function placeTear() {
    const box = new THREE.Box3(), v = new THREE.Vector3();
    let min = Infinity, max = -Infinity;
    for (const x of torn.pieces) {
      anchor(x.node, x.label);
      x.label.focus = x === piece;
      box.setFromObject(x.node);
      for (let i = 0; i < 8; i++) {
        const sx = v.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).project(camera).x;
        min = Math.min(min, sx);
        max = Math.max(max, sx);
      }
    }
    tearLabels.near = [min, max].map((x) => (x * 0.5 + 0.5) * canvas.clientWidth);
  }
  function focusPiece(e) {
    if (!torn) return;
    picker.at(e.clientX, e.clientY);
    let o = picker.ray.intersectObjects(torn.pieces.map((x) => x.node), true)[0]?.object ?? null;
    while (o && !torn.pieces.some((x) => x.node === o)) o = o.parent;
    const next = torn.pieces.find((x) => x.node === o) ?? null;
    if (next === piece) return;
    piece = next;
    for (const x of torn.pieces) x.row?.classList.toggle('focus', x === piece);
    paint();
  }
  canvas.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse' && !e.buttons) focusPiece(e); });
  canvas.addEventListener('click', focusPiece);
  // 按其他控制鈕：先收回再做原本的事
  for (const type of ['click', 'input']) controlsBar.addEventListener(type, (e) => { if (e.target.closest('#toggle, #fly, #explode, #cut, #xray')) closeTear(true); }, true);

  // ---------------------------------------------------------------- 操作
  const syncToggle = () => { toggle.textContent = target > 0.5 ? '組合回去' : '全部拆開'; };
  let pendingSlide = false;
  slider.addEventListener('input', () => {
    target = +slider.value;
    syncToggle();
    // 模組先快速合起來，再直接套用滑桿最後的位置。
    pendingSlide = !REDUCED && target > 0 && !!drive?.split;
    if (pendingSlide) return;
    explode = target;
    if (explode) { rig?.snap(true); leaveShot(); }
    apply();
  });
  toggle.addEventListener('click', () => {
    pendingSlide = false;
    target = target > 0.5 ? 0 : 1;
    if (target && flight?.seq) { flight.finish(); moved = true; }
    syncToggle();
    if (REDUCED) { rig?.snap(target > 0); leaveShot(); explode = target; apply(); }
    dirty = true;
  });
  cut.addEventListener('input', () => {
    const v = +cut.value;
    if (v && drive && !drive.isHome) { drive.snap(true); drive.pose(); moved = true; }
    if (v && launch && !launch.isHome) { launch.snap(true); launch.pose(); leaveShot(); moved = true; }
    section.set(v === 0 ? null : THREE.MathUtils.lerp(home.max.x, home.min.x, v));
    dirty = true;
  });
  const setXray = (on) => { xray.set(on); xrayBtn.setAttribute('aria-pressed', String(on)); dirty = true; };
  xrayBtn.addEventListener('click', () => { autoXray = false; ownXray = !!drive?.mode; setXray(!xray.on); });
  labelsBtn.addEventListener('click', () => { labelsChoice = labelLayer.hidden; syncLabels(); });
  resetBtn.addEventListener('click', () => {
    // 關掉慣性更新一次，清掉拖曳殘留的旋轉量
    orbit.enableDamping = false;
    orbit.update();
    orbit.enableDamping = !REDUCED;
    if (launch?.mode) { shot = -1; moved = true; return; }
    if (torn) { if (tearWant) aimTear(); return; }
    userMoved = false;
    frameCamera();
    dirty = true;
  });
  orbit.addEventListener('start', () => { userMoved = tearFree = true; });
  orbit.addEventListener('change', () => { dirty = true; });
  function apply() {
    slider.value = explode;
    rig?.neutral();
    moved = !!rig;
    exploder.set(explode);
    frameCamera();
    dirty = true;
  }

  const held = () => target > 0 || explode > 0 || !!torn; // 拆解中：動作要停、起落架要放下
  function syncFlight() {
    flyBtn.textContent = flight.runway ? (flight.seq ? '略過' : flight.flying ? '降落' : '起飛') : (flight.flying ? '停放' : '飛行');
    stage.classList.toggle('sky', flight.flying);
    stage.classList.toggle('playing', !!flight.seq);
    labelsBtn.disabled = !!flight.seq || !!torn;
    actionBar.hidden = !flight.flying;
    for (const a of flight.actions) {
      a.button.disabled = held() || !!flight.seq;
      a.button.setAttribute('aria-pressed', String(a.on));
    }
  }
  if (flight) {
    for (const a of flight.actions) {
      a.button = el('button', { type: 'button', textContent: a.def.name, onclick: () => { flight.press(a); moved = true; } });
      a.button.dataset.action = a.def.id;
      actionBar.append(a.button);
    }
    actionBar.append(el('small', { textContent: '動作為示意' }));
    flyBtn.addEventListener('click', () => { flight.setFlying(!flight.flying); moved = true; });
  }
  // 車輛情境：需要看到內部的情境會自動透視，離開時還原；使用者自己按過就照使用者的
  let autoXray = false, ownXray = false;
  const modeBar = el('div', { className: 'actions modes' });
  function syncDrive(assembling = '') {
    const m = assembling ? null : drive.mode;
    for (const x of drive.modes) x.button.setAttribute('aria-pressed', String(x === drive.mode));
    reverseBtn.hidden = !m?.def.toggle;
    if (m?.def.toggle) reverseBtn.textContent = m.def.toggle.name;
    reverseBtn.setAttribute('aria-pressed', String(!!m?.reverse));
    caption.hidden = !m && !assembling;
    if (!caption.hidden) caption.textContent = `${assembling || (m.reverse ? m.def.toggle.caption : m.def.caption)}（示意）`;
    modeBar.hidden = held();
    stage.classList.toggle('sky', !!m?.def.speed); // 有路面時標籤加底色
    if (!drive.mode) ownXray = false;
    if (hasShell && m?.def.xray && !xray.on && !ownXray && m !== lastMode) { setXray(true); autoXray = true; }
    else if (autoXray && !m?.def.xray) { setXray(false); autoXray = false; }
    lastMode = m;
  }
  const reverseBtn = el('button', { type: 'button', id: 'reverse', onclick: () => { if (drive.mode) drive.mode.reverse = !drive.mode.reverse; moved = true; } });
  const caption = el('small', { role: 'status' });
  let lastMode = null, lastDriveState = '';
  if (drive) {
    for (const m of drive.modes) {
      m.button = el('button', { type: 'button', textContent: m.def.name, onclick: () => {
        drive.press(m);
        if (+cut.value) { cut.value = 0; section.set(null); }
        moved = true;
      } });
      m.button.dataset.mode = m.def.id;
      modeBar.append(m.button);
    }
    modeBar.append(reverseBtn, el('p', {}, caption));
    stage.append(modeBar);
    syncDrive();
  }
  function stepDrive(dt) {
    const h = held(), before = drive.idle(h);
    if (before && !moved && !drive.live) return;
    drive.step(dt, h);
    if (explode === 0) drive.pose();
    zoom = drive.zoom;
    const assembling = drive.assembling;
    const state = [drive.mode?.def.id, drive.mode?.reverse, h, assembling].join(',');
    if (state !== lastDriveState) { syncDrive(assembling); lastDriveState = state; }
    if (moved || !before) dirty = true; else cruise = true;
    moved = false;
  }

  // 火箭情境：每一段開頭切換鏡頭，之後鏡頭跟著火箭走，使用者仍可自己轉；離開時回到原本的視角
  let shot = 0, before = null, focus = null, keep = null, lastLaunchState = '';
  const launchBar = el('div', { className: 'actions launch' });
  const subtitle = el('p', { className: 'subtitle', role: 'status', hidden: true });
  const nextBtn = el('button', { type: 'button', id: 'next', textContent: '下一步', hidden: true, onclick: () => { launch.next(); moved = true; } });
  if (launch) {
    for (const m of launch.modes) {
      m.button = el('button', { type: 'button', textContent: m.def.name, ariaPressed: 'false', onclick: () => {
        launch.press(m);
        if (+cut.value) { cut.value = 0; section.set(null); }
        moved = true;
      } });
      m.button.dataset.mode = m.def.id;
      launchBar.append(m.button);
    }
    launchBar.append(nextBtn);
    stage.append(launchBar, subtitle);
  }
  function stopSpin() { // 清掉拖曳殘留的旋轉量
    orbit.enableDamping = false;
    orbit.update();
    orbit.enableDamping = !REDUCED;
  }
  function leaveShot() {
    if (!before) return;
    stopSpin();
    camera.position.copy(before.position);
    orbit.target.copy(before.target);
    ({ userMoved } = before);
    before = null;
    zoom = 1;
    camera.clearViewOffset();
  }
  function aimShot(s) {
    const at = new THREE.Vector3(...toWorld([s.focus[0], 0, s.focus[1]])), key = `${launch.shot} ${s.scene}`;
    before ??= { position: camera.position.clone(), target: orbit.target.clone(), userMoved };
    if (key !== shot) {
      shot = key;
      stopSpin();
      orbit.target.copy(at);
      camera.position.copy(at).addScaledVector(keep?.dir ?? new THREE.Vector3(...toWorld(s.view)).normalize(), reach * (keep?.away ?? 1));
      keep = null;
    } else {
      const step = at.clone().sub(focus);
      orbit.target.add(step);
      camera.position.add(step);
    }
    focus = at;
    // 避開上方按鈕與下方字幕：畫面往下移半個差距，再依剩下的高度縮小
    const w = canvas.clientWidth, h = canvas.clientHeight, top = launchBar.offsetTop + launchBar.offsetHeight, bottom = 48;
    zoom = s.zoom * Math.min(1, (h - top - bottom) / (h * 0.84));
    camera.setViewOffset(w, h, 0, (bottom - top) / 2, w, h);
  }
  function syncLaunch(s) {
    const steps = launch.steps, i = launch.stepIndex, now = steps[i], m = launch.pending === undefined ? launch.mode : launch.pending;
    const state = [launch.mode?.def.id, m?.def.id, i, held()].join(',');
    if (state === lastLaunchState) return;
    lastLaunchState = state;
    for (const x of launch.modes) x.button.setAttribute('aria-pressed', String(x === m));
    launchBar.hidden = held();
    stage.classList.toggle('launching', !!s);
    labelsBtn.disabled = !!s || !!torn;
    subtitle.hidden = !s;
    subtitle.classList.toggle('interlude', !!now?.card);
    if (now) subtitle.replaceChildren(...(now.time ? [el('b', { textContent: now.time })] : []), now.text);
    nextBtn.hidden = !(REDUCED && s);
    if (REDUCED && s) nextBtn.textContent = i + 1 < steps.length ? `下一步（${i + 1}／${steps.length}）` : '結束';
  }
  function stepLaunch(dt) {
    const h = held(), quiet = launch.idle(h);
    if (quiet && !moved) return;
    launch.step(dt, h);
    if (explode === 0) launch.pose();
    const s = launch.sample;
    syncLaunch(s);
    if (s) aimShot(s);
    else if (before) leaveShot();
    canvas.style.opacity = 1 - launch.cover;
    dirty = true;
    moved = false;
  }

  let moved = false, lastFlightState = '', zoom = 1;
  function stepFlight(dt) {
    const h = held(), before = flight.idle(h);
    if (flight.paused && !h && !moved) return;
    if (before && !moved && (REDUCED || !flight.flying)) return;
    flight.step(dt, h);
    if (explode === 0) flight.pose();
    flight.sky.material.uniforms.time.value = flight.time;
    if (ground) {
      const s = flight.sample, u = ground.material.uniforms;
      zoom = s?.zoom ?? 1;
      flight.sky.material.uniforms.fade.value = u.fade.value = s?.fade ?? 1;
      ground.visible = !!s?.ground;
      if (ground.visible) {
        ground.position.y = flight.groundY;
        u.ground.value = s.ground;
        u.height.value = s.height;
        u.travel.value = flight.centre.z - flight.axle.z + s.travel + (flight.seq.mode === 'takeoff' ? 60 * u.unit.value : 0);
      }
    }
    const state = [flight.flying, !!flight.seq, h, ...flight.actions.map((a) => a.on)].join(',');
    if (state !== lastFlightState) {
      syncFlight();
      lastFlightState = state;
    }
    // 零件相對機身有動才重算引線位置；巡航時只重畫
    if (moved || !before) dirty = true; else cruise = true;
    moved = false;
  }

  let cruise = false;
  let last = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (flight) stepFlight(dt);
    if (drive) stepDrive(dt);
    if (launch) stepLaunch(dt);
    if (explode !== target && (!rig || explode > 0 || rig.isHome)) {
      const step = dt / 1.8;
      explode = pendingSlide || Math.abs(target - explode) <= step ? target : explode + Math.sign(target - explode) * step;
      pendingSlide = false;
      apply();
    }
    if (torn) stepTear(dt);
    updateCamera(dt);
    if (dirty || cruise) {
      const anchors = dirty;
      dirty = cruise = false;
      root.updateMatrixWorld(true);
      camera.updateMatrixWorld(true);
      flight?.sky.position.copy(camera.position);
      launch?.sky.position.copy(camera.position);
      const showLabels = !torn && !labelLayer.hidden && !flight?.seq && !launch?.mode;
      if (showLabels && anchors) placeAnchors();
      if (torn && anchors) placeTear();
      renderer.render(scene, camera);
      if (showLabels) labels.update();
      if (torn) tearLabels.update();
    }
    requestAnimationFrame(frame);
  }
  function updateCamera(dt) {
    const minY = ground?.visible ? ground.position.y + span * 0.04 : launch?.sample?.ground ? home.min.y + span * 0.02 : -Infinity;
    const dist = camera.position.distanceTo(orbit.target);
    // 淡入時逐漸縮小可用的極角，從機腹正下方看也不會突然跳到水平。
    const seq = flight?.seq;
    const start = seq?.mode === 'landing' ? 0.6 : 0;
    const ease = ground?.visible && !flight.paused ? THREE.MathUtils.smoothstep(seq.t, start, start + 0.8) : 1;
    const limit = Math.acos(THREE.MathUtils.clamp((minY - orbit.target.y) / dist, -1, 1));
    orbit.maxPolarAngle = THREE.MathUtils.lerp(Math.PI, limit, ease);
    orbit.update();
    if (ground?.visible) {
      // 淡入時只補旋轉也到不了的高度，之後再對平移、縮放套用硬限制。
      const extra = ease < 1 ? (minY - orbit.target.y + lift - dist) * ease - lift : minY - camera.position.y;
      const rise = Math.max(0, extra);
      orbit.target.y += rise;
      camera.position.y += rise;
      lift += rise;
      releaseTime = 0;
      ground.position.set(camera.position.x, ground.position.y, camera.position.z);
      // 鏡頭還在地面下時維持灰底，升上來才淡入跑道
      const above = THREE.MathUtils.smoothstep(camera.position.y - ground.position.y, 0, span * 0.039);
      flight.sky.material.uniforms.fade.value = ground.material.uniforms.fade.value = flight.sample.fade * above;
    } else if (lift) {
      if (!releaseTime) releaseFrom = lift;
      releaseTime += dt;
      const remaining = releaseFrom * (1 - THREE.MathUtils.smoothstep(releaseTime, 0, 0.5));
      orbit.target.y -= lift - remaining;
      camera.position.y -= lift - remaining;
      lift = remaining;
      dirty = true;
    }
    if (camera.zoom !== zoom) { camera.zoom = zoom; camera.updateProjectionMatrix(); }
  }
  select(null);
  layout();
  new ResizeObserver(layout).observe(stage);
  loading.remove();
  requestAnimationFrame(frame);
  // 驗證腳本用
  const lookFrom = (flip) => {
    frameCamera();
    const offset = viewDir.clone().multiply(new THREE.Vector3(...flip)).multiplyScalar(camera.position.distanceTo(orbit.target));
    camera.position.copy(orbit.target).add(offset);
    camera.lookAt(orbit.target);
    camera.updateMatrixWorld(true);
    dirty = true;
  };
  const seek = (mode, t = 0) => {
    if (launch) {
      launch.seek(mode, t);
      leaveShot();
      moved = true;
      stepLaunch(0);
      updateCamera(0);
      root.updateMatrixWorld(true);
      camera.updateMatrixWorld(true);
      return;
    }
    if (!flight?.runway) return;
    flight.seek(mode, t);
    moved = true;
    stepFlight(0);
    // 連續取樣時立刻更新座標與投影，畫面交給下一幀一起重畫。
    updateCamera(0);
    root.updateMatrixWorld(true);
    camera.updateMatrixWorld(true);
  };
  window.__viewer = { THREE, lookFrom, seek, stepDrive, flight, drive, launch, root, nodes, parts, picker, camera, canvas, orbit, get explode() { return explode; }, get selected() { return selected?.spec.id ?? null; }, get torn() { return torn; }, get tearK() { return tearK; }, get settled() { return explode === target && tearK === tearWant && !lift && !dirty && !moved && (!rig || rig.idle(held())); } };
}

export function fail(error) {
  window.__viewerFailed = true;
  console.error(error);
  document.querySelector('.loading')?.replaceChildren('模型載入失敗，請重新整理頁面。');
}

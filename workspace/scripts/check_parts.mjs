// 檢查 parts.json：來源、必填欄位、位移。用法：node check_parts.mjs <代號> [--draft]
// --draft：使用者還沒確認零件表時使用，不要求 confirmed。
import { readFileSync } from 'node:fs';
import { CARD, DURATION } from '../lib/timeline.js';

const KINDS = ['official', 'manual', 'media', 'reference'];

const namesOf = (p) => p.mirror ? [`${p.id}_L`, `${p.id}_R`] : [p.id];
const point = (p) => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite);

function checkModules(m, parts, at, need) {
  const { duration, groups } = m.modules ?? {};
  need(m.speed === undefined && m.flows === undefined && m.moves === undefined, `${at}：modules 不可與 speed、flows、moves 並用`);
  need(Number.isFinite(duration) && duration > 0, `${at}：modules.duration 要大於 0`);
  need(Array.isArray(groups) && groups.length >= 2, `${at}：modules.groups 至少要有兩組`);
  if (!Array.isArray(groups)) return;
  const orders = new Set(), owned = new Set();
  groups.forEach((g, i) => {
    const { name, shift, order, mirror, parts: ids } = g ?? {}, here = `${at} 模組 ${name || i + 1}`;
    need(typeof name === 'string' && name.trim(), `${here}：缺 name`);
    need(point(shift), `${here}：shift 要是 [前, 左, 上] 三個數字`);
    need(Number.isInteger(order) && order >= 0, `${here}：order 要是 0 以上的整數`);
    orders.add(order);
    need(mirror === undefined || typeof mirror === 'boolean', `${here}：mirror 要是 true 或 false`);
    if (point(shift)) {
      const zero = shift.every((v) => v === 0);
      need(order === 0 ? zero : !zero, `${here}：order 為 0 時 shift 要全為 0，其他不可全為 0`);
      need(!mirror || shift[1] !== 0, `${here}：mirror 模組的 shift 左右分量不可為 0`);
    }
    need(Array.isArray(ids) && ids.length, `${here}：parts 至少要有一個零件`);
    if (!Array.isArray(ids)) return;
    for (const id of ids) {
      const part = parts.find((p) => p.id === id);
      if (!part) { need(false, `${here}：零件 ${id} 不存在`); continue; }
      need(!mirror || part.mirror === true, `${here}：${id} 不是成對的 mirror 零件`);
      for (const node of namesOf(part)) {
        need(!owned.has(node), `${here}：${node} 重複歸屬`);
        owned.add(node);
      }
    }
  });
  need(orders.size >= 2 && [...orders].every((_, i) => orders.has(i)), `${at}：模組 order 要從 0 開始連續，至少要有 0 和 1`);
  for (const node of parts.flatMap(namesOf)) need(owned.has(node), `${at}：${node} 沒有歸屬任何模組`);
}

// details：按「拆解內部」時分開的子零件；依據狀態各自標，不沿用零件的
function checkDetails(p, { need, at, sources, used }) {
  need(p.detailView === undefined || point(p.detailView), `${at}：detailView 要是 [前, 左, 上] 三個數字`);
  need(Array.isArray(p.details) && p.details.length >= 2, `${at}：details 至少兩件`);
  const ids = new Set();
  for (const d of Array.isArray(p.details) ? p.details : []) {
    const here = `${at} 細部 ${d.id ?? '?'}`;
    need(/^[A-Z][A-Za-z0-9]*$/.test(d.id ?? '') && !ids.has(d.id) && d.name, `${here}：id（英文大寫開頭、不重複）與 name 都要填`);
    need(d.in === undefined || (typeof d.in === 'string' && /^[A-Z][A-Za-z0-9]*$/.test(d.in)), `${here}：in 要是英文大寫開頭的字串`);
    ids.add(d.id);
    need(['verified', 'family', 'illustrative'].includes(d.status), `${here}：status 不對`);
    for (const s of d.sources ?? []) { need(sources[s], `${here}：來源 ${s} 不在 sources 裡`); used.add(s); }
    if (d.status !== 'illustrative') need(d.sources?.length && d.evidence, `${here}：標為有依據，要有 sources 與 evidence`);
    need(point(d.explode) && d.explode.some((v) => v), `${here}：explode 要是 [前, 左, 上] 三個數字，不可全為 0`);
  }
}

// drive：車輛情境（行駛、能量流、開門、模組化組裝）
function checkDrive({ drive, motions, parts = [] }, { need, seen, sources, used }) {
  need(!motions, 'drive 與 motions 只能擇一');
  const { note, lane, wheels = [], modes = [] } = drive ?? {};
  need(note, 'drive 缺 note（哪些有來源、哪些是示意）');
  need(lane === undefined || lane > 0, 'drive.lane 要是大於 0 的車道寬（公尺）');
  for (const w of wheels) need(seen.has(w.part) && w.radius > 0, `drive.wheels 裡的 ${w.part}：零件不存在，或缺 radius`);
  need(modes.length > 0, 'drive.modes 至少一個情境');
  const ids = new Set();
  for (const m of modes) {
    const at = `情境 ${m.id ?? '?'}`;
    need(/^[a-z][a-z0-9-]*$/.test(m.id ?? '') && !ids.has(m.id) && m.name && m.caption, `${at}：id（小寫、不重複）、name、caption 都要填`);
    ids.add(m.id);
    need(m.flows?.length || m.moves?.length || m.speed || m.modules, `${at}：要有 flows、moves、speed 或 modules`);
    if (m.modules !== undefined) checkModules(m, parts, at, need);
    need(m.speed === undefined || (m.speed > 0 && wheels.length > 0), `${at}：speed 要大於 0，並填 drive.wheels`);
    need(m.zoom === undefined || (m.zoom >= 0.3 && m.zoom <= 1), `${at}：zoom 要在 0.3 到 1 之間`);
    need(!m.toggle || (m.toggle.name && m.toggle.caption && m.flows?.length), `${at}：toggle 要有 name、caption，而且情境要有 flows`);
    for (const f of m.flows ?? []) {
      need(seen.has(f.from) && seen.has(f.to), `${at}：能量流 ${f.from} → ${f.to} 指到不存在的零件`);
      need(Array.isArray(f.path) && f.path.length > 1 && f.path.every(point), `${at}：能量流的 path 要有兩個以上的 [前, 左, 上]`);
    }
    for (const v of m.moves ?? []) need(seen.has(v.part) && Number.isFinite(v.angle), `${at}：${v.part} 不存在，或 angle 不是數字`);
    need(m.sources?.length, `${at}：至少要有一個來源`);
    for (const id of m.sources ?? []) { need(Object.hasOwn(sources, id), `${at}：來源 ${id} 不在 sources 裡`); used.add(id); }
  }
}

// launch：火箭發射與回收（起飛、熱分離、兩次夾回、完整飛行）
function checkLaunch({ launch, motions, drive, parts = [] }, { need, seen, sources, used }) {
  need(!motions && !drive, 'launch 與 motions、drive 只能擇一');
  const { note, split, booster = {}, ship = {}, tower = {}, modes = [], sources: refs } = launch ?? {};
  const number = Number.isFinite, full = (x) => Array.isArray(x) && x.length > 0;
  need(note, 'launch 缺 note（哪些有來源、哪些是示意）');
  need(number(split), 'launch.split 要是兩段交界的高度');
  const owned = new Set();
  for (const [name, body] of Object.entries({ booster, ship })) {
    need(number(body.ref) && number(body.hold), `launch.${name}：ref（旋轉中心高度）與 hold（夾取點底面高度）要是數字`);
    need(full(body.parts), `launch.${name}.parts 至少一個零件`);
    for (const id of body.parts ?? []) { need(seen.has(id), `launch.${name}.parts 的 ${id} 不存在`); need(!owned.has(id), `launch：${id} 重複歸屬`); owned.add(id); }
    need(full(body.engines) && body.engines.every((e) => number(e.ring) && number(e.z) && e.radius > 0 && full(e.angles) && e.angles.every(number)), `launch.${name}.engines 每圈要有 ring、angles、z、radius`);
  }
  need(full(tower.parts), 'launch.tower.parts 要列出地面設備');
  for (const { id } of parts) need(owned.has(id) !== !!tower.parts?.includes(id), `launch：${id} 要剛好屬於 booster、ship、tower 其中之一`);
  need(['side', 'z', 'radius'].every((k) => number(tower.trench?.[k])), 'launch.tower.trench 要有 side、z、radius（導焰槽噴火的位置）');
  need(full(ship.flaps), 'launch.ship.flaps 至少一個襟翼');
  for (const f of ship.flaps ?? []) need(parts.some((p) => p.id === f.part && p.mirror) && number(f.angle), `launch.ship.flaps 的 ${f.part}：要是成對零件，angle 要是數字`);
  need(seen.has(tower.arms) && !owned.has(tower.arms), `launch.tower.arms 的 ${tower.arms} 不存在，或屬於火箭`);
  need(seen.has(tower.umbilical?.part) && !owned.has(tower.umbilical?.part) && number(tower.umbilical?.angle), `launch.tower.umbilical 的 ${tower.umbilical?.part}：不存在、屬於火箭，或 angle 不是數字`);
  for (const k of ['rail', 'raise', 'open', 'grip']) need(number(tower[k]), `launch.tower.${k} 要是數字`);
  const want = [...Object.keys(DURATION), 'full'];
  need(modes.map((m) => m.id).join() === want.join(), `launch.modes 要依序是 ${want.join('、')}`);
  for (const m of modes) {
    const at = `發射情境 ${m.id}`;
    need(m.name, `${at}：缺 name`);
    if (m.id === 'full') { need(m.card?.text && m.card.length === CARD, `${at}：card 要有 text，length 要是 ${CARD}`); continue; }
    need(full(m.steps), `${at}：至少一個步驟`);
    (m.steps ?? []).forEach((s, i, all) => {
      const end = all[i + 1]?.t ?? DURATION[m.id];
      need(s.text && typeof s.time === 'string', `${at} 第 ${i + 1} 步：text 要填，time 要是文字（沒有公布時間就填空字串）`);
      need(number(s.t) && (i || s.t === 0) && s.t < end && s.still >= s.t && s.still <= end, `${at} 第 ${i + 1} 步：t 要從 0 開始遞增，still 要落在這一步裡`);
    });
  }
  need(full(refs), 'launch.sources 至少要有一個來源');
  for (const id of refs ?? []) { need(Object.hasOwn(sources, id), `launch.sources 的來源 ${id} 不在 sources 裡`); used.add(id); }
}

export function checkParts(spec, { draft = false } = {}) {
  const errors = [];
  const need = (ok, msg) => ok || errors.push(msg);
  need(spec.title, '缺 title');
  need(spec.summary, '缺 summary');
  need(draft || /^\d{4}-\d{2}-\d{2}$/.test(spec.confirmed ?? ''), '零件表還沒經使用者確認（confirmed 要填確認日期 YYYY-MM-DD）');
  need(Array.isArray(spec.view) && spec.view.length === 3 && spec.view.every(Number.isFinite), 'view 要是 [前, 左, 上] 三個數字');
  const sources = spec.sources ?? {};
  for (const [id, s] of Object.entries(sources)) {
    need(KINDS.includes(s.kind), `來源 ${id} 的類別 kind 要是 ${KINDS.join('、')} 其中之一`);
    need(s.title, `來源 ${id} 缺標題`);
    if (s.kind === 'manual') need(s.section && !s.url, `來源 ${id}：維修手冊要填章節名稱 section，不附網址`);
    else need(/^https?:\/\/[^\s/]+\.[^\s]+/.test(s.url ?? ''), `來源 ${id} 缺網址`);
    need(/^\d{4}-\d{2}-\d{2}$/.test(s.accessed ?? ''), `來源 ${id} 缺查閱日期 accessed`);
  }
  need(draft || (spec.rights?.use && spec.rights?.owners), '缺 rights（use：怎麼使用來源；owners：權利屬於誰）');
  if (Object.values(sources).some((s) => s.kind === 'manual')) need(spec.rights?.manual, 'rights 缺 manual（維修手冊為什麼不附連結）');
  const parts = spec.parts ?? [];
  need(parts.length >= 3, `零件至少 3 件（目前 ${parts.length}）`);
  const seen = new Set();
  const used = new Set();
  for (const p of parts) {
    const at = `零件 ${p.id ?? '?'}`;
    need(/^[A-Z][A-Za-z0-9]*$/.test(p.id ?? ''), `${at}：id 要用英文大寫開頭、不含底線`);
    need(!seen.has(p.id), `${at}：id 重複`);
    seen.add(p.id);
    need(p.name, `${at}：缺中文名稱 name`);
    need(p.text, `${at}：缺說明 text`);
    need(['verified', 'family', 'illustrative'].includes(p.status), `${at}：status 要是 verified、family（同系列資料）或 illustrative（示意，未查證）`);
    const src = p.sources ?? [];
    for (const s of src) { need(sources[s], `${at}：來源 ${s} 不在 sources 裡`); used.add(s); }
    if (p.status !== 'illustrative') {
      need(src.length > 0, `${at}：標為有依據，卻沒有來源`);
      need(p.evidence, `${at}：缺 evidence（來源實際說了什麼）`);
    }
    need(Array.isArray(p.explode) && p.explode.length === 3 && p.explode.every(Number.isFinite), `${at}：explode 要是 [前, 左, 上] 三個數字`);
    need(Number.isInteger(p.stage) && p.stage >= 0, `${at}：stage 要是 0 以上的整數`);
    if (p.details !== undefined) checkDetails(p, { need, at, sources, used });
  }
  need(spec.scene === undefined || spec.scene === 'sky', 'scene 只能是 sky');
  need(!!spec.scene === !!spec.motions, 'scene 與 motions 要一起填');
  if (spec.motions) {
    const { stow = [], actions = [], note, runway } = spec.motions;
    need(note, 'motions 缺 note（哪些有來源、哪些是示意）');
    need(actions.length > 0, 'motions.actions 至少一個動作');
    const ids = new Set();
    for (const a of actions) {
      need(/^[a-z][a-z0-9-]*$/.test(a.id ?? '') && !ids.has(a.id) && a.name, `動作 ${a.id ?? '?'}：id（小寫、不重複）與 name 都要填`);
      ids.add(a.id);
      need(a.moves?.length || a.flame, `動作 ${a.id}：要有 moves 或 flame`);
      need(!a.roll || Number.isFinite(a.roll), `動作 ${a.id}：roll 要是角度`);
    }
    for (const m of [...stow, ...actions.flatMap((a) => a.moves ?? [])]) need(seen.has(m.part) && Number.isFinite(m.angle), `動作裡的 ${m.part}：零件不存在，或 angle 不是數字`);
    if (runway !== undefined) {
      const { axle, rotate, approach, flaps, brake, burner, sources: refs } = runway ?? {};
      need(Array.isArray(axle) && axle.length === 3 && axle.every(Number.isFinite), 'runway.axle 要是 [前, 左, 上] 三個數字');
      for (const [k, v] of Object.entries({ rotate, approach })) need(Number.isFinite(v) && v >= 1 && v <= 15, `runway.${k} 要在 1 到 15 度之間`);
      need(Array.isArray(flaps) && flaps.length, 'runway.flaps 至少要有一個翼面');
      if (Array.isArray(flaps)) for (const m of flaps) need(seen.has(m?.part) && Number.isFinite(m?.angle), `runway.flaps 裡的 ${m?.part}：零件不存在，或 angle 不是數字`);
      if (brake !== undefined) need(ids.has(brake), 'runway.brake 要填現有動作的 id');
      if (burner !== undefined) need(actions.some((a) => a.id === burner && a.flame), 'runway.burner 要填有 flame 的動作 id');
      need(Array.isArray(refs) && refs.length, 'runway.sources 至少要有一個來源');
      if (Array.isArray(refs)) for (const id of refs) {
        need(typeof id === 'string' && Object.hasOwn(sources, id), `runway.sources 的來源 ${id} 不在 sources 裡`);
        used.add(id);
      }
    }
  }
  for (const id of spec.rights?.sources ?? []) { need(Object.hasOwn(sources, id), `rights.sources 的來源 ${id} 不在 sources 裡`); used.add(id); }
  if (spec.drive !== undefined) checkDrive(spec, { need, seen, sources, used });
  if (spec.launch !== undefined) checkLaunch(spec, { need, seen, sources, used });
  for (const id of Object.keys(sources)) need(used.has(id), `來源 ${id} 沒有任何零件引用`);
  return errors;
}

export const nodesOf = (spec) => spec.parts.flatMap(namesOf);

if (process.argv[1] === import.meta.filename) {
  const [slug, flag] = process.argv.slice(2);
  const spec = JSON.parse(readFileSync(`${import.meta.dirname}/../items/${slug}/parts.json`, 'utf8'));
  const errors = checkParts(spec, { draft: flag === '--draft' });
  for (const e of errors) console.log(`✗ ${e}`);
  const n = (s) => spec.parts.filter((p) => p.status === s).length;
  console.log(`PARTS ${errors.length ? 'FAIL' : 'OK'}：${spec.parts.length} 件，已查證 ${n('verified')}、同系列資料 ${n('family')}、示意 ${n('illustrative')}`);
  process.exit(errors.length ? 1 : 0);
}

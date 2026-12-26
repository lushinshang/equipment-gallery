// 檢查 parts.json：來源、必填欄位、位移。用法：node check_parts.mjs <代號> [--draft]
// --draft：使用者還沒確認零件表時使用，不要求 confirmed。
import { readFileSync } from 'node:fs';

export function checkParts(spec, { draft = false } = {}) {
  const errors = [];
  const need = (ok, msg) => ok || errors.push(msg);
  need(spec.title, '缺 title');
  need(spec.summary, '缺 summary');
  need(draft || /^\d{4}-\d{2}-\d{2}$/.test(spec.confirmed ?? ''), '零件表還沒經使用者確認（confirmed 要填確認日期 YYYY-MM-DD）');
  need(Array.isArray(spec.view) && spec.view.length === 3 && spec.view.every(Number.isFinite), 'view 要是 [前, 左, 上] 三個數字');
  const sources = spec.sources ?? {};
  for (const [id, s] of Object.entries(sources)) {
    need(s.title && /^https?:\/\/[^\s/]+\.[^\s]+/.test(s.url ?? ''), `來源 ${id} 缺標題或網址`);
    need(/^\d{4}-\d{2}-\d{2}$/.test(s.accessed ?? ''), `來源 ${id} 缺查閱日期 accessed`);
  }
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
  for (const id of Object.keys(sources)) need(used.has(id), `來源 ${id} 沒有任何零件引用`);
  return errors;
}

export const nodesOf = (spec) => spec.parts.flatMap((p) => (p.mirror ? [`${p.id}_L`, `${p.id}_R`] : [p.id]));

if (process.argv[1] === import.meta.filename) {
  const [slug, flag] = process.argv.slice(2);
  const spec = JSON.parse(readFileSync(`${import.meta.dirname}/../items/${slug}/parts.json`, 'utf8'));
  const errors = checkParts(spec, { draft: flag === '--draft' });
  for (const e of errors) console.log(`✗ ${e}`);
  const n = (s) => spec.parts.filter((p) => p.status === s).length;
  console.log(`PARTS ${errors.length ? 'FAIL' : 'OK'}：${spec.parts.length} 件，已查證 ${n('verified')}、同系列資料 ${n('family')}、示意 ${n('illustrative')}`);
  process.exit(errors.length ? 1 : 0);
}

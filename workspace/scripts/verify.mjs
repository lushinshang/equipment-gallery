// 驗證一件裝備：node verify.mjs <代號>。測的是 build 後、放在子路徑下的頁面（與 GitHub Pages 相同）。
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';
import { DURATION } from '../lib/timeline.js';
import { checkParts, nodesOf } from './check_parts.mjs';

const slug = process.argv[2];
const root = path.resolve(import.meta.dirname, '..');
const dir = `${root}/items/${slug}`;
const shots = `${root}/.verify/${slug}`;
const results = [];
const check = (name, problems) => {
  results.push(problems.length === 0);
  console.log(`${problems.length ? '✗' : '✓'} ${name}${problems.length ? `：${problems.slice(0, 8).join('；')}${problems.length > 8 ? `…共 ${problems.length} 項` : ''}` : ''}`);
};
const finish = () => {
  const ok = results.every(Boolean);
  console.log(`VERIFY ${ok ? 'PASS' : 'FAIL'}：${results.filter(Boolean).length}/${results.length}`);
  process.exit(ok ? 0 : 1);
};

// ---------------------------------------------------------------- 資料與模型
const spec = JSON.parse(readFileSync(`${dir}/parts.json`, 'utf8'));
check('零件表：來源、狀態與欄位齊全', checkParts(spec));
if (!existsSync(`${dir}/model.glb`)) { check('模型檔', ['還沒有 model.glb，先執行 make.sh']); finish(); }
const glb = readFileSync(`${dir}/model.glb`);
const doc = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString());
const got = doc.scenes[doc.scene ?? 0].nodes.map((i) => doc.nodes[i].name);
const want = nodesOf(spec);
check(`模型零件與零件表相符（${want.length} 個節點，${(glb.length / 1024).toFixed(0)} KB）`,
  [...want.filter((n) => !got.includes(n)).map((n) => `缺 ${n}`), ...got.filter((n) => !want.includes(n)).map((n) => `多 ${n}`)]);
if (!results.at(-1)) finish();
const detailed = spec.parts.filter((p) => p.details);
const childrenOf = (name) => (doc.nodes.find((n) => n.name === name)?.children ?? []).map((i) => doc.nodes[i].name);
if (detailed.length) check(`模型細部零件與零件表相符（${detailed.length} 項）`, detailed.flatMap((p) =>
  (p.mirror ? [`${p.id}_L`, `${p.id}_R`] : [p.id]).flatMap((side) => p.details.flatMap((d) => {
    const parent = d.in ? `${side}__${d.in}` : side;
    if (d.in && !childrenOf(side).includes(parent)) return [`${side} 缺子件 ${d.in}`];
    return childrenOf(parent).includes(`${parent}__${d.id}`) ? [] : [`${side} 缺 ${d.name}（${parent}__${d.id}）`];
  }))));
if (!results.at(-1)) finish();
const source = createHash('sha256').update(readFileSync(`${dir}/build.py`)).update(readFileSync(`${root}/scripts/modelkit.py`)).digest('hex');
check('模型是用目前的 build.py 做的', doc.scenes[doc.scene ?? 0].extras?.source === source ? [] : ['build.py 或 modelkit.py 改過，要重跑 make.sh']);

// ---------------------------------------------------------------- 建置並模擬子路徑
const dist = `${root}/.build/dist-${slug}`;
execFileSync('npx', ['vite', 'build', '--base=./', '--outDir', dist, '--emptyOutDir', '--logLevel', 'error'], { cwd: root, stdio: 'inherit' });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.glb': 'model/gltf-binary', '.jpg': 'image/jpeg' };
const server = http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const file = path.join(dist, p.replace(/^\/site\//, '/'));
  if (!p.startsWith('/site/') || !existsSync(file) || statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
  createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/site`;
mkdirSync(shots, { recursive: true });
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'] });

// ---------------------------------------------------------------- 頁面內的量測
function measureLabels(mayCover = false) {
  const V = window.__viewer, stage = V.canvas.getBoundingClientRect();
  const shown = [...document.querySelectorAll('.label')].filter((e) => e.offsetParent && e.style.display !== 'none').map((e) => [e.textContent, e.getBoundingClientRect()]);
  const bad = [];
  shown.forEach(([a, r], i) => {
    if (r.left < stage.left - 1 || r.right > stage.right + 1 || r.top < stage.top - 1 || r.bottom > stage.bottom + 1) bad.push(`「${a}」超出畫面`);
    for (const [b, q] of shown.slice(i + 1)) if (r.left < q.right && q.left < r.right && r.top < q.bottom - 1 && q.top < r.bottom - 1) bad.push(`「${a}」與「${b}」重疊`);
    if (!mayCover) for (const fx of [0.05, 0.35, 0.65, 0.95]) if (V.picker.at(r.left + r.width * fx, r.top + r.height / 2)) { bad.push(`「${a}」蓋住模型`); break; }
  });
  return { count: shown.length, bad };
}
function measureOverlap() {
  const V = window.__viewer;
  const boxes = V.nodes.map((n) => [n.name, new V.THREE.Box3().setFromObject(n, true)]);
  const eps = 1e-4, bad = [];
  boxes.forEach(([a, p], i) => boxes.slice(i + 1).forEach(([b, q]) => {
    if (['x', 'y', 'z'].every((k) => p.min[k] < q.max[k] - eps && q.min[k] < p.max[k] - eps)) bad.push(`${a}×${b}`);
  }));
  return bad;
}
// 每個零件找一個真的點得到的畫面位置
function findClickPoints() {
  const V = window.__viewer, stage = V.canvas.getBoundingClientRect(), v = new V.THREE.Vector3(), out = {};
  for (const p of V.parts) {
    let found = null;
    for (const node of p.nodes) node.traverse((o) => {
      if (found || !o.isMesh) return;
      const pos = o.geometry.attributes.position, index = o.geometry.index, tris = index.count / 3, step = Math.max(1, Math.floor(tris / 150));
      for (let t = 0; t < tris && !found; t += step) {
        const c = new V.THREE.Vector3();
        for (let k = 0; k < 3; k++) c.add(v.fromBufferAttribute(pos, index.getX(t * 3 + k)));
        o.localToWorld(c.divideScalar(3)).project(V.camera);
        // 點擊座標會被瀏覽器取整數，所以只用整數像素，並要求周圍 3×3 都是同一個零件
        const x = Math.round(stage.left + (c.x * 0.5 + 0.5) * stage.width), y = Math.round(stage.top + (-c.y * 0.5 + 0.5) * stage.height);
        if (x > stage.left && x < stage.right && y > stage.top && y < stage.bottom && [0, 1, 2, 3, 4, 5, 6, 7, 8].every((k) => V.picker.at(x + (k % 3) - 1, y + Math.floor(k / 3) - 1) === node)) found = [x, y];
      }
    });
    out[p.spec.id] = found;
  }
  return out;
}
const readMaterials = () => window.__viewer.nodes.flatMap((n) => { const out = []; n.traverse((o) => o.isMesh && [].concat(o.material).forEach((m) => out.push({ part: n.userData.part, shell: n.userData.shell, opacity: m.opacity, emissive: m.emissive.getHexString() }))); return out; });
// 零件表、每一筆來源、權利說明與聯絡方式都要直接看得到，不能收合或藏起來
function measureAbout({ parts, sources, rights }) {
  const root = document.querySelector('#about'), bad = [];
  if (!root) return ['沒有這個區塊'];
  const shown = (e) => e?.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getBoundingClientRect().height > 0;
  const rows = [...root.querySelectorAll('tbody tr')].filter(shown);
  if (rows.length !== parts.length) bad.push(`零件表 ${rows.length} 列，應為 ${parts.length}`);
  for (const [id, s] of Object.entries(sources)) {
    const li = root.querySelector(`#source-${id}`);
    if (!shown(li) || !li.textContent.includes(s.title) || !li.textContent.includes(s.accessed)) bad.push(`看不到來源「${s.title}」`);
    else if ((li.querySelector('a')?.href ?? '') !== (s.url ? new URL(s.url).href : '')) bad.push(`來源「${s.title}」的連結不對`);
  }
  for (const p of parts) for (const d of p.details ?? []) {
    const dd = [...root.querySelectorAll('.pieces dd')].filter(shown).find((e) => e.textContent.includes(d.name) && (d.status === 'illustrative' ? e.textContent.includes('示意') : e.textContent.includes(d.evidence)));
    if (!dd) bad.push(`看不到細部零件「${p.name}／${d.name}」的依據`);
  }
  const text = [...root.querySelectorAll('dd')].filter(shown).map((e) => e.textContent).join('');
  for (const [k, v] of Object.entries({ 使用方式: rights.use, 權利人: rights.owners, 非官方聲明: '非官方' })) if (!text.includes(v)) bad.push(`看不到${k}`);
  if (!shown(root.querySelector('.made-by-ai')) || !root.querySelector('.made-by-ai').textContent.includes('AI 查詢網路')) bad.push('看不到「AI 查詢網路資料製作」');
  if (!shown(root.querySelector('dd a[href*="/issues"]'))) bad.push('看不到聯絡方式');
  return bad;
}
const homePositions = () => window.__viewer.nodes.map((n) => n.position.toArray().map((x) => x.toFixed(5)).join());

async function open(name, url, options) {
  const context = await browser.newContext({ reducedMotion: 'reduce', ...options });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('requestfailed', (r) => errors.push(`請求失敗 ${r.url()}`));
  page.on('response', (r) => r.status() >= 400 && errors.push(`${r.status()} ${r.url()}`));
  if (name.startsWith('runway')) page.setDefaultTimeout(25000);
  await page.goto(url);
  return { page, errors, context, name };
}
const settle = async (page) => { await page.waitForFunction(() => window.__viewerFailed || window.__viewer?.settled, null, { timeout: 30000 }); if (await page.evaluate(() => window.__viewerFailed)) throw new Error('載入失敗'); await page.waitForTimeout(120); };
async function setRange(page, id, value) {
  await page.locator(id).evaluate((e, v) => { e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); }, value);
  await settle(page);
}
const wide = (page) => page.evaluate(() => (document.documentElement.scrollWidth > innerWidth ? [`頁面寬 ${document.documentElement.scrollWidth} > ${innerWidth}`] : []));
async function contrast(page) { // 模型區塊不可是單一顏色
  const png = await page.locator('.stage').screenshot({ style: '.labels, .actions { visibility: hidden }' }); // 標籤文字不算
  return page.evaluate(async (b64) => {
    const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const c = new OffscreenCanvas(160, 90).getContext('2d');
    c.drawImage(img, 0, 0, 160, 90);
    const d = c.getImageData(0, 0, 160, 90).data, seen = new Set();
    for (let i = 0; i < d.length; i += 4) seen.add((d[i] >> 4) * 256 + (d[i + 1] >> 4) * 16 + (d[i + 2] >> 4));
    return seen.size < 12 ? [`畫面只有 ${seen.size} 種顏色，模型可能沒畫出來`] : [];
  }, png.toString('base64'));
}

async function run(name, options, desktop) {
  const { page, errors, context } = await open(name, `${base}/items/${slug}/index.html`, options);
  const out = [];
  const add = (label, problems) => out.push([`${name}：${label}`, problems]);
  try {
    await settle(page);
  } catch {
    add('頁面載入', ['模型沒有載入完成', ...errors]);
    await context.close();
    return out;
  }
  const home = await page.evaluate(homePositions);
  const clean = await page.evaluate(readMaterials); // 任何操作之前的原色
  await page.screenshot({ path: `${shots}/${name}_0.png` });
  add('畫面有內容', await contrast(page));
  add('沒有水平捲動', await wide(page));
  add('頁面直接列出零件表、來源與權利說明', await page.evaluate(measureAbout, spec));
  // 說明在模型下方，第一屏要有連結，點了真的看得到
  const jump = [], link = page.locator('header .to-sources');
  const inView = (e) => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.right <= innerWidth && r.height > 0; };
  if (!await link.count() || !await link.evaluate(inView)) jump.push('第一屏看不到「資料來源」連結');
  else {
    await link.click({ timeout: 5000 }).catch(() => jump.push('連結點不到'));
    if (!await page.locator('#about h2', { hasText: '資料來源' }).evaluate(inView)) jump.push('點了沒有跳到資料來源');
    await page.evaluate(() => scrollTo(0, 0));
  }
  add('第一屏的連結可以跳到資料來源', jump);
  if (!spec.drive && await page.locator('.modes').count()) add('沒有設定情境，就不該有情境鈕', ['出現了情境鈕']);
  if (!spec.launch && await page.locator('.launch').count()) add('沒有設定發射，就不該有發射鈕', ['出現了發射鈕']);
  if (!spec.motions && await page.locator('#fly').count()) add('沒有設定動作，就不該有飛行鈕', ['出現了飛行鈕']);
  if (spec.motions && !spec.motions.runway) add('飛行鈕文字正確', await page.evaluate(() => document.querySelector('#fly')?.textContent === '飛行' ? [] : ['應顯示「飛行」']));
  // 從預設、對側、後方、下方看；任一方向看得到就算
  const unseen = new Set(spec.parts.filter((p) => !p.inner).map((p) => p.id));
  for (const flip of [[1, 1, 1], [-1, 1, 1], [1, 1, -1], [1, -1, 1], [1, -1, -1]]) {
    if (!unseen.size) break;
    await page.evaluate((f) => window.__viewer.lookFrom(f), flip);
    for (const [id, point] of Object.entries(await page.evaluate(findClickPoints))) if (point) unseen.delete(id);
  }
  await page.evaluate(() => window.__viewer.lookFrom([1, 1, 1]));
  await settle(page);
  add('組合時，未標 inner 的零件從外面看得到', spec.parts.filter((p) => unseen.has(p.id)).map((p) => p.name));

  const labelProblems = [];
  let atFull = null;
  for (const t of [0, 0.25, 0.5, 0.75, 1]) {
    await setRange(page, '#explode', t);
    const m = await page.evaluate(measureLabels);
    labelProblems.push(...m.bad.map((b) => `${t * 100}% ${b}`));
    if (t === 0.5) await page.screenshot({ path: `${shots}/${name}_50.png` });
    if (t === 1) atFull = m.count;
  }
  await page.screenshot({ path: `${shots}/${name}_100.png` });
  add(desktop ? `標籤不重疊、不出界、不蓋模型（${atFull} 個）` : '手機預設不顯示標籤',
    [...labelProblems, ...(atFull !== (desktop ? spec.parts.length : 0) ? [`標籤數 ${atFull}`] : [])]);
  if (desktop) add('完全分解時零件兩兩不重疊', await page.evaluate(measureOverlap));

  // 標籤按鈕
  const button = [];
  const press = async () => { await page.locator('#labels').click({ timeout: 5000 }); await settle(page); };
  if (desktop) {
    await press();
    if ((await page.evaluate(measureLabels)).count) button.push('按了「隱藏標籤」仍看得到');
    await press();
    if ((await page.evaluate(measureLabels)).count !== atFull) button.push('再按一次沒有恢復');
  } else try {
    await press();
    for (const t of [0, 0.5, 1]) {
      await setRange(page, '#explode', t);
      const m = await page.evaluate(measureLabels, true);
      button.push(...m.bad.map((b) => `${t * 100}% ${b}`));
      if (m.count < Math.min(3, spec.parts.length)) button.push(`${t * 100}% 只看得到 ${m.count} 個`);
      if (t !== 0.5) await page.screenshot({ path: `${shots}/${name}_labels_${t * 100}.png` });
    }
    for (const p of spec.parts) {
      await page.locator(`.parts button[data-id="${p.id}"]`).click();
      await settle(page);
      if (!await page.evaluate(() => { const e = document.querySelector('.label.focus'); return !!e?.offsetParent && e.style.display !== 'none'; })) button.push(`選了 ${p.name} 卻沒有顯示它的標籤`);
    }
    await page.locator('.parts button[aria-pressed="true"]').click();
    await press();
    await page.evaluate(() => scrollTo(0, 0));
    await settle(page);
  } catch (e) { button.push(e.message.split('\n')[0]); }
  add(desktop ? '標籤按鈕可以開關' : '手機打開標籤：不重疊、不出界，選取的零件一定有標籤', button);

  // 真實點擊每個零件
  const points = await page.evaluate(findClickPoints);
  const missed = [];
  for (const p of spec.parts) {
    if (!points[p.id]) { missed.push(`${p.name} 被完全擋住`); continue; }
    await (desktop ? page.mouse.click(...points[p.id]) : page.touchscreen.tap(...points[p.id]));
    const title = await page.locator('#card h3').textContent({ timeout: 2000 }).catch(() => null);
    if (title !== p.name) missed.push(`點 ${p.name} 卻顯示 ${title}`);
    if (!!p.details !== !!await page.locator('#teardown').count()) missed.push(`${p.name} ${p.details ? '沒有' : '不該有'}「拆解內部」`);
  }
  add(`分解後 ${spec.parts.length} 個零件都點得到，說明卡正確`, missed);
  if (!desktop) await page.screenshot({ path: `${shots}/${name}_card.png` });

  if (desktop) {
    await page.locator(`.parts button[data-id="${spec.parts.at(-1).id}"]`).click();
    if (await page.evaluate(() => window.__viewer.selected)) await page.locator('.parts button[aria-pressed="true"]').click();
    await page.mouse.move(2, 2);
    await settle(page);
    const stuck = (await page.evaluate(readMaterials)).some((m, i) => m.emissive !== clean[i].emissive) ? ['點選並取消後顏色沒有還原'] : [];
    let glowed = 0;
    for (const p of spec.parts) {
      if (!points[p.id]) continue;
      await page.mouse.move(...points[p.id]);
      if ((await page.evaluate(readMaterials)).some((m, i) => m.emissive !== clean[i].emissive)) glowed++;
      await page.mouse.move(2, 2);
      const after = await page.evaluate(readMaterials);
      if (after.some((m, i) => m.emissive !== clean[i].emissive)) stuck.push(`${p.name} 高亮後沒有還原`);
    }
    if (!glowed) stuck.push('滑過零件沒有高亮');
    add('滑過高亮，移開後完全還原', stuck);

    // 放開的位置可能在零件上或空白處，所以「沒選取」與「已選取」各拖一次，選取都不可改變
    const first = spec.parts.find((p) => points[p.id]);
    const [x, y] = points[first.id];
    const dragged = [];
    for (const start of [null, first.id]) {
      if (start) await page.locator(`.parts button[data-id="${start}"]`).click();
      const before = await page.evaluate(() => window.__viewer.camera.position.toArray().join());
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 50, y + 12, { steps: 5 });
      await page.mouse.up();
      await settle(page);
      const now = await page.evaluate(() => [window.__viewer.selected, window.__viewer.camera.position.toArray().join()]);
      if (now[0] !== start) dragged.push(`拖曳後選取從 ${start} 變成 ${now[0]}`);
      if (now[1] === before) dragged.push('拖曳沒有旋轉');
      await page.locator('#reset').click();
      await settle(page);
    }
    await page.locator(`.parts button[data-id="${first.id}"]`).click();
    add('拖曳旋轉不會誤觸點選', dragged);
    await setRange(page, '#explode', 0);

    if (spec.parts.some((p) => p.shell)) {
      await page.locator('#xray').click();
      await settle(page);
      const x1 = await page.evaluate(readMaterials);
      await page.screenshot({ path: `${shots}/${name}_xray.png` });
      await page.locator('#xray').click();
      await settle(page);
      const x2 = await page.evaluate(readMaterials);
      add('透視只影響外殼，關閉後還原', [
        ...new Set(x1.flatMap((m, i) => (m.shell ? (m.opacity > 0.3 ? [`${m.part} 沒有變透明`] : []) : m.opacity !== clean[i].opacity ? [`${m.part} 被連帶影響`] : []))),
        ...(x2.some((m, i) => m.opacity !== clean[i].opacity) ? ['關閉後沒有還原'] : [])]);
      await setRange(page, '#cut', 0.5);
      await page.screenshot({ path: `${shots}/${name}_cut.png` });
      await setRange(page, '#cut', 0);
    }
    await page.locator('#toggle').click();
    await settle(page);
    const opened = await page.evaluate(() => window.__viewer.explode);
    await page.locator('.stage').screenshot({ path: `${dir}/cover.jpg`, type: 'jpeg', quality: 82 });
    await page.locator('#toggle').click();
    await settle(page);
    add('「全部拆開／組合回去」可用，收回後完全歸位', [
      ...(opened !== 1 ? ['按鈕沒有拆開'] : []),
      ...((await page.evaluate(homePositions)).some((p, i) => p !== home[i]) ? ['零件沒有回到原位'] : [])]);
  }
  add('沒有錯誤訊息或失敗的請求', errors);
  await context.close();
  return out;
}

// 一般動態模式（有慣性）：轉過視角後仍要看得到全部零件，重設要真的回到原位
async function runMotion() {
  const { page, errors, context } = await open('動態', `${base}/items/${slug}/index.html`, { viewport: { width: 1280, height: 720 }, reducedMotion: 'no-preference' });
  const outside = [], reset = [];
  try {
    await settle(page);
    const pose = () => page.evaluate(() => window.__viewer.camera.position.toArray());
    const start = await pose();
    const drag = async (dx, dy) => { await page.mouse.move(420, 330); await page.mouse.down(); await page.mouse.move(420 + dx, 330 + dy, { steps: 4 }); await page.mouse.up(); };
    await drag(200, 40);
    await page.locator('#reset').click();
    await page.waitForTimeout(600);
    const end = await pose();
    const off = Math.hypot(...end.map((v, i) => v - start[i])) / Math.hypot(...start);
    if (off > 0.005) reset.push(`鏡頭偏離原位 ${(off * 100).toFixed(1)}%`);
    await drag(160, -30);
    await page.locator('#toggle').click();
    await page.waitForFunction(() => window.__viewer.explode === 1, null, { timeout: 30000 });
    await page.waitForTimeout(300);
    outside.push(...await page.evaluate(() => {
      const V = window.__viewer, v = new V.THREE.Vector3(), bad = [];
      for (const n of V.nodes) {
        const b = new V.THREE.Box3().setFromObject(n);
        for (let i = 0; i < 8; i++) {
          v.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).project(V.camera);
          if (Math.abs(v.x) > 1 || Math.abs(v.y) > 1) { bad.push(`${n.name} 超出畫面`); break; }
        }
      }
      return bad;
    }));
    await page.screenshot({ path: `${shots}/motion_100.png` });
  } catch (e) { errors.push(e.message.split('\n')[0]); }
  await context.close();
  return [['動態：拖曳後立刻重設，鏡頭回到原位', reset], ['動態：轉過視角再拆開，零件都在畫面內', outside], ['動態：沒有錯誤訊息', errors]];
}

// 飛行：減少動態時直接切到結果，適合逐項量測
const pose = () => window.__viewer.nodes.flatMap((n) => { const out = []; n.traverse((o) => out.push([o.name, ...o.position.toArray(), ...o.quaternion.toArray(), +o.visible].map((v) => (typeof v === 'number' ? v.toFixed(5) : v)).join())); return out; });
const bodyTilt = () => 2 * Math.acos(Math.min(1, Math.abs(window.__viewer.root.quaternion.w))) * 180 / Math.PI;
async function skyColour(page) { // 畫面左下角的平均色，與雲的變化
  const png = await page.locator('.stage').screenshot();
  return page.evaluate(async (b64) => {
    const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const c = new OffscreenCanvas(img.width, img.height).getContext('2d');
    c.drawImage(img, 0, 0);
    const d = c.getImageData(0, img.height - 90, 200, 80).data;
    const sum = [0, 0, 0];
    for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) sum[k] += d[i + k];
    return { rgb: sum.map((v) => v / (d.length / 4)), pixels: Array.from(d.filter((_, i) => i % 16 === 0)) };
  }, png.toString('base64'));
}
async function runFlight(name, options) {
  const { page, errors, context } = await open(name, `${base}/items/${slug}/index.html`, options);
  const out = [], add = (label, problems) => out.push([`${name}：${label}`, problems]);
  const { stow = [], actions } = spec.motions;
  const fly = [], act = [], ex = [], back = [];
  const tap = async (selector) => { await page.locator(selector).click({ timeout: 5000 }); await settle(page); };
  try {
    await settle(page);
    const parked = await page.evaluate(pose), ground = (await skyColour(page)).rgb;
    if (await page.locator('.actions').isVisible()) fly.push('停放時就出現動作鈕');
    await tap('#fly');
    const { rgb: sky, pixels } = await skyColour(page);
    await page.waitForTimeout(1000);
    const later = (await skyColour(page)).pixels;
    if (pixels.some((v, i) => Math.abs(v - later[i]) > 2)) fly.push('減少動態時雲還在動');
    if (sky[2] - sky[0] < 25 || Math.abs(ground[2] - ground[0]) > 20) fly.push(`背景沒有從灰底變成天空（${ground.map(Math.round)} → ${sky.map(Math.round)}）`);
    fly.push(...(await page.evaluate((ids) => window.__viewer.nodes.filter((n) => ids.includes(n.userData.part) && n.visible).map((n) => `${n.name} 沒有收起`), stow.map((m) => m.part))));
    await page.screenshot({ path: `${shots}/${name}_sky.png` });
    fly.push(...(await wide(page)));
    const box = await page.locator('.stage').boundingBox();
    for (const b of await page.locator('.actions button').all()) { const r = await b.boundingBox(); if (r.x < box.x || r.x + r.width > box.x + box.width) fly.push('動作鈕超出畫面'); }
    const cruise = await page.evaluate(pose);
    for (const a of actions) {
      const moved = async () => (await page.evaluate(pose)).some((p, i) => p !== cruise[i]);
      const flame = () => page.evaluate((id) => !!window.__viewer.flight.actions.find((x) => x.def.id === id).flame?.visible, a.id);
      await tap(`[data-action="${a.id}"]`);
      if (a.moves && !await moved()) act.push(`${a.name}：零件沒有動`);
      if (a.flame && !await flame()) act.push(`${a.name}：沒有火焰`);
      if (a.roll && await page.evaluate(bodyTilt) < Math.abs(a.roll) * 0.3) act.push(`${a.name}：機身沒有傾斜`);
      for (const m of a.moves ?? []) {
        const signs = await page.evaluate(([part, child]) => window.__viewer.nodes.filter((n) => n.userData.part === part).map((n) => { const o = child ? n.getObjectByName(`${n.name}__${child}`) : n; return Math.sign(o.quaternion.x * o.userData.axis[0] + o.quaternion.y * o.userData.axis[1] + o.quaternion.z * o.userData.axis[2]); }), [m.part, m.child]);
        if (signs.length === 2 && (signs[0] === signs[1]) === !!m.opposite) act.push(`${a.name}：${m.part} ${m.child ?? ''} 左右方向不對`);
      }
      await page.screenshot({ path: `${shots}/${name}_${a.id}.png` });
      await tap(`[data-action="${a.id}"]`);
      if (await moved() || await flame() || await page.evaluate(bodyTilt) > 0.5) act.push(`${a.name}：再按一次沒有恢復`);
    }
    for (const a of actions) await tap(`[data-action="${a.id}"]`);
    await tap('#toggle');
    ex.push(...await page.evaluate(measureOverlap));
    if (await page.evaluate(bodyTilt) > 0.01) ex.push('拆開時機身還是斜的');
    const points = await page.evaluate(findClickPoints);
    ex.push(...spec.parts.filter((p) => !points[p.id]).map((p) => `${p.name} 點不到`));
    await page.screenshot({ path: `${shots}/${name}_sky_100.png` });
    await tap('#toggle');
    if ((await page.evaluate(pose)).some((p, i) => p !== cruise[i])) back.push('收回後沒有回到飛行姿勢');
    await tap('#fly');
    if ((await page.evaluate(pose)).some((p, i) => p !== parked[i])) back.push('停放後零件沒有回到原位');
    if ((await skyColour(page)).rgb.some((v, i) => Math.abs(v - ground[i]) > 3)) back.push('停放後背景沒有還原');
  } catch (e) { errors.push(e.message.split('\n')[0]); }
  add('飛行時有天空、起落架收起、動作鈕在畫面內', fly);
  add('每個動作可以開、可以恢復，左右方向正確', act);
  add('飛行中拆開：先回正，零件不重疊、都點得到', ex);
  add('收回與停放後完全還原', back);
  add('飛行過程沒有錯誤訊息', errors);
  await context.close();
  return out;
}
// 一般動態：雲會動、滾轉會自己回正、動作途中拆開也會先回正
async function runFlightMotion() {
  const { page, errors, context } = await open('飛行動態', `${base}/items/${slug}/index.html`, { viewport: { width: 640, height: 600 }, reducedMotion: 'no-preference' });
  const bad = [];
  const until = (fn, arg, what) => page.waitForFunction(fn, arg, { timeout: 25000, polling: 100 }).catch(() => bad.push(what));
  try {
    await settle(page);
    if (spec.motions.runway) await page.evaluate(() => { window.__viewer.flight.rate = 6; });
    const parked = await page.evaluate(pose);
    await page.locator('#fly').click();
    await until(() => window.__viewer.flight.fly === 1, null, '起落架沒有收完');
    const a = (await skyColour(page)).pixels;
    await page.waitForTimeout(1200);
    const b = (await skyColour(page)).pixels;
    if (a.filter((v, i) => Math.abs(v - b[i]) > 4).length < a.length * 0.03) bad.push('雲沒有動');
    const roll = spec.motions.actions.find((x) => x.roll);
    if (roll) {
      await page.locator(`[data-action="${roll.id}"]`).click();
      await until(() => window.__viewer.flight.actions.find((x) => x.def.roll).v > 0.15, null, '滾轉沒有開始');
      await until(() => window.__viewer.flight.actions.find((x) => x.def.roll).v === 0, null, '滾轉沒有自己結束');
      if (await page.evaluate(bodyTilt) > 3) bad.push('滾轉後沒有回正');
      await page.locator(`[data-action="${roll.id}"]`).click();
      await until(() => window.__viewer.flight.actions.find((x) => x.def.roll).v > 0.15, null, '第二次滾轉沒有開始');
      if (!spec.motions.runway) {
        // 滾到一半停放，還沒回正就再飛再滾：每一幀的傾斜變化都要小
        const jump = await page.evaluate(async (id) => {
          const V = window.__viewer, tilt = () => 2 * Math.atan2(V.root.quaternion.z, V.root.quaternion.w) * 180 / Math.PI, next = () => new Promise(requestAnimationFrame);
          const press = (s) => document.querySelector(s).click();
          while (Math.abs(tilt()) < 15) await next();
          press('#fly');
          for (let i = 0; i < 6; i++) await next();
          press('#fly');
          press(`[data-action="${id}"]`);
          let last = tilt(), max = 0;
          for (let i = 0; i < 40; i++) { await next(); max = Math.max(max, Math.abs(tilt() - last)); last = tilt(); }
          return max;
        }, roll.id);
        if (jump > 6) bad.push(`滾轉中途重來，機身一幀跳了 ${jump.toFixed(0)} 度`);
        await until(() => window.__viewer.flight.actions.find((x) => x.def.roll).v > 0.15, null, '第三次滾轉沒有開始');
      }
    }
    await page.locator('#toggle').click();
    const opening = await page.waitForFunction(() => window.__viewer.explode > 0 && { home: window.__viewer.flight.isHome }, null, { timeout: 25000 }).then((h) => h.jsonValue()).catch(() => null);
    if (!opening?.home) bad.push('還沒回正、起落架還沒放下就開始拆');
    await until(() => window.__viewer.explode === 1, null, '動作途中按拆開，沒有拆開');
    if (await page.evaluate(bodyTilt) > 0.01) bad.push('拆開時機身還是斜的');
    bad.push(...await page.evaluate(measureOverlap));
    await page.locator('#toggle').click();
    await until(() => window.__viewer.explode === 0, null, '沒有收回');
    await page.locator('#fly').click();
    await until(() => window.__viewer.settled, null, '停放後沒有靜止');
    if ((await page.evaluate(pose)).some((p, i) => p !== parked[i])) bad.push('停放後零件沒有回到原位');
  } catch (e) { errors.push(e.message.split('\n')[0]); }
  await context.close();
  return [['飛行動態：雲會動、滾轉自動回正、途中可拆開、停放後還原', [...bad, ...errors]]];
}

// 停在指定時刻量實際頂點，避免逐幀往返或等動畫。
function measureRunway({ runway, stow = [], slug }) {
  const { THREE, root, nodes, camera, flight, seek } = window.__viewer;
  const { span } = flight, eps = 0.05 * span / 18;
  const contact = [], gear = [], outside = [], v = new THREE.Vector3(), box = new THREE.Box3();
  const parts = stow.flatMap((m) => nodes.filter((n) => n.userData.part === m.part).map((n) => m.child ? n.getObjectByName(`${n.name}__${m.child}`) : n));
  // 測試筒用其他零件模擬收輪，僅在停放時判斷一次哪些零件應貼地。
  const wheels = parts.filter((n) => slug !== 'demo' || Math.abs(box.setFromObject(n, true).min.y - flight.floor) <= eps);
  const offset = (n) => box.setFromObject(n, true).getCenter(v).z - runway.axle[0];
  const main = wheels.filter((n) => Math.abs(offset(n)) <= 0.1 * span);
  const front = wheels.filter((n) => offset(n) > 0.1 * span);
  if (slug === 'f-16v-block70' && (wheels.length !== 3 || front.length !== 1 || main.length !== 2))
    contact.push(`應檢查前輪 1、左右主輪 2，實際前輪 ${front.length}、主輪 ${main.length}、共 ${wheels.length}`);
  let landed = false, down = false;
  for (const mode of ['takeoff', 'landing']) {
    const end = flight.runway.duration[mode] * 10;
    for (let i = 0; i <= end; i++) {
      const t = i / 10, at = `${mode === 'takeoff' ? '起飛' : '降落'} ${t} 秒`;
      seek(mode, t);
      root.updateMatrixWorld(true);
      const { height, pitch, stow } = flight.runway.state(mode, t), y = flight.groundY;
      let low = Infinity;
      for (const n of nodes) {
        if (!n.visible) continue;
        const b = new THREE.Box3();
        n.traverseVisible((o) => { if (o.isMesh) b.union(box.setFromObject(o, true)); });
        if (b.isEmpty()) continue;
        low = Math.min(low, b.min.y);
        if (i % 5) continue;
        for (let k = 0; k < 8; k++) {
          v.set(k & 1 ? b.max.x : b.min.x, k & 2 ? b.max.y : b.min.y, k & 4 ? b.max.z : b.min.z).project(camera);
          if (Math.max(Math.abs(v.x), Math.abs(v.y), Math.abs(v.z)) > 1) { outside.push(`${at} ${n.name} 超出畫面`); break; }
        }
      }
      const gap = low - y;
      if (!Number.isFinite(gap) || gap < -eps || (height === 0 && gap > eps)) contact.push(`${at} 最低點離地 ${gap.toFixed(4)}`);
      if (height !== 0) continue;
      if (stow !== 0 || parts.some((n) => !n.visible)) gear.push(`${at} 起落架沒有完全放下`);
      for (const n of pitch === 0 ? wheels : main) {
        const gap = box.setFromObject(n, true).min.y - y;
        if (!Number.isFinite(gap) || Math.abs(gap) > eps) contact.push(`${at} ${n.name} 離地 ${gap.toFixed(4)}`);
      }
      if (mode !== 'landing') continue;
      if (!landed) {
        landed = true;
        const actual = THREE.MathUtils.radToDeg(Math.asin(v.set(0, 0, 1).applyQuaternion(root.quaternion).y));
        if (pitch < runway.approach * 0.8 || actual < runway.approach * 0.8) gear.push(`${at} 著地時抬頭不足（設定 ${pitch}°，實際 ${actual.toFixed(2)}°）`);
        for (const n of front) if (box.setFromObject(n, true).min.y <= y) gear.push(`${at} ${n.name} 太早著地`);
      } else down = front.every((n) => Math.abs(box.setFromObject(n, true).min.y - y) <= eps);
    }
  }
  if (!landed) gear.push('降落時沒有著地');
  else if (front.length && !down) gear.push('降落後前輪沒有貼地');
  seek(null);
  return { contact, gear, outside };
}

const runwayReady = async (page) => {
  await page.waitForFunction(() => window.__viewerFailed || window.__viewer?.settled, null, { timeout: 25000 }).catch(() => { throw new Error('等待起降頁面載入逾時'); });
  if (await page.evaluate(() => window.__viewerFailed)) throw new Error('模型載入失敗');
};
async function runRunway(name, options) {
  const { page, errors, context } = await open(name, `${base}/items/${slug}/index.html`, options);
  const out = [], add = (label, problems) => out.push([`${name}：${label}`, problems]);
  try {
    await runwayReady(page);
    const { contact, gear, outside } = await page.evaluate(measureRunway, { ...spec.motions, slug });
    add('起降全程不穿地、在地面時輪子貼地', contact);
    add('起落架時機正確，主輪先著地', gear);
    add('起降全程飛機在畫面內', outside);
    const view = [];
    for (const [mode, times] of [['takeoff', [2, 5, 6.4, 8]], ['landing', [2, 4.5, 6.5, 9]]]) for (const t of times) {
      await page.evaluate(([m, s]) => new Promise((resolve, reject) => {
        window.__viewer.seek(m, s);
        const timer = setTimeout(() => reject(new Error('等待起降畫面重畫逾時')), 25000);
        requestAnimationFrame(() => { clearTimeout(timer); resolve(); });
      }), [mode, t]);
      const png = await page.screenshot({ path: `${shots}/${name}_${mode}_${t}.png` });
      if (mode !== 'takeoff' || t !== 2) continue;
      errors.push(...await wide(page));
      errors.push(...await page.evaluate(() => {
        const bad = [];
        for (const el of document.querySelectorAll('.controls button, .controls input, .actions button')) {
          if (!el.offsetParent && el.closest('.actions')) continue;
          const r = el.getBoundingClientRect();
          if (!r.width || r.left < 0 || r.right > innerWidth || (innerHeight === 390 && r.bottom > 390)) bad.push(`「${el.textContent || el.id}」超出畫面`);
        }
        return bad;
      }));
      // 畫面中央偏下要有深色路面與明暗變化，排除藍天、雲和灰底。
      const road = await page.evaluate(async (b64) => {
        const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
        const c = new OffscreenCanvas(100, 30).getContext('2d'), r = window.__viewer.canvas.getBoundingClientRect();
        c.drawImage(img, r.left + r.width * 0.25, r.top + r.height * 0.79, r.width * 0.5, r.height * 0.19, 0, 0, 100, 30);
        const d = c.getImageData(0, 0, 100, 30).data;
        let dark = 0, min = 255, max = 0;
        for (let i = 0; i < d.length; i += 4) {
          if (d[i + 2] - d[i] < 25 && d[i] < 200) dark++;
          min = Math.min(min, d[i]);
          max = Math.max(max, d[i]);
        }
        return dark > 300 && max - min > 5;
      }, png.toString('base64'));
      if (!road) view.push('起飛第 2 秒看不到跑道');
      // 機身姿勢相同，只有跑道在動
      const before = (await skyColour(page)).pixels;
      await page.evaluate(() => new Promise((done) => { window.__viewer.seek('takeoff', 2.4); requestAnimationFrame(() => requestAnimationFrame(done)); }));
      const after = (await skyColour(page)).pixels;
      if (before.filter((v, i) => Math.abs(v - after[i]) > 4).length < before.length * 0.03) view.push('滑跑時跑道沒有移動');
    }
    const { x, y, width, height } = await page.evaluate(() => {
      window.__viewer.seek('takeoff', 2);
      return window.__viewer.canvas.getBoundingClientRect().toJSON();
    });
    await page.mouse.move(x + width / 2, y + height * 0.85);
    await page.mouse.down();
    await page.mouse.move(x + width / 2, y + height * 0.15, { steps: 5 });
    await page.mouse.up();
    if (!await page.evaluate(() => window.__viewer.camera.position.y > window.__viewer.flight.groundY)) view.push('鏡頭轉到地面下');
    add('畫面有跑道，視角轉不到地面下', view);
    errors.push(...await page.evaluate(() => {
      const V = window.__viewer, btn = document.querySelector('#fly'), bad = [];
      V.seek(null);
      if (btn.textContent !== '起飛') bad.push('停放時應顯示「起飛」');
      for (const flying of [true, false]) {
        btn.click();
        if (V.flight.seq || V.flight.flying !== flying) bad.push('減少動態時仍播放起降過程');
      }
      return bad;
    }));
  } catch (e) { errors.push(e.message.split('\n')[0]); }
  add('起降沒有錯誤訊息', errors);
  await context.close();
  return out;
}

async function runRunwayMotion() {
  const deadline = Date.now() + 120000; // 只防卡死；各步驟另有逾時
  const { page, errors, context } = await open('runway-motion', `${base}/items/${slug}/index.html`, { viewport: { width: 640, height: 600 }, reducedMotion: 'no-preference' });
  const bad = [], checks = [];
  const timer = setTimeout(() => {
    errors.push('起降動態檢查逾時');
    context.close().catch(() => {});
  }, deadline - Date.now());
  const until = (fn, arg, what) => page.waitForFunction(fn, arg, { timeout: 25000 }).catch(() => { throw new Error(what); });
  try {
    await runwayReady(page);
    const parked = await page.evaluate(pose), grey = (await skyColour(page)).rgb;
    checks.push(['起降動態：機腹正下方起飛時鏡頭平順抬升', await page.evaluate(async () => {
      const { THREE, camera, orbit, flight: f } = window.__viewer, bad = [];
      const next = () => new Promise(requestAnimationFrame);
      const dist = camera.position.distanceTo(orbit.target);
      camera.position.copy(orbit.target);
      camera.position.y -= dist;
      orbit.update();
      let last = await next();
      const dir = camera.getWorldDirection(new THREE.Vector3()), current = new THREE.Vector3();
      f.rate = 1;
      document.querySelector('#fly').click();
      if (f.seq?.mode !== 'takeoff') throw new Error('起飛沒有開始');
      while (f.seq && f.seq.t < 0.8) {
        const now = await next();
        if (camera.position.y <= f.groundY && f.sky.material.uniforms.fade.value > 0) bad.push('鏡頭在地面下就看得到跑道場景');
        camera.getWorldDirection(current);
        const angle = THREE.MathUtils.radToDeg(dir.angleTo(current));
        // 以每秒 60 幀換算，沿用播放端每幀最多推進 50 毫秒的限制。
        const limit = 15 * Math.max(1, Math.min(50, now - last) * 60 / 1000);
        if (angle > limit + 1e-6) bad.push(`鏡頭一幀跳了 ${angle.toFixed(2)} 度`);
        dir.copy(current);
        last = now;
      }
      if (camera.position.y <= f.groundY) bad.push('淡入後鏡頭仍在地面下');
      document.querySelector('#reset').click();
      return bad;
    })]);
    const frames = await page.evaluate(() => new Promise((resolve, reject) => {
      const V = window.__viewer, f = V.flight, btn = document.querySelector('#fly'), v = new V.THREE.Vector3(), frames = [];
      f.rate = 3;
      f.seq.t = 3.5;
      let cruise, id;
      const timer = setTimeout(() => { cancelAnimationFrame(id); reject(new Error('等待起飛接到巡航逾時')); }, 25000);
      function sample(now) {
        const pitch = V.THREE.MathUtils.radToDeg(Math.asin(v.set(0, 0, 1).applyQuaternion(V.root.quaternion).y));
        frames.push({ t: f.seq?.t, pitch, y: f.groundY });
        if (f.seq) {
          if (btn.textContent !== '略過' || !document.querySelector('.stage.playing') || !document.querySelector('#labels').disabled || V.settled) {
            clearTimeout(timer);
            return reject(new Error('起飛播放狀態、標籤鈕或「略過」鈕不正確'));
          }
        } else cruise ??= now;
        if (now - cruise >= 1000) { clearTimeout(timer); resolve(frames); }
        else id = requestAnimationFrame(sample);
      }
      id = requestAnimationFrame(sample);
    }));
    if (frames.filter((p) => p.t != null).length < 2) bad.push('起飛取樣不足');
    for (let i = 1; i < frames.length; i++) {
      const a = frames[i - 1], b = frames[i], delta = Math.abs(b.pitch - a.pitch);
      if (b.t == null) {
        if (delta > 1) bad.push(`接到巡航時一幀跳了 ${delta.toFixed(2)} 度`);
      } else if (!Number.isFinite(b.y) || delta > 25 * (b.t - a.t) + 1e-6) bad.push(`起飛 ${b.t.toFixed(2)} 秒角度跳動或地面高度異常`);
    }
    const result = async (flying) => {
      const ok = await page.evaluate((on) => {
        const { flight: f } = window.__viewer;
        return !f.seq && !document.querySelector('#labels').disabled && !document.querySelector('.stage.playing') && f.flying === on && f.sky.visible === on &&
          document.querySelector('#fly').textContent === (on ? '降落' : '起飛') && f.stow.every((m) => m.item.node.visible !== on);
      }, flying);
      if (!ok) bad.push(flying ? '沒有切到巡航' : '沒有切到停放');
      if (!flying && ((await page.evaluate(pose)).some((p, i) => p !== parked[i]) || await page.evaluate(bodyTilt) > 0.01)) bad.push('停放後姿勢沒有還原');
    };
    await result(true);
    const sky = (await skyColour(page)).rgb;
    if (sky[2] - sky[0] < 25) bad.push('巡航背景不是天空');
    checks.push(['起降動態：收輪途中降落，起落架連續且不閃爍', await page.evaluate(async () => {
      const { flight: f, THREE } = window.__viewer, bad = [];
      const next = () => new Promise(requestAnimationFrame);
      const slider = document.querySelector('#explode'), btn = document.querySelector('#fly');
      for (const value of [1, 0]) {
        slider.value = value;
        slider.dispatchEvent(new Event('input', { bubbles: true }));
        await next();
      }
      let last = await next();
      while (f.fly < 0.25) last = await next();
      if (f.fly >= 1) bad.push('未取樣到收輪途中');
      const previous = f.stow.map(({ item }) => item.node.quaternion.clone());
      f.rate = 2;
      btn.click();
      if (f.seq?.mode !== 'landing') throw new Error('降落沒有開始');
      while (f.seq && f.seq.t < 2.8) {
        const now = await next(), dt = Math.min(0.05, (now - last) / 1000) * f.rate;
        last = now;
        if (f.fly < 1 && (f.sample || f.seq.t || btn.textContent !== '略過')) bad.push('收輪完成前已播放降落或無法略過');
        f.stow.forEach(({ item: { node }, angle }, i) => {
          const delta = previous[i].angleTo(node.quaternion);
          // 收輪與放輪的平滑曲線斜率上限分別為 1.5/1.6、1.5/1.8。
          if (delta > Math.abs(angle) * dt * 1.5 / 1.6 + 1e-6) bad.push(`${node.name} 一幀跳了 ${THREE.MathUtils.radToDeg(delta).toFixed(2)} 度`);
          if (node.visible !== (f.fly < 1 || f.sample?.stow < 1)) bad.push(`${node.name} 收放途中顯示異常`);
          previous[i].copy(node.quaternion);
        });
      }
      f.rate = 10;
      return bad;
    })]);
    await until(() => !window.__viewer.flight.seq && window.__viewer.settled, null, '等待降落結束逾時');
    await result(false);
    if ((await skyColour(page)).rgb.some((v, i) => Math.abs(v - grey[i]) > 3)) bad.push('停放後背景沒有回到灰底');

    const midway = async (mode, split = false) => {
      await page.evaluate(() => document.querySelector('#fly').click());
      await until((m) => {
        const { seq, runway } = window.__viewer.flight;
        return seq?.mode === m && seq.t >= runway.duration[m] / 2;
      }, mode, '沒有播到起降途中');
      const targetY = await page.evaluate((split) => {
        const f = window.__viewer.flight, btn = document.querySelector('#fly');
        if (!f.seq || btn.textContent !== '略過') throw new Error('播放途中沒有「略過」鈕');
        const flying = f.seq.mode === 'takeoff', y = window.__viewer.orbit.target.y;
        document.querySelector(split ? '#toggle' : '#fly').click();
        if (!split && (f.seq || f.flying !== flying || f.fly !== +flying)) throw new Error('略過沒有立即切到結果');
        return y;
      }, split);
      if (!split) {
        await until(() => window.__viewer.settled, null, '略過後狀態沒有穩定');
        await result(mode === 'takeoff');
      }
      return targetY;
    };
    const original = await page.evaluate(() => {
      const { orbit, camera, flight: f } = window.__viewer;
      // 讓相機即使轉到正上方仍不夠高，確實觸發目標上移。
      const dy = f.floor - camera.position.distanceTo(orbit.target) - 0.2 * f.span - orbit.target.y;
      orbit.target.y += dy;
      camera.position.y += dy;
      orbit.update();
      return orbit.target.toArray();
    });
    const raised = await midway('takeoff');
    checks.push(['起降動態：略過後還原平移目標', await page.evaluate(([original, raised]) => {
      const { orbit, THREE, flight: f } = window.__viewer, bad = [];
      if (raised <= original[1] + 0.01 * f.span) bad.push('起飛時未抬高目標');
      const gap = orbit.target.distanceTo(new THREE.Vector3(...original)) / f.span;
      if (gap > 0.01) bad.push(`略過後目標偏移 ${gap.toFixed(4)} 倍模型跨度`);
      document.querySelector('#reset').click();
      return bad;
    }, [original, raised])]);
    await midway('landing');
    await midway('takeoff', true);
    await until(() => window.__viewer.explode === 1, null, '起飛途中沒有拆開');
    bad.push(...await page.evaluate(measureOverlap));
    await page.evaluate(() => document.querySelector('#toggle').click());
    await until(() => window.__viewer.explode === 0 && window.__viewer.settled, null, '拆開後沒有收回');
    await midway('landing');
  } catch (e) { errors.push(e.message.split('\n')[0]); }
  clearTimeout(timer);
  await context.close();
  return [...checks, ['起降動態：播放順暢、可略過、途中可拆開、結束後還原', [...bad, ...errors]]];
}

async function runLandscape() {
  const { page, errors, context } = await open('手機橫屏', `${base}/items/${slug}/index.html`, { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
  try {
    await settle(page);
    for (const control of await page.locator('.controls button, .controls input').all()) {
      const box = await control.boundingBox();
      if (!box || box.y + box.height > 390) {
        const name = await control.evaluate((el) => el.textContent.trim() || el.id);
        errors.push(`第一屏看不到「${name}」`);
      }
    }
    if (await page.evaluate(measureLabels).then((m) => m.count)) errors.push('不該顯示引線標籤');
    errors.push(...(await wide(page)));
    await page.screenshot({ path: `${shots}/landscape_0.png` });
  } catch (e) { errors.push(e.message.split('\n')[0]); }
  await context.close();
  return [['手機橫屏：第一屏可操作、沒有標籤與捲動問題', errors]];
}

// ---------------------------------------------------------------- 車輛情境
// 光點朝哪裡走：和起點零件 → 終點零件的方向比。減少動態時看箭頭方向，一般動態時看實際位移
function measureFlow({ from, to, dt }) {
  const V = window.__viewer, { drive } = V, T = V.THREE, out = [];
  const centre = (id) => { const b = new T.Box3(); for (const n of V.nodes.filter((x) => x.userData.part === id)) b.expandByObject(n, true); return b.getCenter(new T.Vector3()); };
  const flows = drive.modes.flatMap((m) => m.flows).filter((f) => f.dots.visible && f.def.from === from && f.def.to === to);
  const aim = centre(to).sub(centre(from)).normalize(), m = new T.Matrix4();
  const read = (f) => Array.from({ length: f.count }, (_, i) => { f.dots.getMatrixAt(i, m); const p = new T.Vector3(), q = new T.Quaternion(), s = new T.Vector3(); m.decompose(p, q, s); return { p, d: new T.Vector3(0, 1, 0).applyQuaternion(q) }; });
  for (const f of flows) {
    const a = read(f);
    if (!dt) { out.push(a.reduce((n, x) => n + x.d.dot(aim), 0) / a.length); continue; }
    drive.step(dt, false);
    drive.pose();
    const moves = read(f).map((x, i) => x.p.sub(a[i].p)).filter((v) => v.length() < 0.2 * f.length); // 去掉從終點繞回起點的那一顆
    out.push(moves.reduce((n, v) => n + v.dot(aim), 0) / moves.length);
  }
  return out;
}
const flowsShown = () => window.__viewer.drive.modes.flatMap((m) => m.flows.filter((f) => window.__viewer.drive.group.visible && f.dots.visible && f.dots.material.opacity > 0.5).map(() => m.def.id));
const roadShown = () => { const d = window.__viewer.drive; return d.group.visible && !!d.road?.visible && d.road.material.uniforms.fade.value > 0.5; };
const xrayOn = () => window.__viewer.nodes.some((n) => { let on = false; if (n.userData.shell) n.traverse((o) => { if (o.isMesh && [].concat(o.material)[0].opacity < 0.3) on = true; }); return on; });
// 平移量看世界座標，轉動要連子節點一起看。歸位時逐一比對，不四捨五入。
function drivePose() {
  const { THREE, nodes } = window.__viewer;
  return nodes.map((n) => {
    const turns = [], local = [];
    n.traverse((o) => { turns.push(...o.quaternion.toArray()); local.push(...o.position.toArray(), ...o.scale.toArray(), +o.visible); });
    return { name: n.name, at: n.getWorldPosition(new THREE.Vector3()).toArray(), turns: turns.join(), local: local.join() };
  });
}
const changed = (now, parked) => now.some((p, i) => p.local !== parked[i].local || p.turns !== parked[i].turns || p.at.join() !== parked[i].at.join());

// 依零件表展開成節點；同名、同順序的不同群組仍要分開量包圍盒。
const moduleNodes = ({ groups }, parked) => parked.map(({ name, at, turns }) => {
  const i = groups.findIndex((g) => g.parts.includes(name.replace(/_[LR]$/, '')));
  const { name: label, order, mirror, shift: [f, s, z] } = groups[i], side = mirror ? name.slice(-2) : '';
  return { name, at, turns, order, block: `${label}${side}（${i + 1}）`, shift: [side === '_R' ? -s : s, z, f] };
});
function measureModules({ layout, caption }) {
  const { THREE, nodes } = window.__viewer, boxes = new Map(), bad = [];
  for (const { name, at, shift, block, turns } of layout) {
    const node = nodes.find((n) => n.name === name), q = [];
    node.traverse((o) => q.push(...o.quaternion.toArray()));
    if (q.join() !== turns) bad.push(`${name} 分開後不該轉動`);
    const delta = node.getWorldPosition(new THREE.Vector3()).sub(new THREE.Vector3(...at));
    if (!(delta.distanceTo(new THREE.Vector3(...shift)) <= 1e-3)) bad.push(`${name} 位移不符，實際為 (${delta.toArray().map((x) => x.toFixed(4))})`);
    if (!boxes.has(block)) boxes.set(block, new THREE.Box3());
    boxes.get(block).expandByObject(node, true);
  }
  [...boxes].forEach(([a, p], i, all) => {
    for (const [b, q] of all.slice(i + 1)) {
      if (['x', 'y', 'z'].every((k) => p.min[k] < q.max[k] - 1e-4 && q.min[k] < p.max[k] - 1e-4)) bad.push(`${a} 與 ${b} 重疊`);
    }
  });
  const text = document.querySelector('.modes small');
  if (!text.offsetParent || text.textContent !== `${caption}（示意）`) bad.push('分開後的說明不對');
  return bad;
}
const offscreen = () => {
  const V = window.__viewer, v = new V.THREE.Vector3(), bad = [];
  for (const n of V.nodes) {
    const b = new V.THREE.Box3().setFromObject(n, true);
    for (let i = 0; i < 8; i++) {
      v.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).project(V.camera);
      if (!(Math.max(Math.abs(v.x), Math.abs(v.y), Math.abs(v.z)) <= 1)) { bad.push(`${n.name} 超出畫面`); break; }
    }
  }
  return bad;
};
async function runDrive(name, options) {
  const { page, errors, context } = await open(name, `${base}/items/${slug}/index.html`, options);
  const out = [], add = (label, problems) => out.push([`${name}：${label}`, problems]);
  const { modes } = spec.drive;
  const show = [], flow = [], move = [], modules = [], back = [], still = [], ex = [];
  const tap = async (selector) => { await page.locator(selector).click({ timeout: 5000 }); await settle(page); };
  const press = async (m) => {
    const selector = `[data-mode="${m.id}"]`;
    if (!m.modules) return tap(selector);
    await page.locator(selector).click();
    if (!await page.evaluate(() => { const v = window.__viewer; v.stepDrive(0); return v.drive.idle(false); })) still.push(`${m.name}：沒有直接切到結果`);
    await settle(page);
  };
  try {
    await settle(page);
    const parked = await page.evaluate(drivePose), plain = await page.evaluate(readMaterials);
    const camera = () => page.evaluate(() => [...window.__viewer.camera.position.toArray(), window.__viewer.camera.zoom].map((v) => v.toFixed(4)).join());
    const start = await camera();
    const restored = async (at) => {
      if (changed(await page.evaluate(drivePose), parked)) back.push(`${at}：零件沒有回到原位`);
      if ((await page.evaluate(readMaterials)).some((m, i) => m.opacity !== plain[i].opacity)) back.push(`${at}：透視沒有還原`);
      if (await page.evaluate(roadShown) || (await page.evaluate(flowsShown)).length) back.push(`${at}：道路或光點還在`);
      if (await camera() !== start) back.push(`${at}：鏡頭沒有回到原位`);
    };
    if (await page.evaluate(roadShown) || (await page.evaluate(flowsShown)).length) show.push('停放時就出現道路或光點');
    for (const m of modes) {
      await press(m);
      await page.screenshot({ path: `${shots}/${name}_${m.id}.png` });
      const box = await page.locator('.stage').boundingBox();
      for (const b of await page.locator('.modes button:visible, .modes small:visible').all()) { const r = await b.boundingBox(); if (r.x < box.x || r.x + r.width > box.x + box.width || r.y + r.height > box.y + box.height) show.push(`${m.name}：情境鈕超出畫面`); }
      show.push(...(await wide(page)).map((x) => `${m.name}：${x}`));
      if (await page.evaluate(roadShown) !== !!m.speed) show.push(`${m.name}：${m.speed ? '沒有' : '不該有'}道路`);
      const lit = await page.evaluate(flowsShown);
      if (lit.length !== (m.flows?.length ?? 0) || lit.some((id) => id !== m.id)) show.push(`${m.name}：光點應有 ${m.flows?.length ?? 0} 條，實際 ${lit.join() || '無'}`);
      if (await page.evaluate((id) => window.__viewer.drive.modes.find((x) => x.def.id === id).flows.some((f) => f.halo?.visible && f.halo.material.opacity > 0.2), m.id) !== !!m.charge) show.push(`${m.name}：充電口亮起的狀態不對`);
      if (await page.evaluate(xrayOn) !== !!m.xray) show.push(`${m.name}：透視狀態不對`);
      if (!(await page.locator('.modes small').textContent()).includes(m.caption)) show.push(`${m.name}：沒有顯示說明`);
      const directions = async (sign, at) => { for (const f of m.flows ?? []) for (const d of await page.evaluate(measureFlow, f)) if (d * sign < 0.2) flow.push(`${at}：${f.from} → ${f.to} 箭頭方向不對（${d.toFixed(2)}）`); };
      await directions(1, m.name);
      if (m.toggle) {
        await tap('#reverse');
        await directions(-1, m.toggle.name);
        if (!(await page.locator('.modes small').textContent()).includes(m.toggle.caption)) show.push(`${m.toggle.name}：沒有顯示說明`);
        await page.screenshot({ path: `${shots}/${name}_${m.id}_reverse.png` });
        await tap('#reverse');
      } else if (await page.locator('#reverse').isVisible()) show.push(`${m.name}：不該有反向鈕`);
      if (m.flows) {
        const a = await page.locator('.stage').screenshot();
        await page.waitForTimeout(700);
        if (!a.equals(await page.locator('.stage').screenshot())) still.push(`${m.name}：減少動態時畫面還在動`);
      }
      const now = await page.evaluate(drivePose), wanted = new Set((m.moves ?? []).map((v) => v.part));
      if (m.modules) {
        modules.push(...await page.evaluate(measureModules, { layout: moduleNodes(m.modules, parked), caption: m.caption }), ...await page.evaluate(offscreen));
      } else now.forEach(({ name, turns }, i) => {
        const turned = turns !== parked[i].turns;
        if (turned !== wanted.has(name.replace(/_[LR]$/, ''))) move.push(`${m.name}：${name} ${turned ? '不該轉動' : '沒有轉動'}`);
      });
      if (m.moves) {
        move.push(...await page.evaluate((ids) => ids.flatMap((id) => {
          const V = window.__viewer, [l, r] = V.nodes.filter((n) => n.userData.part === id).map((n) => new V.THREE.Box3().setFromObject(n, true));
          return r && (Math.abs(l.max.x + r.min.x) > 1e-3 || Math.abs(l.max.y - r.max.y) > 1e-3) ? [`${id} 左右不對稱`] : [];
        }), [...wanted]));
        move.push(...(await page.evaluate(offscreen)).map((x) => `${m.name}：${x}`));
      }
      if (m.moves && !changed(now, parked)) move.push(`${m.name}：姿勢沒有變`);
      await press(m);
      await restored(`再按一次「${m.name}」`);
    }
    // 直接切換情境，不可留下前一個的東西
    for (const m of modes) await press(m);
    const last = modes.at(-1);
    if ((await page.evaluate(flowsShown)).some((id) => id !== last.id) || await page.evaluate(roadShown) !== !!last.speed || await page.evaluate(xrayOn) !== !!last.xray) back.push('切換情境後，前一個的道路、光點或透視還在');
    await press(last);
    await restored('連續切換後停放');
    // 使用者自己打開的透視，離開情境後要留著
    await tap('#xray');
    for (const m of modes) await press(m);
    await press(last);
    if (!await page.evaluate(xrayOn)) back.push('使用者開的透視被情境關掉');
    await tap('#xray');
    // 情境中自己關掉的透視，換情境也不可再自動打開；停放後才恢復自動
    const auto = modes.filter((m) => m.xray);
    if (auto.length) {
      await press(auto[0]);
      await tap('#xray');
      for (const m of modes.filter((x) => x !== auto[0])) { await press(m); if (await page.evaluate(xrayOn)) back.push(`使用者關掉的透視，進入「${m.name}」又被打開`); }
      await press(auto[0]);
      await press(auto[0]);
      await press(auto[0]);
      if (!await page.evaluate(xrayOn)) back.push('停放後再進入，沒有恢復自動透視');
      await press(auto[0]);
      await restored('關掉透視後停放');
    }
    // 反向時離開再進入，要從正向開始
    const two = modes.find((m) => m.toggle);
    if (two) {
      await press(two);
      await tap('#reverse');
      await page.evaluate((id) => { const b = document.querySelector(`[data-mode="${id}"]`); b.click(); document.querySelector('#reverse').click(); b.click(); }, two.id);
      await settle(page);
      if (await page.locator('#reverse').getAttribute('aria-pressed') !== 'false') back.push(`${two.name}：再次進入沒有從正向開始`);
      await press(two);
      await restored('反向中離開後停放');
    }
    for (const m of modes) {
      await press(m);
      await setRange(page, '#explode', 1);
      ex.push(...(await page.evaluate(measureOverlap)).map((x) => `${m.name}：${x}`));
      const points = await page.evaluate(findClickPoints);
      ex.push(...spec.parts.filter((p) => !points[p.id]).map((p) => `${m.name}：${p.name} 點不到`));
      if (await page.locator('.modes').isVisible()) ex.push(`${m.name}：拆開時情境鈕還在`);
      await setRange(page, '#explode', 0);
      await restored(`${m.name}中拆開再收回`);
      if (spec.parts.some((p) => p.shell)) {
        await press(m);
        await setRange(page, '#cut', 0.5);
        if (changed(await page.evaluate(drivePose), parked) || await page.evaluate(roadShown)) ex.push(`${m.name}：切剖面時沒有先停放`);
        await press(m);
        if (await page.locator('#cut').inputValue() !== '0') ex.push(`${m.name}：進入情境時剖面沒有歸零`);
        await press(m);
        await restored(`${m.name}中切剖面後停放`);
      }
    }
  } catch (e) { errors.push(e.message.split('\n')[0]); }
  add('道路、光點、透視、說明與按鈕正確', show);
  add('箭頭方向正確，反向時相反', flow);
  add('只有該動的零件會動，左右對稱且在畫面內', move);
  if (modes.some((m) => m.modules)) add('模組分開', modules);
  add('減少動態時畫面靜止', still);
  add('情境中拆開或切剖面：先停放，零件不重疊、都點得到', ex);
  add('離開情境後完全還原', back);
  add('情境過程沒有錯誤訊息', errors);
  await context.close();
  return out;
}
// 每段取 32 格。用畫面本身的更新函式快轉，連說明文字一起驗。
function measureAssembly({ id, layout, duration, groups }) {
  const { THREE, nodes, drive, stepDrive, camera } = window.__viewer, bad = new Set(), corner = new THREE.Vector3();
  const button = document.querySelector(`[data-mode="${id}"]`), text = document.querySelector('.modes small');
  const last = Math.max(...groups.map((g) => g.order)), frames = 32, end = last * frames, dt = duration / end;
  const parts = layout.map(({ name, order, shift, at }) => ({
    node: nodes.find((n) => n.name === name), order, home: new THREE.Vector3(...at), offset: new THREE.Vector3(...shift), prev: 0,
  }));
  for (const p of parts) p.box = new THREE.Box3().setFromObject(p.node, true); // 零件只平移，包圍盒量一次就好
  let lastMoving = 0;
  const sample = (i, assembling) => {
    stepDrive(assembling ? dt : dt / 2);
    camera.zoom = drive.zoom;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
    const t = i / frames, progress = new Map();
    for (const p of parts) {
      const { node, order, offset, home } = p, delta = node.getWorldPosition(new THREE.Vector3()).sub(home);
      const u = order ? delta.dot(offset) / offset.lengthSq() : 0;
      if (!(u >= -1e-6 && u <= 1 + 1e-6 && delta.distanceTo(offset.clone().multiplyScalar(u)) <= 1e-6)) bad.add(`${node.name} 位移超出 shift`);
      for (let k = 0; k < 8; k++) {
        corner.set(p.box[k & 1 ? 'max' : 'min'].x, p.box[k & 2 ? 'max' : 'min'].y, p.box[k & 4 ? 'max' : 'min'].z).add(delta).project(camera);
        if (!(Math.max(Math.abs(corner.x), Math.abs(corner.y)) <= 1)) bad.add(`${node.name} 途中超出畫面`);
      }
      // 已裝的必須到位，還沒輪到的留在遠端，最後一段也要確實有移動。
      if ((order <= t && u > 1e-6) || (order >= t + 1 && u < 1 - 1e-6) || (order === t + 0.5 && !(u > 0 && u < 1))) bad.add(`${node.name} 組裝順序不對（order ${order}）`);
      if (progress.has(order) && Math.abs(progress.get(order) - u) > 1e-6) bad.add(`order ${order} 沒有一起動`);
      progress.set(order, u);
      // 平滑曲線斜率最多 1.5，反按前後也要連續。
      const change = (u - p.prev) * (assembling ? -1 : 1);
      if (change < -1e-6 || change > 1.5 / frames + 1e-6) bad.add(`${node.name} 位移跳動或方向不對`);
      if (assembling && change > 1e-6) lastMoving = order;
      p.prev = u;
    }
    if (assembling && i % frames === frames / 2) {
      const names = new Set(groups.filter((g) => g.order === t + 0.5).map((g) => g.name));
      const want = `裝上：${[...names].join('、')}（示意）`;
      if (!text.offsetParent || text.textContent !== want) bad.add(`組裝說明應為「${want}」，實際為「${text.textContent}」`);
    }
  };
  button.click();
  for (let i = end - 1; i >= 0; i--) sample(i, false);
  button.click();
  for (let i = 1; i <= end; i++) {
    sample(i, true);
    if (i === frames / 2) {
      button.click();
      sample(i - 1, false);
      button.click();
      sample(i, true);
    }
  }
  if (lastMoving !== last) bad.add(`最後裝的是 order ${lastMoving}，應為 ${last}`);
  if (!drive.isHome || text.offsetParent) bad.add('組裝結束後沒有停放或說明仍在');
  return [...bad];
}

// 切換與拆解走快速收回；滑桿在等待期間仍可改變目標。
function measureModuleExit() {
  const V = window.__viewer, { drive, stepDrive } = V, m = drive.mode, bad = [];
  const next = drive.modes.find((x) => x.moves.length) ?? drive.modes.find((x) => !x.def.modules);
  if (next) {
    next.button.click();
    for (let i = 0; i < 26; i++) {
      stepDrive(0.05);
      if (m.v && next.v) { bad.push('模組還沒歸位就開始其他動作'); break; }
      if (document.querySelector('.modes small').textContent.startsWith('裝上')) { bad.push('切換情境時不該顯示組裝說明'); break; }
    }
    if (m.v || !next.v) bad.push('切換情境沒有快速收回模組並開始新動作');
    m.button.click();
    stepDrive(1.2);
    stepDrive(m.def.modules.duration / 2);
  }
  const slider = document.querySelector('#explode');
  for (const value of [0.4, 1]) {
    slider.value = value;
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    if (V.explode || !m.v) bad.push('拉滑桿時沒有先收回模組');
  }
  stepDrive(1.2);
  if (!drive.isHome) bad.push('拉滑桿後模組沒有快速歸位');
  return bad;
}

// 一般動態：輪子往前滾、光點真的在走、中途拆開會先停放
async function runDriveMotion() {
  const { page, errors, context } = await open('情境動態', `${base}/items/${slug}/index.html`, { viewport: { width: 640, height: 600 }, reducedMotion: 'no-preference' });
  const bad = [], modules = [];
  const until = (fn, arg, what) => page.waitForFunction(fn, arg, { timeout: 25000, polling: 100 }).catch(() => bad.push(what));
  const press = async (m) => {
    await page.locator(`[data-mode="${m.id}"]`).click();
    if (m.modules) await page.evaluate((dt) => window.__viewer.stepDrive(dt), m.modules.duration / 2);
    await until(() => window.__viewer.settled, null, `${m.name}：沒有進入`);
  };
  try {
    await settle(page);
    const parked = await page.evaluate(drivePose);
    for (const m of spec.drive.modes) {
      await press(m);
      if (m.modules) {
        modules.push(...await page.evaluate(measureModules, { layout: moduleNodes(m.modules, parked), caption: m.caption }), ...await page.evaluate(offscreen));
        modules.push(...await page.evaluate(measureModuleExit));
        await until(() => window.__viewer.explode === 1 && window.__viewer.settled, null, '模組收回後沒有依滑桿拆開');
        bad.push(...await page.evaluate(measureOverlap));
        await setRange(page, '#explode', 0);
        if (changed(await page.evaluate(drivePose), parked)) bad.push('模組分開後拉滑桿再收回，零件沒有回到原位');
        await press(m);
      }
      const roll = await page.evaluate(() => {
        const { THREE, drive } = window.__viewer, before = drive.wheels.map((w) => w.item.node.quaternion.clone()), road = drive.road?.material.uniforms.travel.value;
        drive.step(0.02, false);
        drive.pose();
        // 輪子頂端往前走，才是往前滾
        const top = drive.wheels.map((w, i) => new THREE.Vector3(0, 1, 0).applyQuaternion(w.item.node.quaternion.clone().multiply(before[i].invert())).z * w.radius);
        return { top, road: (drive.road?.material.uniforms.travel.value ?? 0) - (road ?? 0) };
      });
      if (m.speed && (roll.top.some((v) => v <= 1e-3) || roll.road <= 0)) bad.push(`${m.name}：輪子沒有往前滾，或路面沒有動`);
      if (m.speed && roll.top.some((v) => Math.abs(v / roll.road - 1) > 0.1)) bad.push(`${m.name}：輪子和路面的速度對不上`);
      if (!m.speed && roll.top.some((v) => Math.abs(v) > 1e-6)) bad.push(`${m.name}：輪子不該轉`);
      const run = async (sign, at) => { for (const f of m.flows ?? []) for (const d of await page.evaluate(measureFlow, { ...f, dt: 0.03 })) if (d * sign <= 1e-4) bad.push(`${at}：${f.from} → ${f.to} 光點方向不對（${d.toFixed(4)}）`); };
      await run(1, m.name);
      if (m.toggle) {
        await page.locator('#reverse').click();
        await until(() => window.__viewer.drive.mode.dir === -1, null, `${m.toggle.name}：光點沒有換方向`);
        await run(-1, m.toggle.name);
      }
      if (m.flows) {
        const a = await page.locator('.stage').screenshot();
        await page.waitForTimeout(700);
        if (a.equals(await page.locator('.stage').screenshot())) bad.push(`${m.name}：畫面沒有動`);
      }
      await page.locator('#toggle').click();
      const opening = await page.waitForFunction(() => window.__viewer.explode > 0 && { home: window.__viewer.drive.isHome }, null, { timeout: 25000 }).then((h) => h.jsonValue()).catch(() => null);
      if (!opening?.home) bad.push(`${m.name}：還沒停放好就開始拆`);
      await until(() => window.__viewer.explode === 1, null, `${m.name}：中途按拆開，沒有拆開`);
      bad.push(...(await page.evaluate(measureOverlap)).map((x) => `${m.name}：${x}`));
      await page.locator('#toggle').click();
      await until(() => window.__viewer.explode === 0 && window.__viewer.settled, null, `${m.name}：沒有收回`);
      if (changed(await page.evaluate(drivePose), parked)) bad.push(`${m.name}：收回後零件沒有回到原位`);
      if (m.modules) {
        const plan = { id: m.id, layout: moduleNodes(m.modules, parked), ...m.modules };
        modules.push(...await page.evaluate(measureAssembly, plan));
        // 分開時改成橫式，組裝途中再改回來
        const resize = async (width, height) => { await page.setViewportSize({ width, height }); await page.waitForTimeout(300); };
        await press(m);
        await resize(844, 390);
        await until(() => window.__viewer.settled, null, `${m.name}：改視窗大小後沒有靜止`);
        modules.push(...[...await page.evaluate(measureModules, { layout: plan.layout, caption: m.caption }), ...await page.evaluate(offscreen)].map((x) => `改視窗大小後：${x}`));
        await page.locator(`[data-mode="${m.id}"]`).click();
        await page.waitForTimeout(1500);
        await resize(640, 600);
        await until(() => window.__viewer.settled && window.__viewer.drive.isHome, null, `${m.name}：組裝途中改視窗大小後沒有裝完`);
        if (changed(await page.evaluate(drivePose), parked)) modules.push('組裝途中改視窗大小後，零件沒有回到原位');
        await resize(844, 390);
        modules.push(...(await page.evaluate(measureAssembly, plan)).map((x) => `橫式：${x}`));
        await resize(640, 600);
      } else {
        await press(m);
        await page.locator(`[data-mode="${m.id}"]`).click();
      }
      await until(() => window.__viewer.settled && window.__viewer.drive.isHome, null, `${m.name}：停放後沒有靜止`);
      if (changed(await page.evaluate(drivePose), parked)) bad.push(`${m.name}：停放後零件沒有回到原位`);
    }
  } catch (e) { errors.push(e.message.split('\n')[0]); }
  await context.close();
  const out = [['情境動態：輪子與光點方向正確、中途可拆開、停放後還原', [...bad, ...errors]]];
  if (spec.drive.modes.some((m) => m.modules)) out.push(['情境動態：模組組裝', modules]);
  return out;
}

// ---------------------------------------------------------------- 火箭發射與回收
// 逐格擺姿勢，量實際的三角面：火焰先後、有沒有穿過塔與塔臂、最後是不是真的托住
function measureLaunch({ def, duration }) {
  const V = window.__viewer, { launch } = V, T = V.THREE, bad = [], box = new T.Box3(), v = new T.Vector3();
  const nodesOf = (ids) => V.nodes.filter((n) => ids.includes(n.userData.part));
  const rocket = { booster: nodesOf(def.booster.parts), ship: nodesOf(def.ship.parts) };
  const ground = V.nodes.filter((n) => ![...def.booster.parts, ...def.ship.parts].includes(n.userData.part));
  const arms = V.nodes.find((n) => n.name === def.tower.arms), sides = ['Left', 'Right'].map((c) => arms.getObjectByName(`${arms.name}__${c}`));
  const meshes = (n) => { const out = []; n.traverse((o) => o.isMesh && out.push(o)); return out; };
  // 只取落在 region 內的三角面（世界座標，每面 9 個數）
  function faces(mesh, region, lift = 0) {
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    if (!box.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld).translate(v.set(0, lift, 0)).intersectsBox(region)) return [];
    const pos = mesh.geometry.attributes.position, idx = mesh.geometry.index, n = idx ? idx.count : pos.count, pts = new Float32Array(pos.count * 3), out = [];
    for (let i = 0; i < pos.count; i++) { v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld); pts.set([v.x, v.y + lift, v.z], i * 3); }
    for (let i = 0; i < n; i += 3) {
      const t = [];
      for (let k = 0; k < 3; k++) { const j = (idx ? idx.getX(i + k) : i + k) * 3; t.push(pts[j], pts[j + 1], pts[j + 2]); }
      let hit = true;
      for (let k = 0; k < 3; k++) { const a = Math.min(t[k], t[k + 3], t[k + 6]), b = Math.max(t[k], t[k + 3], t[k + 6]); t.push(a, b); if (b < region.min.getComponent(k) || a > region.max.getComponent(k)) hit = false; }
      if (hit) out.push(t);
    }
    return out;
  }
  const a = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3(), o = new T.Vector3(), d = new T.Vector3(), e1 = new T.Vector3(), e2 = new T.Vector3(), h = new T.Vector3(), q = new T.Vector3();
  function edgeHits(s, t) { // s 的任一邊穿過 t
    a.fromArray(t, 0); e1.fromArray(t, 3).sub(a); e2.fromArray(t, 6).sub(a);
    for (let k = 0; k < 3; k++) {
      o.fromArray(s, k * 3); d.fromArray(s, ((k + 1) % 3) * 3).sub(o);
      h.crossVectors(d, e2);
      const det = e1.dot(h);
      if (Math.abs(det) < 1e-9) continue;
      b.subVectors(o, a);
      const u = b.dot(h) / det;
      if (u < 0 || u > 1) continue;
      q.crossVectors(b, e1);
      const w = d.dot(q) / det, z = e2.dot(q) / det;
      if (w >= 0 && u + w <= 1 && z >= 0 && z <= 1) return true;
    }
    return false;
  }
  function touches(group, body, lift = 0) {
    for (const x of group.flatMap(meshes)) for (const n of body) {
      const region = new T.Box3().setFromObject(n), mine = faces(x, region, lift);
      if (!mine.length) continue;
      const near = new T.Box3().setFromObject(x).translate(new T.Vector3(0, lift, 0));
      for (const y of meshes(n)) for (const t of faces(y, near)) for (const s of mine) {
        if (s[9] > t[10] || t[9] > s[10] || s[11] > t[12] || t[11] > s[12] || s[13] > t[14] || t[13] > s[14]) continue;
        if (edgeHits(s, t) || edgeHits(t, s)) return n.name;
      }
    }
    return null;
  }
  const burning = (name) => launch.group.visible && launch.fire[name].group.visible && launch.fire[name].power.array.some((p) => p > 0.5);
  const count = (name) => (launch.fire[name].group.visible ? launch.fire[name].power.array.reduce((n, p) => n + (p > 0.5), 0) : 0);
  const axis = (name) => { const n = rocket[name][0], { home } = launch.items.find((i) => i.node === n); return { at: new T.Vector3(0, def[name].ref, 0).sub(home).applyQuaternion(n.quaternion).add(n.position), up: new T.Vector3(0, 1, 0).applyQuaternion(n.quaternion) }; };
  const at = (mode, t) => V.seek(mode, t);
  const range = (mode, from = 0) => Array.from({ length: Math.round((duration[mode] - from) * 10) + 1 }, (_, i) => from + i / 10);

  // 起飛：點火 → 加注臂已轉開 → 離台
  at('takeoff', 0);
  const pad = axis('booster').at.y, qd = ground.find((n) => n.name === def.tower.umbilical.part);
  let fire = null, off = null;
  for (const t of range('takeoff')) {
    at('takeoff', t);
    if (fire === null && burning('booster')) fire = t;
    if (off === null && axis('booster').at.y > pad + 1e-3) {
      off = t;
      if (count('booster') !== launch.fire.booster.spots.length) bad.push(`離台時只點了 ${count('booster')} 具引擎`);
      if (Math.abs(qd.quaternion.w) > 0.999) bad.push('離台時加注臂還沒轉開');
    }
    if (Math.abs(axis('ship').at.y - axis('booster').at.y - (def.ship.ref - def.booster.ref)) > 1e-3) bad.push(`起飛 ${t} 秒：兩段沒有連在一起`);
    const hit = off !== null && touches(ground, [...rocket.booster, ...rocket.ship]);
    if (hit) bad.push(`起飛 ${t} 秒：${hit} 撞到地面設備`);
  }
  if (fire === null || off === null || fire >= off) bad.push(`起飛：火焰 ${fire} 秒，離台 ${off} 秒，順序不對`);
  // 熱分離：上段先點火，兩段才拉開；推進器翻轉
  let light = null, apart = null;
  const turn = [];
  for (const t of range('staging')) {
    at('staging', t);
    const s = axis('ship'), r = axis('booster');
    if (light === null && burning('ship')) light = t;
    if (apart === null && s.at.distanceTo(r.at) > def.ship.ref - def.booster.ref + 1e-2) apart = t;
    turn.push(s.up.angleTo(r.up) * 180 / Math.PI);
    if (s.at.distanceTo(r.at) < def.ship.ref - def.booster.ref - 1e-2) bad.push(`熱分離 ${t} 秒：兩段互相穿過`);
  }
  if (light === null || apart === null || light >= apart) bad.push(`熱分離：上段點火 ${light} 秒，拉開 ${apart} 秒，順序不對`);
  if (Math.max(...turn) < 120) bad.push('熱分離：推進器沒有翻轉');
  // 上段翻正時，尾焰不可掃到發射塔
  const mast = new T.Box3().setFromObject(ground.find((n) => n.name === def.tower.parts[0]));
  for (const t of range('ship-catch')) {
    at('ship-catch', t);
    const { plume, group } = launch.fire.ship;
    if (!group.visible) continue;
    plume.updateWorldMatrix(true, false);
    for (let k = 0; k <= 0.9; k += 0.1) if (mast.containsPoint(plume.localToWorld(v.set(0, -k * plume.material.uniforms.len.value, 0)))) { bad.push(`上段夾回 ${t} 秒：尾焰掃到發射塔`); break; }
  }
  // 夾回：全程不穿模；最後兩支塔臂都托住；引擎關機
  for (const [mode, name] of [['booster-catch', 'booster'], ['ship-catch', 'ship']]) {
    const other = name === 'ship' ? 'booster' : 'ship', lit = [];
    let last = Infinity;
    for (const t of range(mode)) {
      at(mode, t);
      if (rocket[other].some((n) => n.visible)) { bad.push(`${mode} ${t} 秒：另一段火箭還在畫面上`); break; }
      lit.push(count(name));
      const y = axis(name).at.y;
      if (y > last + 1e-3) bad.push(`${mode} ${t} 秒：下降途中往上跳`);
      last = y;
      // 托住後塔臂和夾取點剛好貼著，往下移 1 公分再量，才分得出貼著和穿過
      const hit = touches(ground.filter((n) => n !== arms), rocket[name]) ?? touches([arms], rocket[name], -0.01);
      if (hit) bad.push(`${mode} ${t} 秒：${hit} 穿過塔或塔臂`);
    }
    if (lit.some((n, i) => i > lit.indexOf(Math.max(...lit)) && n > lit[i - 1])) bad.push(`${mode}：引擎數應該一路減少`);
    if (count(name)) bad.push(`${mode}：夾住後引擎沒有關`);
    if (axis(name).up.y < 0.9999) bad.push(`${mode}：夾住時沒有直立`);
    sides.forEach((s, i) => { if (!touches([s], rocket[name], 0.02)) bad.push(`${mode}：${i ? '右' : '左'}塔臂沒有托住`); });
  }
  at(null);
  return bad;
}
// 完整飛行：用固定步長快轉，記下實際播放的順序
function playFull() {
  const { launch } = window.__viewer, seen = [], bad = [];
  launch.go(launch.modes.find((m) => m.def.id === 'full'));
  for (let i = 0; i < 2000 && !launch.idle(false); i++) {
    launch.step(0.05, false);
    launch.pose();
    const s = launch.sample;
    if (!s) continue;
    if (seen.at(-1) !== s.scene) { seen.push(s.scene); if (seen.length > 1 && launch.cover < 0.9) bad.push(`切到 ${s.scene ?? '字卡'} 時畫面沒有淡出`); }
    if (s.scene === 'ship-catch' && launch.items.some((x) => x.body === 'booster' && x.node.visible)) bad.push('上段回來時，推進器還在塔臂上');
  }
  launch.snap(true);
  launch.pose();
  const want = ['takeoff', 'staging', 'booster-catch', null, 'ship-catch'];
  if (seen.join() !== want.join()) bad.push(`播放順序是 ${seen.map((x) => x ?? '字卡').join(' → ')}`);
  return [...new Set(bad)];
}
const launchHome = () => { const V = window.__viewer; return !V.launch.group.visible && V.launch.isHome && getComputedStyle(V.canvas).opacity === '1'; };
const cameraState = () => { const V = window.__viewer; return [...V.camera.position.toArray(), ...V.orbit.target.toArray(), V.camera.zoom].map((v) => v.toFixed(3)).join(); };
// 至少一段火箭整支都在畫面內
const rocketInView = () => {
  const V = window.__viewer, v = new V.THREE.Vector3(), { launch } = V;
  return ['booster', 'ship'].some((name) => {
    const nodes = launch.items.filter((x) => x.body === name && x.node.visible).map((x) => x.node);
    return nodes.length && nodes.every((n) => { const b = new V.THREE.Box3().setFromObject(n); return [0, 1, 2, 3, 4, 5, 6, 7].every((i) => { v.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).project(V.camera); return Math.abs(v.x) < 1.02 && Math.abs(v.y) < 1.02; }); });
  });
};
// 停放時模型不可被發射鈕蓋住
const underBar = () => {
  const V = window.__viewer, v = new V.THREE.Vector3(), stage = V.canvas.getBoundingClientRect(), bar = Math.max(...[...document.querySelectorAll('.launch button')].filter((e) => e.offsetParent).map((e) => e.getBoundingClientRect().bottom));
  let top = Infinity;
  for (const n of V.nodes) { const b = new V.THREE.Box3().setFromObject(n); for (let i = 0; i < 8; i++) { v.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).project(V.camera); top = Math.min(top, stage.top + (1 - v.y) / 2 * stage.height); } }
  return top < bar ? [`模型頂端 ${top.toFixed(0)}，按鈕底部 ${bar.toFixed(0)}，模型被蓋住`] : [];
};
// 畫面上亮橘色像素的比例：火焰是不是真的看得到
async function flamePixels(page) {
  const shot = (await page.locator('.stage').screenshot()).toString('base64');
  return page.evaluate(async (data) => {
    const img = new Image();
    img.src = `data:image/png;base64,${data}`;
    await img.decode();
    const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height }), g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    const { data: p } = g.getImageData(0, 0, c.width, c.height);
    let n = 0;
    for (let i = 0; i < p.length; i += 4) if (p[i] > 235 && p[i] - p[i + 2] > 60) n++;
    return n / (c.width * c.height);
  }, shot);
}
// 減少動態：一步一張靜止畫面
async function runLaunch(name, options, full) {
  const { page, errors, context } = await open(name, `${base}/items/${slug}/index.html`, options);
  const out = [], add = (label, problems) => out.push([`${name}：${label}`, problems]);
  const { modes } = spec.launch, show = [], still = [], back = [], ex = [];
  const tap = async (selector) => { await page.locator(selector).click({ timeout: 5000 }); await settle(page); };
  const press = (m) => tap(`[data-mode="${m.id}"]`);
  try {
    await settle(page);
    show.push(...(await page.evaluate(underBar)).map((x) => `停放：${x}`));
    const parked = await page.evaluate(pose), start = await page.evaluate(cameraState);
    const restored = async (at) => {
      if ((await page.evaluate(pose)).some((p, i) => p !== parked[i])) back.push(`${at}：零件沒有回到原位`);
      if (!await page.evaluate(launchHome)) back.push(`${at}：天空或火焰還在`);
      if (await page.evaluate(cameraState) !== start) back.push(`${at}：鏡頭沒有回到原位`);
    };
    const all = modes.flatMap((m) => m.steps ?? []), card = modes.find((m) => m.card)?.card;
    for (const m of modes) {
      const steps = m.steps ?? [...all.slice(0, -modes.find((x) => x.id === 'ship-catch').steps.length), card, ...modes.find((x) => x.id === 'ship-catch').steps];
      await press(m);
      for (const [i, s] of steps.entries()) {
        const text = await page.locator('.subtitle').textContent(), at = `${m.name} 第 ${i + 1} 步`;
        if (!text.includes(s.text) || !text.includes(s.time)) show.push(`${at}：字幕是「${text}」`);
        const boxes = await page.evaluate(() => { const r = (e) => { const b = e.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom]; }; return { stage: r(document.querySelector('.stage')), bits: [...document.querySelectorAll('.launch button, .subtitle')].filter((e) => e.offsetParent).map((e) => [e.textContent, r(e)]) }; });
        for (const [label, b] of boxes.bits) if (b[0] < boxes.stage[0] || b[1] < boxes.stage[1] || b[2] > boxes.stage[2] || b[3] > boxes.stage[3]) show.push(`${at}：「${label}」超出畫面`);
        boxes.bits.forEach(([p, b], j) => boxes.bits.slice(j + 1).forEach(([q, c]) => { if (b[0] < c[2] && c[0] < b[2] && b[1] < c[3] && c[1] < b[3]) show.push(`${at}：「${p}」與「${q}」重疊`); }));
        if (m.id === 'takeoff' && i === 1) { const n = await flamePixels(page); if (n < 1e-4) show.push(`${at}：引擎點火了，畫面上卻看不到火焰`); }
        if (s !== card && !await page.evaluate(rocketInView)) show.push(`${at}：沒有一段火箭完整在畫面內`);
        if (m.id !== 'full') {
          await page.screenshot({ path: `${shots}/${name}_${m.id}_${i + 1}.png` });
          if (full && i === 0) { const a = await page.locator('.stage').screenshot(); await page.waitForTimeout(500); if (!a.equals(await page.locator('.stage').screenshot())) still.push(`${at}：減少動態時畫面還在動`); }
        }
        await tap('#next');
      }
      await restored(`${m.name}走完`);
      show.push(...(await wide(page)).map((x) => `${m.name}：${x}`));
      if (!full) continue;
      await press(m);
      await press(m);
      await restored(`再按一次「${m.name}」`);
      await press(m);
      await tap('#next');
      await setRange(page, '#explode', 1);
      ex.push(...(await page.evaluate(measureOverlap)).map((x) => `${m.name}：${x}`));
      const points = await page.evaluate(findClickPoints);
      ex.push(...spec.parts.filter((p) => !points[p.id]).map((p) => `${m.name}：${p.name} 點不到`));
      if (await page.locator('.launch').isVisible()) ex.push(`${m.name}：拆開時發射鈕還在`);
      await setRange(page, '#explode', 0);
      await restored(`${m.name}中拆開再收回`);
      if (!spec.parts.some((p) => p.shell)) continue;
      await press(m);
      await setRange(page, '#cut', 0.5);
      if ((await page.evaluate(pose)).some((p, i) => p !== parked[i]) || !await page.evaluate(launchHome)) ex.push(`${m.name}：切剖面時沒有先歸位`);
      await press(m);
      if (await page.locator('#cut').inputValue() !== '0') ex.push(`${m.name}：進入情境時剖面沒有歸零`);
      await press(m);
      await restored(`${m.name}中切剖面後歸位`);
    }
    if (full) {
      await press(modes[0]);
      for (const m of modes.slice(1)) await press(m);
      await press(modes.at(-1));
      await restored('連續切換後歸位');
    }
  } catch (e) { errors.push(e.message.split('\n')[0]); }
  add('每一步的字幕、按鈕與取景正確', show);
  if (full) { add('減少動態時畫面靜止', still); add('情境中拆開或切剖面：先歸位，零件不重疊、都點得到', ex); }
  add('離開後完全還原', back);
  add('過程沒有錯誤訊息', errors);
  await context.close();
  return out;
}
async function runLaunchPath() {
  const { page, errors, context } = await open('發射動作', `${base}/items/${slug}/index.html`, { viewport: { width: 320, height: 480 }, reducedMotion: 'no-preference' });
  await settle(page);
  const path = await page.evaluate(measureLaunch, { def: spec.launch, duration: DURATION }), order = await page.evaluate(playFull);
  await context.close();
  return [['發射動作：點火、離台、熱分離的先後正確，不穿模，最後兩側都托住', path], ['發射動作：完整飛行依序播放，上段回來前塔臂已清空', order], ['發射動作：沒有錯誤訊息', errors]];
}
// 一般動態：真的按按鈕播放，中途拆開會先歸位，播完停在最後一格
async function runLaunchMotion() {
  const { page, errors, context } = await open('發射動態', `${base}/items/${slug}/index.html`, { viewport: { width: 420, height: 480 }, reducedMotion: 'no-preference' });
  const bad = [];
  const until = (fn, arg, what, timeout = 40000) => page.waitForFunction(fn, arg, { timeout, polling: 100 }).catch(() => bad.push(what));
  try {
    await settle(page);
    const parked = await page.evaluate(pose), start = await page.evaluate(cameraState), [first] = spec.launch.modes, button = page.locator(`[data-mode="${first.id}"]`);
    const home = async (at) => {
      if ((await page.evaluate(pose)).some((p, i) => p !== parked[i])) bad.push(`${at}：零件沒有回到原位`);
      if (await page.evaluate(cameraState) !== start) bad.push(`${at}：鏡頭沒有回到原位`);
    };
    await button.click();
    await until(() => window.__viewer.launch.t > 1, null, `${first.name}：沒有開始播放`);
    if (await page.locator('#next').isVisible()) bad.push('一般動態不該有「下一步」');
    await page.locator('#toggle').click();
    const opening = await page.waitForFunction(() => window.__viewer.explode > 0 && { home: window.__viewer.launch.isHome && !window.__viewer.launch.group.visible }, null, { timeout: 25000 }).then((h) => h.jsonValue()).catch(() => null);
    if (!opening?.home) bad.push('還沒歸位就開始拆');
    await until(() => window.__viewer.explode === 1 && window.__viewer.settled, null, '播放中按拆開，沒有拆開');
    bad.push(...await page.evaluate(measureOverlap));
    await page.locator('#toggle').click();
    await until(() => window.__viewer.explode === 0 && window.__viewer.settled, null, '沒有收回');
    await home('播放中拆開再收回');
    await button.click();
    await until(() => window.__viewer.launch.t > 1, null, `${first.name}：收回後沒有再播放`);
    const drag = (v) => page.locator('#explode').evaluate((e, x) => { e.value = x; e.dispatchEvent(new Event('input', { bubbles: true })); return window.__viewer.launch.isHome; }, v);
    if (!await drag(1)) bad.push('播放中拉分解滑桿，沒有立刻歸位');
    await until(() => window.__viewer.settled, null, '拉滑桿後沒有靜止');
    bad.push(...await page.evaluate(measureOverlap));
    await drag(0);
    await until(() => window.__viewer.settled, null, '滑桿歸零後沒有靜止');
    await home('播放中拉滑桿再收回');
    await button.click();
    await until(() => window.__viewer.launch.mode && window.__viewer.settled, null, `${first.name}：沒有播完`, 90000);
    const end = await page.evaluate(() => [window.__viewer.launch.t, window.__viewer.launch.duration]);
    if (end[0] !== end[1]) bad.push(`${first.name}：停在 ${end[0]} 秒，應為 ${end[1]} 秒`);
    await button.click();
    await until(() => window.__viewer.launch.isHome && window.__viewer.settled, null, `${first.name}：再按一次沒有離開`);
    await home('播完離開');
    // 甩動視角後馬上離開：回到原本的視角，而且不再轉
    const box = await page.locator('canvas').boundingBox(), cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    await button.click();
    await until(() => window.__viewer.launch.t > 0.5, null, `${first.name}：第三次沒有播放`);
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 90, cy + 5, { steps: 3 });
    await page.mouse.up();
    await page.locator('#explode').evaluate((e) => { for (const v of [0.01, 0]) { e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); } });
    await until(() => window.__viewer.settled, null, '甩動後離開沒有靜止');
    await page.waitForTimeout(600);
    await home('甩動視角後離開');
    // 換場途中改變主意，以最後按的為準
    const [, second] = spec.launch.modes;
    const picked = await page.evaluate(([a, b]) => { const { launch } = window.__viewer, [x, y] = [a, b].map((id) => launch.modes.find((m) => m.def.id === id)); launch.press(x); launch.enter(); launch.press(y); launch.press(x); const id = launch.pending?.def.id ?? null; launch.snap(true); return id; }, [first.id, second.id]);
    if (picked !== first.id) bad.push('換場途中再按回原本的情境，卻離開了');
    // 播放中轉向：保留使用者轉過的方向；離開後和重新載入同尺寸的取景相同
    await page.evaluate(() => { window.__viewer.launch.pending = undefined; });
    await button.click();
    await until(() => window.__viewer.launch.t > 0.5, null, `${first.name}：第四次沒有播放`);
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 60, cy, { steps: 3 });
    await page.mouse.up();
    await page.waitForTimeout(1500);
    const heading = () => page.evaluate(() => { const { camera, orbit } = window.__viewer; return Math.atan2(camera.position.x - orbit.target.x, camera.position.z - orbit.target.z); });
    const was = await heading();
    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForTimeout(800);
    if (Math.abs(await heading() - was) > 0.03) bad.push('播放中改變視窗大小，使用者轉過的方向不見了');
    await button.click();
    await until(() => window.__viewer.launch.isHome && window.__viewer.settled, null, '改變視窗大小後沒有離開');
    const after = await page.evaluate(cameraState);
    await page.reload();
    await settle(page);
    if (await page.evaluate(cameraState) !== after) bad.push('播放中改變視窗大小，離開後取景跑掉');
  } catch (e) { errors.push(e.message.split('\n')[0]); }
  await context.close();
  return [['發射動態：按鈕可播放、中途可拆開、播完停住、離開後還原', [...bad, ...errors]]];
}

// ---------------------------------------------------------------- 細部拆解
// 位置、顯示、材質、鏡頭；收合後要和拆解前完全相同
const tearState = () => {
  const V = window.__viewer, out = [cameraText(V)];
  V.root.traverse((o) => { out.push([o.name, ...o.position.toArray().map((v) => v.toFixed(5)), +o.visible, o.layers.mask].join()); if (o.isMesh) for (const m of [].concat(o.material)) out.push([m.opacity, m.emissive?.getHexString()].join()); });
  return out;
  function cameraText({ camera, orbit }) { return [...camera.position.toArray(), ...orbit.target.toArray(), camera.zoom].map((v) => v.toFixed(3)).join(); }
};
function measureTear(all) {
  const V = window.__viewer, { THREE, torn } = V, bad = [];
  if (!torn) return ['沒有進入細部拆解'];
  const stage = V.canvas.getBoundingClientRect(), v = new THREE.Vector3(), eps = 1e-5;
  const boxes = torn.pieces.map((x) => new THREE.Box3().setFromObject(x.node, true));
  torn.pieces.forEach((x, i) => {
    if (x.node.position.distanceTo(x.home) < 1e-3) bad.push(`${x.spec.name} 沒有離開原位`);
    boxes.slice(i + 1).forEach((q, j) => { if (['x', 'y', 'z'].every((k) => boxes[i].min[k] < q.max[k] - eps && q.min[k] < boxes[i].max[k] - eps)) bad.push(`${x.spec.name}×${torn.pieces[i + 1 + j].spec.name} 重疊`); });
    for (let k = 0; k < 8; k++) {
      v.set(k & 1 ? boxes[i].max.x : boxes[i].min.x, k & 2 ? boxes[i].max.y : boxes[i].min.y, k & 4 ? boxes[i].max.z : boxes[i].min.z).project(V.camera);
      if (Math.abs(v.x) > 1 || Math.abs(v.y) > 1) { bad.push(`${x.spec.name} 超出畫面`); break; }
    }
    // 看得到：至少有一點沒被別的子零件擋住
    let seen = false;
    x.node.traverse((o) => {
      if (seen || !o.isMesh) return;
      const pos = o.geometry.attributes.position, index = o.geometry.index, tris = index.count / 3, step = Math.max(1, Math.floor(tris / 120));
      for (let t = 0; t < tris && !seen; t += step) {
        const c = new THREE.Vector3();
        for (let k = 0; k < 3; k++) c.add(v.fromBufferAttribute(pos, index.getX(t * 3 + k)));
        o.localToWorld(c.divideScalar(3)).project(V.camera);
        V.picker.at(stage.left + (c.x * 0.5 + 0.5) * stage.width, stage.top + (-c.y * 0.5 + 0.5) * stage.height);
        for (let n = V.picker.ray.intersectObjects(torn.pieces.map((p) => p.node), true)[0]?.object; n; n = n.parent) if (n === x.node) seen = true;
      }
    });
    if (!seen) bad.push(`${x.spec.name} 被完全擋住`);
  });
  const own = new Set(torn.pieces.flatMap((x) => { const list = []; x.node.traverse((o) => list.push(o)); return list; }));
  V.root.traverse((o) => { if (o.isMesh && (o.layers.mask & 1) !== +own.has(o)) bad.push(`${o.name || '零件'} ${own.has(o) ? '不見了' : '沒有讓開'}`); });
  const names = [...document.querySelectorAll('.label')].filter((e) => e.offsetParent && e.style.display !== 'none').map((e) => e.textContent);
  bad.push(...torn.spec.details.filter((d) => !names.includes(d.name)).map((d) => `沒有「${d.name}」的標籤`), ...(names.length !== all ? [`標籤 ${names.length} 個，應為 ${all}`] : []));
  return bad;
}
async function runDetails(name, options, desktop) {
  const { page, errors, context } = await open(name, `${base}/items/${slug}/index.html`, options);
  const out = [], add = (label, problems) => out.push([`${name}：${label}`, problems]);
  const apart = [], back = [], mix = [];
  const tap = async (selector) => { await page.locator(selector).click({ timeout: 5000 }); await settle(page); };
  const pick = (p) => tap(`.parts button[data-id="${p.id}"]`);
  const state = () => page.evaluate(tearState), same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  try {
    await settle(page);
    for (const p of detailed) {
      await pick(p);
      if (await page.locator('#card .pieces li').count() !== p.details.length) apart.push(`${p.name}：說明卡沒有列出細部零件`);
      const home = await state();
      await tap('#teardown');
      apart.push(...(await page.evaluate(measureTear, p.details.length)).map((b) => `${p.name}：${b}`), ...(await page.evaluate(measureLabels, !desktop)).bad.map((b) => `${p.name}：${b}`), ...(await wide(page)));
      if (await page.locator('#teardown').textContent() !== '收合內部') apart.push(`${p.name}：按鈕沒有變成「收合內部」`);
      await page.locator('.stage').screenshot({ path: `${shots}/${name}_${p.id}.png` });
      await tap('#teardown');
      if (!same(await state(), home)) back.push(`${p.name}：收合後沒有還原`);
    }
    // 從各種狀態進入，或拆解中按別的控制鈕
    const [a] = detailed, b = spec.parts.find((p) => p !== a);
    await page.locator('.parts button[aria-pressed="true"]').click();
    const home = await state();
    const expectHome = async (what) => {
      if (await page.evaluate(() => window.__viewer.explode)) await setRange(page, '#explode', 0);
      if (await page.evaluate(() => window.__viewer.selected)) await tap('.parts button[aria-pressed="true"]');
      if (!same(await state(), home)) mix.push(`${what}：沒有還原`);
    };
    await tap('#toggle');
    await pick(a);
    await tap('#teardown');
    mix.push(...(await page.evaluate(measureTear, a.details.length)).map((x) => `全部拆開後：${x}`));
    await tap('#toggle');
    if (await page.evaluate(() => window.__viewer.torn || window.__viewer.explode)) mix.push('細部拆解中按「組合回去」沒有作用');
    await expectHome('細部拆解中按「組合回去」');
    await pick(a);
    await tap('#teardown');
    await setRange(page, '#explode', 1);
    if (await page.evaluate(() => window.__viewer.torn)) mix.push('細部拆解中拉滑桿，沒有收回');
    mix.push(...(await page.evaluate(measureOverlap)));
    await expectHome('細部拆解中拉滑桿');
    await pick(a);
    await tap('#teardown');
    await pick(b);
    if (await page.evaluate(() => window.__viewer.torn)) mix.push('選了別的零件，沒有收回');
    await expectHome('選了別的零件');
    if (spec.drive) {
      await tap(`[data-mode="${spec.drive.modes[0].id}"]`);
      await pick(a);
      await tap('#teardown');
      if (!await page.evaluate(() => window.__viewer.drive.isHome) || await page.locator('.modes').isVisible()) mix.push('拆解時情境沒有停下');
      await tap('#teardown');
      await expectHome('情境中拆解');
    }
    if (spec.parts.some((p) => p.shell)) {
      await tap('#xray');
      await setRange(page, '#cut', 0.5);
      await pick(a);
      await tap('#teardown');
      mix.push(...(await page.evaluate(measureTear, a.details.length)).map((x) => `透視後：${x}`));
      if (await page.locator('#xray').getAttribute('aria-pressed') === 'true' || +await page.locator('#cut').inputValue()) mix.push('拆解時透視或剖面沒有關掉');
      await tap('#teardown');
      await expectHome('透視與剖面中拆解');
    }
    await pick(a);
    await tap('#teardown');
    const size = page.viewportSize();
    const resize = async (to) => {
      await page.setViewportSize(to);
      await page.waitForFunction((w) => { const { camera, canvas } = window.__viewer; return innerWidth === w && Math.abs(camera.aspect - canvas.clientWidth / canvas.clientHeight) < 1e-3; }, to.width, { timeout: 10000 });
      await settle(page);
    };
    await resize({ width: size.width - 40, height: size.height - 40 });
    mix.push(...(await page.evaluate(measureTear, a.details.length)).map((x) => `改變視窗大小後：${x}`));
    await resize(size);
    await tap('#teardown');
    await expectHome('拆解中改變視窗大小');
  } catch (e) { errors.push(e.message.split('\n')[0]); }
  add(`${detailed.length} 項零件都能拆解內部：分開、不重疊、看得到、標名清楚`, apart);
  add('收合內部後完全還原', back);
  add('細部拆解和其他操作混用', mix);
  add('細部拆解沒有錯誤訊息', errors);
  await context.close();
  return out;
}
// 一般動態：真的有動畫、可中途反悔或打斷、轉過視角後收合仍回到原本的鏡頭
async function runDetailMotion() {
  const { page, errors, context } = await open('細部動態', `${base}/items/${slug}/index.html`, { viewport: { width: 640, height: 600 }, reducedMotion: 'no-preference' });
  const bad = [], [a] = detailed;
  const until = (fn, what) => page.waitForFunction(fn, null, { timeout: 25000, polling: 50 }).catch(() => bad.push(what));
  const state = () => page.evaluate(tearState);
  const home = async (was, what) => { await until(() => !window.__viewer.torn && window.__viewer.settled, `${what}：沒有靜止`); if ((await state()).join('|') !== was) bad.push(`${what}：沒有還原`); };
  const press = (id) => page.evaluate((s) => document.querySelector(s).click(), id);
  try {
    await settle(page);
    await press(`.parts button[data-id="${a.id}"]`);
    await settle(page);
    const was = (await state()).join('|');
    await press('#teardown');
    await until(() => window.__viewer.tearK > 0.1 && window.__viewer.tearK < 0.95, '沒有拆解動畫');
    await press('#teardown');
    await home(was, '拆到一半收合');
    await press('#teardown');
    await until(() => window.__viewer.tearK === 1 && window.__viewer.settled, '沒有拆完');
    bad.push(...await page.evaluate(measureTear, a.details.length));
    const box = await page.locator('canvas').boundingBox(), x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 80, y + 10, { steps: 3 });
    await page.mouse.up();
    await page.mouse.click(box.x + box.width * 0.03, box.y + box.height * 0.97);
    if (!await page.evaluate(() => window.__viewer.torn)) bad.push('拖曳或點空白處後離開了細部拆解');
    await press('#teardown');
    await home(was, '轉過視角後收合');
    await press('#teardown');
    await until(() => window.__viewer.tearK > 0.1, '第三次沒有拆解');
    await press('#toggle');
    await until(() => !window.__viewer.torn && window.__viewer.explode === 1, '拆到一半按「全部拆開」沒有作用');
    bad.push(...await page.evaluate(measureOverlap));
    await press('#toggle');
    await until(() => window.__viewer.explode === 0, '沒有組合回去');
    await home(was, '拆到一半全部拆開再組合');
  } catch (e) { errors.push(e.message.split('\n')[0]); }
  await context.close();
  return [['細部動態：有動畫、可中途反悔、收合後鏡頭與零件還原', [...bad, ...errors]]];
}

async function runLicense() {
  const text = await fetch(`${base}/licenses.txt`).then((r) => (r.ok ? r.text() : ''));
  return [['網站附上第三方授權全文', ['open-3d-skills', 'three.js', 'meshoptimizer', 'Permission is hereby granted'].filter((s) => !text.includes(s)).map((s) => `licenses.txt 缺「${s}」`)]];
}

async function runHome() {
  const { page, errors, context } = await open('首頁', `${base}/index.html`, { viewport: { width: 390, height: 844 } });
  const link = page.locator(`a[href="./items/${slug}/index.html"]`);
  await link.waitFor({ timeout: 8000 }).catch(() => errors.push('首頁沒有這件裝備的連結'));
  errors.push(...(await wide(page)));
  for (const f of existsSync(`${root}/links`) ? readdirSync(`${root}/links`).filter((n) => n.endsWith('.json')) : []) {
    const { url, title } = JSON.parse(readFileSync(`${root}/links/${f}`, 'utf8'));
    if (!await page.locator(`.gallery a[href="${url}"]`).count()) errors.push(`缺少「${title}」的連結`);
  }
  errors.push(...await page.evaluate(async () => { const bad = []; for (const i of document.images) { await i.decode().catch(() => bad.push(`圖片載入失敗 ${i.src}`)); } return bad; }));
  if (await link.count()) { await link.click(); await settle(page).catch(() => errors.push('從首頁點進去沒有載入')); }
  await context.close();
  return [['首頁：列出這件裝備，連結可用', errors]];
}

const phone = { hasTouch: true, isMobile: true };
const jobs = {
  desktop: () => run('desktop', { viewport: { width: 1280, height: 720 } }, true),
  phone: () => run('phone', { viewport: { width: 390, height: 844 }, ...phone }, false),
  motion: runMotion,
  landscape: runLandscape,
  license: runLicense,
  home: runHome,
  ...(detailed.length ? {
    details: () => runDetails('細部', { viewport: { width: 1280, height: 720 } }, true),
    'details-phone': () => runDetails('細部手機', { viewport: { width: 390, height: 844 }, ...phone }, false),
    'details-landscape': () => runDetails('細部橫屏', { viewport: { width: 844, height: 390 }, ...phone }, false),
    'details-motion': runDetailMotion,
  } : {}),
  ...(spec.motions ? {
    flight: () => runFlight('飛行', { viewport: { width: 1280, height: 720 } }),
    'flight-phone': () => runFlight('飛行手機', { viewport: { width: 390, height: 844 }, ...phone }),
    'flight-landscape': () => runFlight('飛行橫屏', { viewport: { width: 844, height: 390 }, ...phone }),
    'flight-motion': runFlightMotion,
  } : {}),
  ...(spec.drive ? {
    drive: () => runDrive('情境', { viewport: { width: 1280, height: 720 } }),
    'drive-phone': () => runDrive('情境手機', { viewport: { width: 390, height: 844 }, ...phone }),
    'drive-landscape': () => runDrive('情境橫屏', { viewport: { width: 844, height: 390 }, ...phone }),
    'drive-motion': runDriveMotion,
  } : {}),
  ...(spec.launch ? {
    launch: () => runLaunch('發射', { viewport: { width: 1280, height: 720 } }, true),
    'launch-phone': () => runLaunch('發射手機', { viewport: { width: 390, height: 844 }, ...phone }, false),
    'launch-landscape': () => runLaunch('發射橫屏', { viewport: { width: 844, height: 390 }, ...phone }, false),
    'launch-path': runLaunchPath,
    'launch-motion': runLaunchMotion,
  } : {}),
  ...(spec.motions?.runway ? {
    runway: () => runRunway('runway', { viewport: { width: 1280, height: 720 } }),
    'runway-phone': () => runRunway('runway-phone', { viewport: { width: 390, height: 844 }, ...phone }),
    'runway-landscape': () => runRunway('runway-landscape', { viewport: { width: 844, height: 390 }, ...phone }),
    'runway-motion': runRunwayMotion,
  } : {}),
};
// 軟體繪圖很吃 CPU，同時最多跑 4 組。VERIFY_ONLY 只給 selftest 用：壞樣本只跑會抓到它的那一組
const only = process.env.VERIFY_ONLY?.split(',');
const names = Object.keys(jobs).filter((n) => !only || only.includes(n)), groups = [];
const priority = (n) => spec.motions?.runway && n.endsWith('-motion') ? 2 : +n.startsWith('flight');
const order = Object.keys(jobs), waiting = [...names].sort((a, b) => priority(b) - priority(a));
await Promise.all(Array.from({ length: 4 }, async () => { while (waiting.length) { const n = waiting.shift(); groups[order.indexOf(n)] = await jobs[n]().catch((e) => [[`${n}：檢查中斷`, [e.message.split('\n')[0]]]]); } }));
for (const [name, problems] of groups.flat()) check(name, problems);
await browser.close();
server.close();
finish();

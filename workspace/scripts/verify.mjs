// 驗證一件裝備：node verify.mjs <代號>。測的是 build 後、放在子路徑下的頁面（與 GitHub Pages 相同）。
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';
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
const homePositions = () => window.__viewer.nodes.map((n) => n.position.toArray().map((x) => x.toFixed(5)).join());

async function open(name, url, options) {
  const context = await browser.newContext({ reducedMotion: 'reduce', ...options });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('requestfailed', (r) => errors.push(`請求失敗 ${r.url()}`));
  page.on('response', (r) => r.status() >= 400 && errors.push(`${r.status()} ${r.url()}`));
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
  if (!spec.motions && await page.locator('#fly').count()) add('沒有設定動作，就不該有飛行鈕', ['出現了飛行鈕']);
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
  ...(spec.motions ? {
    flight: () => runFlight('飛行', { viewport: { width: 1280, height: 720 } }),
    'flight-phone': () => runFlight('飛行手機', { viewport: { width: 390, height: 844 }, ...phone }),
    'flight-landscape': () => runFlight('飛行橫屏', { viewport: { width: 844, height: 390 }, ...phone }),
    'flight-motion': runFlightMotion,
  } : {}),
};
// 軟體繪圖很吃 CPU，同時最多跑 4 組。VERIFY_ONLY 只給 selftest 用：壞樣本只跑會抓到它的那一組
const only = process.env.VERIFY_ONLY?.split(',');
const names = Object.keys(jobs).filter((n) => !only || only.includes(n)), groups = [];
const order = Object.keys(jobs), waiting = [...names].sort((a, b) => b.startsWith('flight') - a.startsWith('flight'));
await Promise.all(Array.from({ length: 4 }, async () => { while (waiting.length) { const n = waiting.shift(); groups[order.indexOf(n)] = await jobs[n]().catch((e) => [[`${n}：檢查中斷`, [e.message.split('\n')[0]]]]); } }));
for (const [name, problems] of groups.flat()) check(name, problems);
await browser.close();
server.close();
finish();

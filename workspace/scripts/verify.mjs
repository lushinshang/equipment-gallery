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
  const png = await page.locator('.stage').screenshot();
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

async function runLandscape() {
  const { page, errors, context } = await open('手機橫屏', `${base}/items/${slug}/index.html`, { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
  try {
    await settle(page);
    const box = await page.locator('#toggle').boundingBox();
    if (box.y + box.height > 390) errors.push('第一屏看不到「全部拆開」');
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

const groups = await Promise.all([
  run('desktop', { viewport: { width: 1280, height: 720 } }, true),
  run('phone', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }, false),
  runMotion(),
  runLandscape(),
  runLicense(),
  runHome(),
]);
for (const [name, problems] of groups.flat()) check(name, problems);
await browser.close();
server.close();
finish();

import { existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';

const root = import.meta.dirname;
const items = resolve(root, 'items');
// 每件裝備一個子頁：items/<代號>/index.html，新增資料夾就會自動納入
const input = { main: resolve(root, 'index.html') };
for (const slug of existsSync(items) ? readdirSync(items) : []) {
  const page = resolve(items, slug, 'index.html');
  if (existsSync(page)) input[slug] = page;
}

export default defineConfig({
  assetsInclude: ['**/*.glb'],
  server: { host: '0.0.0.0', port: 5174, strictPort: true },
  build: { target: 'es2022', assetsInlineLimit: 0, chunkSizeWarningLimit: 900, rollupOptions: { input } },
});

// 首頁：自動列出 items/ 底下的每件裝備，以及 links/ 底下放在別處的作品
import './viewer.css';
import './home.css';

const specs = import.meta.glob('../items/*/parts.json', { eager: true, import: 'default' });
const covers = import.meta.glob('../items/*/cover.jpg', { eager: true, query: '?url', import: 'default' });
const links = import.meta.glob('../links/*.json', { eager: true, import: 'default' });
const linkCovers = import.meta.glob('../links/*.jpg', { eager: true, query: '?url', import: 'default' });
const main = document.createElement('main');
main.className = 'gallery';
function add(href, cover, spec) {
  const a = document.createElement('a');
  a.href = href;
  if (cover) a.append(Object.assign(new Image(), { src: cover, alt: '' }));
  a.append(Object.assign(document.createElement('h2'), { textContent: spec.title }), Object.assign(document.createElement('p'), { textContent: spec.summary }));
  main.append(a);
}
for (const [path, spec] of Object.entries(specs)) add(`./items/${path.split('/').at(-2)}/index.html`, covers[path.replace('parts.json', 'cover.jpg')], spec);
for (const [path, link] of Object.entries(links)) add(link.url, linkCovers[path.replace('.json', '.jpg')], link);
const header = document.createElement('header');
header.innerHTML = '<h1>裝備分解圖</h1><p>依公開資料製作的外觀示意，可以拆開來看。每件裝備的頁面都列出資料來源與權利說明。</p>';
const footer = document.createElement('footer');
footer.innerHTML = '<p>本站由 AI 查詢網路公開資料製作，可能有錯，請以原始來源為準。</p><p>個人製作的非官方網站，與各裝備的製造商和使用單位無關。</p><a href="./licenses.txt">第三方程式授權</a>';
document.body.append(header, main, footer);

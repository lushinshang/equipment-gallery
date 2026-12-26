#!/bin/bash
# 把所有裝備組成一個網站，輸出到 workspace/dist（要先在兩個 workspace 裝好套件）
set -eu
cd "$(dirname "$0")"
OUT="$PWD/workspace/dist"
KD="kangding/docker-3d-lab/workspace"
BLOB="https://github.com/lushinshang/equipment-gallery/blob/main/kangding"
(cd workspace && npm run build)
(cd "${KD}" && npx vite build --base=./)
cp -R "${KD}/dist" "${OUT}/kangding"
# 說明頁的 .md 連結改指向 GitHub（網站不會渲染 .md），截圖維持原本的相對路徑
sed -E "s#href=\"([^\":]+\.md)\"#href=\"${BLOB}/\1\"#g" kangding/docker-3d-lab-guide.html > "${OUT}/kangding/guide.html"
mkdir -p "${OUT}/kangding/docker-3d-lab/workspace"
cp "${KD}"/*.png "${OUT}/kangding/docker-3d-lab/workspace/"

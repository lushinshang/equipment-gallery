#!/bin/bash
# 正投影三視圖比對：./ortho.sh <代號>。輸出在 workspace/.verify/<代號>/ortho_*.png
set -u
cd "$(dirname "$0")" || exit 1
[ $# -eq 1 ] && [ -f "workspace/.build/$1.raw.glb" ] || { echo "用法：$0 <代號>（要先跑過 make.sh）"; exit 2; }
docker compose exec -T lab blender --background --python-exit-code 1 --python scripts/ortho.py -- "$1" 2>&1 | grep -E 'ORTHO_OK|Error|error'
exit "${PIPESTATUS[0]}"

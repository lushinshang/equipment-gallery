#!/bin/bash
# 建模：./make.sh <代號>
set -u
cd "$(dirname "$0")" || exit 1
[ $# -eq 1 ] && [ -f "workspace/items/$1/build.py" ] || { echo "用法：$0 <代號>（要有 workspace/items/<代號>/build.py）"; exit 2; }
docker compose exec -T lab node scripts/check_parts.mjs "$1" || exit 1
docker compose exec -T lab blender --background --python "/workspace/items/$1/build.py" 2>&1 | grep -vE '^(Blender |Read |$)|INFO' 
exit "${PIPESTATUS[0]}"

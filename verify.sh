#!/bin/bash
# 驗證：./verify.sh <代號>；查詢目前檔案是否已通過：./verify.sh --check <代號>
set -u
cd "$(dirname "$0")" || exit 1
CHECK=0
[ "${1:-}" = "--check" ] && { CHECK=1; shift; }
[ $# -eq 1 ] && [ -d "workspace/items/$1" ] || { echo "用法：$0 [--check] <代號>"; exit 2; }
SLUG="$1"
STATE="workspace/.verify/${SLUG}.status"
LOG="workspace/.verify/${SLUG}.log"

# cover.jpg 是驗證時產生的首頁縮圖，不算在內
fingerprint() {
  (cd workspace && find lib scripts public links "items/${SLUG}" index.html package.json package-lock.json vite.config.js -type f \
    ! -name '.DS_Store' ! -name 'cover.jpg' ! -path '*/__pycache__/*' -print0 | LC_ALL=C sort -z | xargs -0 shasum | shasum | cut -d' ' -f1)
}

if [ "${CHECK}" -eq 1 ]; then
  [ -f "${STATE}" ] || { echo "NOT_VERIFIED：還沒跑過驗證"; exit 1; }
  read -r RESULT MARK WHEN < "${STATE}"
  case "${RESULT}" in
    PASS) [ "${MARK}" = "$(fingerprint)" ] || { echo "NOT_VERIFIED：驗證通過後檔案又改過，要重跑"; exit 1; }
          echo "VERIFIED：${SLUG} 目前的檔案已通過驗證（${WHEN}）"; exit 0 ;;
    FAIL) echo "NOT_VERIFIED：上次驗證失敗（${WHEN}），見 ${LOG}"; exit 1 ;;
    *)    echo "NOT_VERIFIED：驗證還沒跑完，或中途被中斷"; exit 1 ;;
  esac
fi

mkdir -p workspace/.verify
MARK="$(fingerprint)"
echo "RUNNING ${MARK} $(date '+%F_%T')" > "${STATE}"
docker compose exec -T lab node scripts/verify.mjs "${SLUG}" 2>&1 | tee "${LOG}"
CODE=${PIPESTATUS[0]}
# 驗證途中檔案被改過，結果就不能算數
if [ "${CODE}" -eq 0 ] && [ "${MARK}" = "$(fingerprint)" ]; then RESULT=PASS; else RESULT=FAIL; fi
echo "${RESULT} ${MARK} $(date '+%F_%T')" > "${STATE}"
echo "VERIFY_RESULT=${RESULT}（exit ${CODE}）；截圖在 workspace/.verify/${SLUG}/"
[ "${RESULT}" = PASS ]

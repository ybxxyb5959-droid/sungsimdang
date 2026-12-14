#!/usr/bin/env bash
# 코드 수정 후 재배포 (DB는 그대로 유지)
set -euo pipefail
APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$APP_DIR" && git pull
cd server && npm ci --omit=dev
cd ../client && npm ci && npm run build && sudo rm -rf /var/www/breadturn/* && sudo cp -r dist/* /var/www/breadturn/
cd .. && pm2 reload breadturn-api
curl -sf http://127.0.0.1/api/health && echo " 재배포 OK"

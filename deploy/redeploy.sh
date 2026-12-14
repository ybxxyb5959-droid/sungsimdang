#!/usr/bin/env bash
set -euo pipefail
APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$APP_DIR"
grep -q '^DB_HOST=.' server/.env || { echo '기존 RDS 설정이 없습니다. server/.env 확인 필요'; exit 1; }
git pull --ff-only origin main
export npm_config_jobs=1 GOMAXPROCS=2 RAYON_NUM_THREADS=2
cd client
npm ci
npm run build
cd ../server
npm ci --omit=dev
npm run db:migrate
cd ..
sudo cp -r client/dist/* /var/www/breadturn/
pm2 startOrReload ecosystem.config.cjs
pm2 save
curl --retry 10 --retry-all-errors --retry-delay 1 -fsS http://127.0.0.1/api/health
echo " 재배포 OK"

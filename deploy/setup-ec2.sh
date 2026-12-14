#!/usr/bin/env bash
# 빵차례 EC2(Ubuntu 26.04) 배포 스크립트
# 사용법 (EC2 접속 후, 저장소 루트에서):  bash deploy/setup-ec2.sh
# 신규 서버 전용. 기존 서버는 migrate-rds.sh 실행.
set -euo pipefail
APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
if ! grep -q '^DB_HOST=.' "$APP_DIR/server/.env"; then
  echo '신규 설치는 server/.env.example을 참고해 server/.env를 먼저 구성하세요. 기존 배포는 bash deploy/migrate-rds.sh 실행.'
  exit 1
fi
echo "== 1. 패키지 설치 (Node.js 22, Nginx, 빌드 도구)"
sudo apt-get update
sudo apt-get install -y ca-certificates curl openssl nginx build-essential python3
if ! node -e 'const [major,minor]=process.versions.node.split(".").map(Number); process.exit(major===22 && minor>=13 ? 0 : 1)' 2>/dev/null || ! command -v npm >/dev/null; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi
node -e 'if (!/^22\.(1[3-9]|[2-9]\d)\./.test(process.versions.node)) throw Error("Node 22.13+ required")'
sudo npm install -g pm2@6 --no-audit
export npm_config_jobs=1 GOMAXPROCS=2 RAYON_NUM_THREADS=2

sudo mkdir -p /var/log/breadturn
sudo chown "$USER":"$USER" /var/log/breadturn
cd "$APP_DIR/server"
npm ci --omit=dev
chmod 600 .env
npm run db:init

echo "== 4. 프론트엔드 빌드 → /var/www/breadturn"
cd "$APP_DIR/client"
npm ci
npm run build
sudo mkdir -p /var/www/breadturn
sudo cp -r dist/* /var/www/breadturn/

echo "== 5. Nginx"
sudo cp "$APP_DIR/deploy/nginx-breadturn.conf" /etc/nginx/sites-available/breadturn
sudo ln -sf /etc/nginx/sites-available/breadturn /etc/nginx/sites-enabled/breadturn
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t
sudo systemctl enable --now nginx
sudo systemctl reload nginx

echo "== 6. PM2 (부팅 시 자동 시작)"
cd "$APP_DIR"
pm2 startOrReload ecosystem.config.cjs
pm2 save
sudo env PATH="$PATH" pm2 startup systemd -u "$USER" --hp "$HOME" >/dev/null

curl --retry 10 --retry-all-errors --retry-delay 1 -fsS http://127.0.0.1/api/health
echo
echo "배포 완료 · 현재 EC2 퍼블릭 IPv4의 /customer 및 /admin 확인"

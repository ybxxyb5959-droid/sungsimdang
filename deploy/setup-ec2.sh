#!/usr/bin/env bash
# 빵차례 EC2(Ubuntu 22.04/24.04) 배포 스크립트
# 사용법 (EC2 접속 후, 저장소 루트에서):  bash deploy/setup-ec2.sh
# 사전 조건: EBS 데이터 볼륨이 /data 에 마운트되어 있음 (docs/DEPLOY.md 2단계)
set -euo pipefail
APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
DATA_DIR=/data/breadturn

echo "== 1. 패키지 설치 (Node.js 22, Nginx, 빌드 도구)"
if ! command -v node >/dev/null || [ "$(node -v | cut -d. -f1)" != "v22" ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi
sudo apt-get install -y nginx build-essential python3 sqlite3
sudo npm i -g pm2

echo "== 2. 데이터/로그 디렉터리"
if ! mountpoint -q /data; then
  echo "[경고] /data 가 별도 EBS 볼륨으로 마운트되어 있지 않습니다. 루트 EBS에 저장됩니다."
fi
sudo mkdir -p "$DATA_DIR" /var/log/breadturn
sudo chown -R "$USER":"$USER" "$DATA_DIR" /var/log/breadturn

echo "== 3. 서버 설치 + .env"
cd "$APP_DIR/server"
npm ci --omit=dev
if [ ! -f .env ]; then
  cp .env.example .env
  sed -i "s|^JWT_SECRET=.*|JWT_SECRET=$(openssl rand -hex 32)|" .env
  sed -i "s|^DB_PATH=.*|DB_PATH=$DATA_DIR/breadturn.db|" .env
  read -rp "관리자 비밀번호 입력: " ADMIN_PW
  sed -i "s|^ADMIN_PASSWORD=.*|ADMIN_PASSWORD=$ADMIN_PW|" .env
fi
npm run db:init

echo "== 4. 프론트엔드 빌드 → /var/www/breadturn"
cd "$APP_DIR/client"
npm ci
npm run build
sudo mkdir -p /var/www/breadturn
sudo rm -rf /var/www/breadturn/*
sudo cp -r dist/* /var/www/breadturn/

echo "== 5. Nginx"
sudo cp "$APP_DIR/deploy/nginx-breadturn.conf" /etc/nginx/sites-available/breadturn
sudo ln -sf /etc/nginx/sites-available/breadturn /etc/nginx/sites-enabled/breadturn
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t
sudo systemctl reload nginx

echo "== 6. PM2 (부팅 시 자동 시작)"
cd "$APP_DIR"
pm2 startOrReload ecosystem.config.cjs
pm2 save
sudo env PATH="$PATH" pm2 startup systemd -u "$USER" --hp "$HOME" >/dev/null

IP=$(curl -s http://checkip.amazonaws.com || echo "<EC2-공인IP>")
echo
echo "배포 완료"
echo "  손님 화면 : http://$IP/customer"
echo "  운영 화면 : http://$IP/admin"
curl -sf http://127.0.0.1/api/health && echo "  헬스체크 OK"

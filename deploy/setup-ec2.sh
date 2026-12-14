#!/usr/bin/env bash
# 빵차례 EC2(Ubuntu 26.04) 배포 스크립트
# 사용법 (EC2 접속 후, 저장소 루트에서):  bash deploy/setup-ec2.sh
# 기본 저장소: 루트 EBS의 /data/breadturn
set -euo pipefail
APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
DATA_DIR=/data/breadturn

echo "== 1. 패키지 설치 (Node.js 22, Nginx, 빌드 도구)"
sudo apt-get update
sudo apt-get install -y ca-certificates curl openssl nginx build-essential python3 sqlite3
if ! node -e 'const [major,minor]=process.versions.node.split(".").map(Number); process.exit(major===22 && minor>=13 ? 0 : 1)' 2>/dev/null || ! command -v npm >/dev/null; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi
node -e 'if (!/^22\.(1[3-9]|[2-9]\d)\./.test(process.versions.node)) throw Error("Node 22.13+ required")'
sudo npm install -g pm2@6 --no-audit
export npm_config_jobs=1 GOMAXPROCS=2 RAYON_NUM_THREADS=2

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
  IFS= read -rs -p "관리자 비밀번호 (영문/숫자/특수문자 12~72자, 작은따옴표 제외): " ADMIN_PW
  echo
  if [[ "$ADMIN_PW" == *"'"* || "$ADMIN_PW" == "breadturn1234" ]] || ! LC_ALL=C grep -Eq '^[!-~]{12,72}$' <<<"$ADMIN_PW"; then
    echo "비밀번호 조건을 확인하고 다시 실행하세요." >&2
    exit 1
  fi
  secret=$(openssl rand -hex 32)
  tmp=$(mktemp .env.XXXXXX)
  {
    grep -Ev '^(JWT_SECRET|ADMIN_PASSWORD|DB_PATH)=' .env.example
    printf "JWT_SECRET=%s\nDB_PATH=%s/breadturn.db\nADMIN_PASSWORD='%s'\n" "$secret" "$DATA_DIR" "$ADMIN_PW"
  } > "$tmp"
  mv "$tmp" .env
  unset ADMIN_PW secret
fi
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

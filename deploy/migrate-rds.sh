#!/usr/bin/env bash
# Run once on the existing Ubuntu deployment after git pull.
set -euo pipefail
set +x
cd "$(dirname "$0")/.."
root=$PWD
umask 077
state="$HOME/.breadturn"
mkdir -p "$state"
exec 9>"$state/migration.lock"
flock -n 9 || { echo '이미 전환 중입니다.'; exit 1; }
if grep -q '^DB_HOST=' server/.env; then
  echo '이미 RDS 설정이 있습니다. 재배포는 bash deploy/redeploy.sh 를 사용하세요.'
  exit 1
fi
backup=$(mktemp -d "$state/backup.XXXXXXXX")
echo "백업 위치 $backup"
cp server/.env "$backup/old.env"
legacy=$(sed -n 's/^DB_PATH=//p' server/.env)
test -f "$legacy" || { echo '기존 DB_PATH를 확인하세요.'; exit 1; }
python3 deploy/legacy.py "$legacy" "$backup/before.db"
# Preserve a runnable copy of the exact pre-migration backend for recovery.
git archive 629e973 server ecosystem.config.cjs | tar -x -C "$backup"
cp "$backup/old.env" "$backup/server/.env"
# A previous interrupted cutover may already have installed MySQL dependencies.
if [[ -d server/node_modules/better-sqlite3 ]]; then
  cp -a server/node_modules "$backup/server/"
else
  (cd "$backup/server" && npm ci --omit=dev --no-audit)
fi
cp /var/www/breadturn/index.html "$backup/index.html"
stage="$backup/next"
mkdir "$stage"
cp -r server/{package*.json,src,scripts} "$stage/"
read -rp 'RDS Endpoint (호스트명만): ' host
read -rp 'MySQL 포트 [3306]: ' port
read -rp 'DB 사용자: ' user
read -rp '새 DB 이름 [breadturn]: ' name
port=${port:-3306}
name=${name:-breadturn}
[[ "$host" =~ ^[a-zA-Z0-9.-]+\.ap-southeast-2\.rds\.amazonaws\.com$ && "$port" =~ ^[0-9]{1,5}$ && "$user" =~ ^[A-Za-z0-9_]+$ && "$name" =~ ^[A-Za-z][A-Za-z0-9_]{0,63}$ ]] || { echo 'RDS 입력값을 확인하세요.'; exit 1; }
IFS= read -rsp 'DB 비밀번호: ' pass
echo
[[ -n "$pass" ]] || exit 1
read -rp '기존 영업 데이터 이전 [Y/n]: ' migrate
[[ "$migrate" =~ ^[YyNn]?$ ]] || exit 1
ca="$state/ap-southeast-2-bundle.pem"
curl --fail --silent --show-error --retry 2 https://truststore.pki.rds.amazonaws.com/ap-southeast-2/ap-southeast-2-bundle.pem -o "$backup/ca.pem"
openssl x509 -in "$backup/ca.pem" -noout
cp "$backup/ca.pem" "$ca"
{
  grep -v '^DB_' "$backup/old.env"
  printf '\nDB_HOST=%s\nDB_PORT=%s\nDB_USER=%s\nDB_NAME=%s\nDB_CA=%s\n' "$host" "$port" "$user" "$name" "$ca"
  # dotenv single quotes preserve #, backslashes and shell characters.
  if [[ "$pass" != *"'"* ]]; then
    printf "DB_PASSWORD='%s'\n" "$pass"
  elif [[ "$pass" != *'`'* ]]; then
    printf 'DB_PASSWORD=`%s`\n' "$pass"
  else
    echo '비밀번호에 작은따옴표와 백틱을 함께 사용할 수 없습니다.' >&2
    exit 1
  fi
} >"$stage/.env"
unset pass
chmod 600 "$stage/.env"
umask 022
export GOMAXPROCS=2 RAYON_NUM_THREADS=2
(cd "$stage" && npm ci --omit=dev --no-audit && node scripts/init-db.js --prepare)
(cd client && npm ci --no-audit && npm run build)
sudo -v
sudo cp -r client/dist/assets /var/www/breadturn/
# Stop new writes before the definitive snapshot. No secrets passed to PM2.
rollback() {
  trap - EXIT
  set +e
  echo "전환 실패. 기존 백엔드 복구 시도 중. 백업: $backup" >&2
  pm2 delete breadturn-api >/dev/null 2>&1
  cp "$backup/old.env" "$root/server/.env"
  sudo cp "$backup/index.html" /var/www/breadturn/index.html
  (cd "$backup" && pm2 start ecosystem.config.cjs && pm2 save)
  curl -fsS --retry 8 --retry-delay 1 --retry-all-errors http://127.0.0.1/api/health
  exit 1
}
trap rollback EXIT
pm2 stop breadturn-api
umask 077
if [[ "$migrate" =~ ^[Nn]$ ]]; then
  python3 deploy/legacy.py "$legacy" "$backup/final.db"
  (cd "$stage" && node scripts/init-db.js --fresh)
else
  python3 deploy/legacy.py "$legacy" "$backup/final.db" --export | (cd "$stage" && node scripts/init-db.js --import)
fi
mv server/node_modules "$backup/previous-modules"
mv "$stage/node_modules" server/
mv "$stage/.env" server/.env
umask 022
pm2 delete breadturn-api
pm2 start ecosystem.config.cjs
curl -fsS --retry 10 --retry-delay 1 --retry-all-errors http://127.0.0.1/api/health
curl -fsS http://127.0.0.1/api/stores/DJ-MAIN >/dev/null
trap - EXIT
pm2 save
sudo cp -r client/dist/* /var/www/breadturn/
echo 'RDS 전환 완료'

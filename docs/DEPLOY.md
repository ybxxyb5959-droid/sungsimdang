# EC2 배포 가이드 (약 20분)

## 1. EC2 생성 (AWS 콘솔)
1. 리전: **시드니 ap-southeast-2** (다른 리전도 무방)
2. EC2 → 인스턴스 시작
   - 이름 `breadturn`, AMI **Ubuntu Server 24.04 LTS**, 유형 **t3.small** (t2.micro도 동작, 빌드가 느림)
   - 키 페어 생성(.pem 다운로드)
   - 보안 그룹: **SSH 22 → 내 IP**, **HTTP 80 → 0.0.0.0/0** (4000 포트는 열지 않음)
   - 스토리지: 루트 8GB + **볼륨 추가: EBS gp3 8GB (데이터용, /dev/sdf)**
3. **탄력적 IP** 할당 → 인스턴스에 연결 (재부팅해도 URL 고정)

## 2. 접속 + EBS 데이터 볼륨 마운트
```bash
chmod 400 breadturn.pem
ssh -i breadturn.pem ubuntu@<탄력적IP>
```
```bash
lsblk                                  # 추가한 8G 디스크 이름 확인 (보통 nvme1n1)
sudo mkfs -t ext4 /dev/nvme1n1         # 최초 1회만! (데이터 지워짐)
sudo mkdir -p /data && sudo mount /dev/nvme1n1 /data
echo "UUID=$(sudo blkid -s UUID -o value /dev/nvme1n1) /data ext4 defaults,nofail 0 2" | sudo tee -a /etc/fstab
df -h /data                            # 마운트 확인
```
> 시간이 부족하면 이 단계를 건너뛰어도 됨: 루트 볼륨도 EBS라 재시작 후 데이터는 유지됨. 단 데이터 볼륨을 분리해야 인스턴스를 교체해도 DB를 떼어 붙일 수 있음.

## 3. 코드 받기 + 자동 배포 스크립트
```bash
git clone https://github.com/ybxxyb5959-droid/sungsimdang.git breadturn
cd breadturn
bash deploy/setup-ec2.sh               # 관리자 비밀번호 입력 프롬프트가 뜸
```
> 저장소가 비공개면: GitHub → Settings → Developer settings → Personal access token 발급 후 `git clone https://<토큰>@github.com/...` 로 받거나, 로컬에서 `scp -i breadturn.pem -r ./sungsimdang ubuntu@<IP>:~/breadturn` 로 복사.

스크립트가 하는 일: Node 22·Nginx·PM2 설치 → `server/.env` 생성(JWT_SECRET 랜덤) → DB 초기화 → React 빌드 후 `/var/www/breadturn` 복사 → Nginx 설정 → PM2 기동 + 부팅 시 자동 시작.

## 4. 확인
- 손님: `http://<탄력적IP>/customer`
- 운영: `http://<탄력적IP>/admin`
```bash
curl http://127.0.0.1/api/health
pm2 status
pm2 logs breadturn-api --lines 30
```

## 5. 영속성 시연 (교수님 앞에서)
```bash
pm2 restart breadturn-api              # 프로세스 재시작
sudo reboot                            # 서버 재부팅 → 다시 접속해도 대기번호/재고 그대로
sqlite3 /data/breadturn/breadturn.db "select ticket_no,status from tickets;"
```

## 6. 재배포 / 백업
```bash
bash deploy/redeploy.sh                # git pull → 빌드 → pm2 reload (DB 유지)
```
- 백업: EC2 → 볼륨 → 데이터 볼륨 선택 → **스냅샷 생성** (또는 Data Lifecycle Manager로 매일 자동)

## 수동 설치 (스크립트가 실패할 때)
```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt-get install -y nodejs nginx build-essential sqlite3
sudo npm i -g pm2
cd ~/breadturn/server && npm ci --omit=dev && cp .env.example .env && nano .env   # JWT_SECRET, ADMIN_PASSWORD, DB_PATH
sudo mkdir -p /data/breadturn /var/log/breadturn && sudo chown -R ubuntu:ubuntu /data/breadturn /var/log/breadturn
npm run db:init
cd ../client && npm ci && npm run build && sudo mkdir -p /var/www/breadturn && sudo cp -r dist/* /var/www/breadturn/
sudo cp ../deploy/nginx-breadturn.conf /etc/nginx/sites-available/breadturn
sudo ln -sf /etc/nginx/sites-available/breadturn /etc/nginx/sites-enabled/ && sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t && sudo systemctl reload nginx
cd .. && pm2 start ecosystem.config.cjs && pm2 save && pm2 startup
```

## 문제 해결
| 증상 | 확인 |
|---|---|
| 502 Bad Gateway | `pm2 status`, `pm2 logs` — API가 안 떠 있음 (.env의 JWT_SECRET 누락 시 종료됨) |
| /admin 새로고침 시 404 | Nginx `try_files ... /index.html` 적용 여부 |
| 접속 안 됨 | 보안 그룹 80 인바운드, 탄력적 IP 연결 |
| better-sqlite3 설치 실패 | `sudo apt-get install -y build-essential python3` 후 `npm ci` 재실행 |

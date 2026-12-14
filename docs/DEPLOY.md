# EC2 배포 가이드

대상은 시드니(ap-southeast-2) bread-turn, t3.small(2 vCPU, 2 GiB), Ubuntu 26.04.1 LTS, 루트 EBS다. 별도 볼륨 포맷이나 마운트는 필요 없다. 현재 퍼블릭 IPv4는 3.24.180.124이며 중지 후 시작하면 바뀔 수 있다.

## 1. 배포 전

- 보안 그룹에서 80은 시연 대상에게 열고 22는 본인 IP로 제한한다. 4000은 열지 않는다.
- ubuntu 사용자로 접속한 뒤 아래 명령을 실행한다. 루트 파일시스템은 약 6.61GB이므로 패키지 설치와 빌드를 위한 여유 공간을 확인한다.
- 비공개 저장소라면 Git 인증 프롬프트에서 본인 계정과 읽기 권한 토큰을 사용한다. URL에 토큰을 넣지 않는다.

```bash
df -h /
free -h
cd ~
git clone --branch main --single-branch https://github.com/ybxxyb5959-droid/sungsimdang.git breadturn
cd ~/breadturn
bash deploy/setup-ec2.sh
```

## 2. 설치 동작

Node.js 22.13 이상 22.x, PM2 6, Nginx와 빌드 도구를 설치한다. 서버는 npm ci --omit=dev, 클라이언트는 npm ci 및 npm run build를 사용한다. 기존 Nginx 기본 사이트 링크를 해제하므로 이 프로젝트 전용 서버에서 실행한다.

첫 실행 시 admin 비밀번호를 입력한다. 공백과 작은따옴표를 제외한 출력 가능한 ASCII 12~72자다. JWT 키는 자동 생성한다. server/.env(권한 600)에 초기 비밀번호와 키가 보관된다. 기존 파일과 DB 계정은 재실행해도 덮어쓰지 않는다. 기존 계정의 비밀번호는 .env 수정만으로 바뀌지 않는다. HTTP 시연에서는 전용 비밀번호와 가상 고객 정보를 사용하고 실제 운영 전 HTTPS를 적용한다.

SQLite는 /data/breadturn/breadturn.db에 저장한다. 최초 실행 시 한국 날짜로 영업일이 열리고 빵 4종의 재고는 0이다. 관리자 화면에서 생산량을 등록한다. 영업일은 직원이 마감하고 새 날짜로 시작한다. 같은 날짜는 다시 열 수 없으므로 마감 시연은 마지막에 한다.

## 3. 확인과 재배포

```bash
sudo nginx -t
pm2 status
systemctl is-enabled pm2-ubuntu
curl -fsS http://127.0.0.1/api/health
sudo ss -lntp | grep ':4000'
```

배포 후 http://3.24.180.124/customer 및 http://3.24.180.124/admin 에서 확인한다. 4000은 127.0.0.1에만 바인딩되어야 한다. 502가 계속되면 pm2 logs breadturn-api --lines 30 및 Nginx 오류 로그를 확인한다.

```bash
cd ~/breadturn
sqlite3 /data/breadturn/breadturn.db ".backup '/data/breadturn/backup-$(date +%Y%m%d-%H%M%S).db'"
bash deploy/redeploy.sh
```

재배포는 fast-forward 업데이트, 빌드, 스키마 확인, 정적 파일 복사와 PM2 재기동 순서로 진행한다. 운영 DB에 db:reset을 실행하지 않는다. 루트 EBS는 재부팅 시 유지되지만 인스턴스 종료 시 삭제될 수 있다. 중요 데이터는 별도 저장소에도 백업하고 디스크와 PM2 로그 용량을 점검한다.

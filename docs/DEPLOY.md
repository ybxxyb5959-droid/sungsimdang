# BreadTurn 배포

## RDS 사용 중인 EC2 업데이트

```bash
cd /home/ubuntu/breadturn && git pull --ff-only origin main && bash deploy/redeploy.sh
```

기존 RDS 계정은 설정 및 취소 이력 테이블을 생성할 CREATE 및 REFERENCES 권한과 읽기·쓰기 권한이 필요하다. db:migrate는 mobile_reservations와 ticket_cancellations가 없을 때만 생성한다. 기존 업무 테이블과 계정, .env를 변경하지 않는다. 메뉴와 대기표가 그대로인지 확인하고 현장 우선 접수 종료 시 모바일 예약을 ON으로 전환한다. 아래 최초 전환 절차는 건너뛴다.

# 최초 전환 전용 안내

## AWS 콘솔에서 먼저 준비

1. 시드니(ap-southeast-2)에서 EC2 bread-turn의 VPC ID와 보안 그룹 ID를 확인한다. 같은 VPC에 두 가용 영역 이상의 서브넷을 포함하는 DB 서브넷 그룹을 준비한다. 가능하면 프라이빗 서브넷을 사용한다.
2. Amazon RDS에서 MySQL 8.4 또는 8.0.16 이상을 선택한다. 실습용 Single-AZ 소형 인스턴스를 사용할 수 있다. 비용과 실습 계정 제한을 확인한다.
3. EC2와 같은 VPC, 퍼블릭 액세스 **아니요**, 포트 3306으로 설정한다. DB 보안 그룹의 MySQL 인바운드 소스는 **EC2 보안 그룹 ID 하나**로 제한한다. 연결된 다른 보안 그룹에도 광범위한 허용 규칙이 없는지 확인한다. EC2 아웃바운드에서 DB에 접근할 수 있어야 한다. EC2 인바운드에 3306이나 4000을 열 필요가 없다.
4. RDS 상태가 Available이 되면 엔드포인트, 사용자명, 암호를 준비한다. 초기 DB 이름은 생략 가능하다. 초기화 계정에는 대상 DB와 테이블 생성 및 읽기·쓰기 권한이 필요하다. 운영 시 별도 최소 권한 계정을 권장한다.
5. EC2에서 npm 레지스트리와 AWS RDS 인증서 배포 사이트로 HTTPS 연결이 필요하다. EC2에 MySQL 서버를 설치하지 않는다.

## 최초 전환

기존 Ubuntu 26.04.1, t3.small, Node.js 22, PM2, Nginx 배포 기준이다. 짧은 점검 시간을 확보한다. 기존 서비스 프로세스가 실행 중인 상태에서 시작하며 전환 전 PM2를 재시작하지 않는다.

```bash
cd /home/ubuntu/breadturn
df -h /
git status --short --branch
git pull --ff-only origin main && bash deploy/migrate-rds.sh
```

- 엔드포인트는 포트와 프로토콜을 제외한 호스트명만 입력한다. 포트는 Enter로 3306, DB 이름은 Enter로 breadturn을 사용한다. 다른 서비스와 공유하지 않는 새 DB를 사용한다.
- 비밀번호는 숨김 프롬프트에서 입력한다. 기존 관리자 로그인용 비밀번호와 별개다. 이전 여부는 Enter 또는 Y로 기존 자료 전체 이전, n으로 새 영업일과 재고 0부터 시작한다.
- 기존 .env, 서비스 복구용 코드와 일관된 DB 사본이 ~/.breadturn/backup.* 아래에 보관된다. 백업과 .env에는 민감정보가 있으므로 공유하지 않는다. 원본 SQLite 파일은 보존하고 전환 이후 운영 데이터는 RDS에서만 읽고 쓴다.
- 인증서, 연결, 테이블, 빈 DB 여부, 의존성, 빌드를 먼저 확인한다. PM2를 잠시 멈추고 최종 백업 후 이전한다. 데이터 복사와 건수 검증은 한 트랜잭션으로 실행한다. DDL은 MySQL 특성상 별도 커밋된다.
- 입력 오류나 연결 실패 시 먼저 RDS 상태·VPC·보안 그룹·DNS·계정·인증서를 확인한다. 전환 전 실패 시 설정 파일이 바뀌지 않는다. 중단 이후 헬스체크까지 실패하면 백업 코드로 PM2 복구를 시도한다. pm2 status 및 헬스체크를 확인한다. 이전된 데이터가 남은 경우 덮어쓰지 않으므로 별도 새 DB 이름으로 재시도한다.
- 성공 후 기존 DB와 RDS 사이에 자동 동기화는 없다. 이후 재배포는 bash deploy/redeploy.sh 를 사용한다. RDS 자동 백업 보존 기간을 콘솔에서 확인한다.

## 배포 확인

```bash
pm2 status
sudo nginx -t
curl -fsS http://127.0.0.1/api/health
curl -fsS http://127.0.0.1/api/stores/DJ-MAIN
```

http://3.24.180.124/customer 와 http://3.24.180.124/admin 을 새로고침한다. 기존 관리자 계정 및 이력, 예약, 호출 알림, 수령 완료를 확인한다. 3초 폴링이 작동하도록 고객 대기표를 열어 둔다. HTTP 시연에는 시험 전용 계정과 가상 고객 정보만 사용한다. 실제 운영 전 HTTPS를 적용한다.

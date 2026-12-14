# 빵차례 (BreadTurn)

성심당 대전 본점 시범 운영용 **빵 예약 + 통합 대기열** 서비스.
손님은 휴대폰으로 원하는 빵을 예약하면서 대기번호를 받고, 현장 손님은 직원이 같은 시스템으로 접수한다. 예약 순간 빵이 확보되므로 "기다렸는데 바로 앞에서 품절"이 생기지 않는다.

| 화면 | 주소 | 사용자 |
|---|---|---|
| 손님 모바일 웹 | `/customer` | 손님 (로그인 없음) |
| 직원·운영자 웹 | `/admin` | 직원/운영자 (로그인) |

- 시스템 구성도: [docs/architecture.svg](docs/architecture.svg) · [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) (Mermaid, ERD)
- EC2 배포 가이드: [docs/DEPLOY.md](docs/DEPLOY.md)
- 발표 스크립트·예상 질의응답: [docs/PRESENTATION.md](docs/PRESENTATION.md)

## 기술 스택
- Frontend: React 19, Vite, TypeScript, Tailwind CSS v4, Lucide 아이콘, React Router
- Backend: Node.js 22, Express 5, mysql2/promise 및 InnoDB, zod(입력 검증), JWT + bcrypt(관리자 인증)
- Infra: AWS 시드니(ap-southeast-2) EC2(t3.small, Ubuntu 26.04.1) + Nginx + PM2, 같은 VPC의 Private Amazon RDS MySQL 8.4/8.0 (TLS, TCP 3306)

## 필수 기능 매핑

| 요구 기능 | 구현 |
|---|---|
| 1. 남은 수량·품절 | 운영자가 빵별 회차 생산수량 등록 → 손님 화면 잔여 수량 표시, 0이면 "품절" + 수량 버튼 비활성화, 서버도 예약 거부 |
| 2. 두 경로 대기 등록 | 모바일(손님 앱)·현장(직원 화면) 모두 **같은 예약 API** `POST /api/stores/:code/reservations`. 관리자 토큰 유무로 서버가 채널 결정 |
| 3. 통합 대기열 관리 | 두 경로를 번호순 한 목록으로, 대기 → 호출 → 수령 완료 |
| 4. 손님 상태 조회 | 대기번호로 상태 + 내 앞 대기 인원 + 현재 호출 번호 (3초 자동 갱신) |
| 5. 영업 종료 후 내역 | 영업일별 빵별 생산/예약/수령/잔여 수량 + 대기번호별 최종 상태 |
| 6. 데이터 저장 | Amazon RDS MySQL에 저장. EC2와 별도로 유지 |
| 결제 | 실제 결제 없음. 현장 결제 예정 금액 표시 → 수령 완료 시 `PAID` 로 흐름 기록 |

## 폴더 구조
```
server/                 Express API
  src/schema.sql        DB 스키마
  src/services/bakery.js 핵심 로직 (예약 트랜잭션, 대기열, 영업일, 내역)
  src/app.js            REST 라우터 + 인증 + 에러 처리
  scripts/init-db.js    DB 초기화 스크립트
  tests/api.test.js     요구 테스트 6종 + 인증/검증
  .env.example
client/                 React (손님 + 운영 화면)
  src/pages/customer/   홈(메뉴·예약), 대기표, 번호 조회
  src/pages/admin/      대기열, 현장 접수, 생산·재고, 영업 내역
deploy/                 Nginx 설정, EC2 설치/재배포 스크립트
ecosystem.config.cjs    PM2 설정
docs/                   구성도, 배포 가이드, 발표 자료
```

## 현장 우선 접수와 모바일 예약

영업을 시작하면 모바일 예약은 OFF다. 운영자가 현장 고객을 먼저 접수한 뒤 /admin 상단의 **모바일 수동 허용** 스위치를 ON으로 전환한다. 고객 화면은 3초마다 최신 상태를 확인한다. 다시 OFF로 전환해도 기존 대기표 조회와 호출 알림은 유지된다. 마감하면 두 경로의 신규 접수가 모두 중단된다.

설정은 RDS의 `mobile_reservations`에 영업일별로 저장된다. 설정 변경과 예약 모두 같은 지점 행을 먼저 잠근다. OFF인 동안 모바일 예약 요청은 재고 차감과 순번 발급 전에 HTTP 409 `MOBILE_DISABLED`로 거절된다.

수동 ON일 때도 해당 지점 영업일의 모든 빵을 합산해 모바일 예약 한도를 적용한다. 순소진 수량은 누적 생산량에서 남은 재고를 뺀 값으로 현장·모바일 예약을 모두 포함한다. 수령 완료 시 중복 차감하지 않는다.

- 모바일 추가 가능 수량은 누적 생산량의 80%를 내림한 값에서 순소진 수량을 뺀 값이다. 0개 이하이면 자동 제한한다.
- 생산량이 0이면 비율을 표시하지 않고 제한한다. 추가 생산으로 한도 내에 1개 이상 예약할 수 있고 영업 중이며 수동 ON이면 자동 재개한다.
- 현장 접수는 80% 한도와 관계없이 잔여 재고까지 가능하다. 기존 대기표와 호출 알림은 영향을 받지 않는다.

## 예약 취소와 재고 복구

모바일과 현장 모두 영업 중 대기·호출 상태에서 전체 취소할 수 있다. 수령 완료와 마감 이후에는 취소할 수 없다.

- 현장 접수 시 직원이 발급 화면에 표시된 취소 코드 10자리를 손님에게 대기번호와 함께 전달한다. 손님은 대기번호 조회 후 하단 **예약 취소**에서 코드를 입력한다. 코드가 없거나 업데이트 전 접수한 경우 직원이 본인 확인 후 통합 대기열에서 **예약 취소**를 누른다.
- 모바일 예약은 예약한 브라우저에서 대기표 하단 **예약 취소**를 눌러 전 품목을 취소할 수 있다. 서버는 영업일, 대기번호, 브라우저에 저장된 요청 키를 확인한다. 이전 버전으로 모바일 예약했거나 브라우저 저장소를 지운 경우 요청 키가 없어 직접 취소할 수 없다. 대기번호 조회는 계속 가능하다.

- 취소 기록과 품목별 예약 수량 차감은 같은 지점 잠금과 트랜잭션에서 처리한다. 중복 요청은 재고를 한 번만 복구한다. 수령 완료와 취소 중 먼저 확정된 상태를 유지한다.
- 기존 번호와 주문 내역은 보존한다. 취소 건은 진행 중 대기열, 미수령 건수, 예약 금액에서 제외하고 영업 내역에 **예약 취소**로 표시한다.
- 예를 들어 10개 생산 후 8개가 예약되면 소진율 80%로 모바일 예약이 제한된다. 2개를 취소하면 소진율은 60%로 내려가고, 영업 중 수동 ON이라면 모바일로 2개까지 다시 예약할 수 있다.

## 기존 RDS 서비스 업데이트

```bash
cd /home/ubuntu/breadturn && git pull --ff-only origin main && bash deploy/redeploy.sh
```

재배포 중 `npm run db:migrate`가 기존 DB에서 설정 테이블 `mobile_reservations`와 취소 이력 테이블 `ticket_cancellations`이 없을 때만 생성한다. 설정 기록이 없는 영업일은 OFF로 표시된다. 이미 저장된 설정은 재배포해도 바뀌지 않는다. 기존 RDS 사용자는 최초 이전 스크립트를 실행하지 않는다.

고객 대기표는 3초 간격으로 조회한다. 대기에서 호출로 바뀌면 영업일과 번호를 기준으로 한 번만 알림을 표시한다. 5.5초 후 알림이 사라져도 수령 안내가 남는다. 백그라운드 푸시는 사용하지 않는다.

## 로컬 실행
Node.js 22.13 이상 22.x와 로컬 MySQL 8.0.16 이상을 사용한다. server/.env에 NODE_ENV=development, DB_HOST=127.0.0.1, DB_PORT=3306, DB_USER, DB_PASSWORD, DB_NAME을 지정한다. 로컬 루프백에서는 DB_CA 생략이 가능하다. 데모 수량은 최초 영업일 생성 시에만 등록된다.
```bash
cd server && npm ci && npm run db:init -- --demo   # 기본 데이터 + 1회차 데모 생산량
npm run dev                                    # API :4000
```
```bash
cd client && npm ci && npm run dev        # http://localhost:5173/customer , /admin
```
기본 관리자: `admin` / `breadturn1234` (운영에서는 `.env`의 `ADMIN_PASSWORD`로 변경)

## 테스트
로컬 127.0.0.1 전용이며 TEST_DB_USER, TEST_DB_PASSWORD, TEST_DB_PORT 환경변수를 사용한다. 계정은 무작위 이름의 테스트 DB 생성·삭제 권한이 필요하다. 운영 DB 설정은 사용하지 않는다.
```bash
cd server && npm test
```
| 테스트 | 검증 내용 |
|---|---|
| 1) 마지막 재고 1개 동시 2건 | 1건만 201, 1건 409 SOLD_OUT, 잔여 0 |
| 1-b) DB 연결 2개 | 두 독립 풀에서 동시 요청 시 초과 예약 없음 |
| 2) 대기번호 중복 방지 | 모바일·현장 10건 동시 → 1~10 빈틈·중복 없음 |
| 3) 전체 롤백 | 빵 2종 중 1종 부족 → 다른 빵 재고·대기번호 모두 원복 |
| 4) 상태 변경 | 대기→호출→수령완료, 건너뛰기/역행 409, 앞 대기 인원 감소 |
| 5) 재시작 후 유지 | DB 재연결 후 대기·재고 동일 |
| 6) 영업일 변경 | 마감 후 예약·생산 차단, 새 영업일 번호 1번부터, 이전 내역 그대로 |
| 모바일 예약 제어 | 영업일별 수동 허용, 80% 경계와 동시 요청, 생산 추가 후 재개 |
| 예약 취소 | 요청 키 확인, 재고 복구, 중복 취소, 수령 완료 경합, 영업 마감 |

동일한 예약을 재시도할 때 같은 requestKey(소문자 16진수 32자리)를 보내면 재고를 다시 차감하지 않는다. 다른 주문에는 새 키를 쓴다.

## API 요약
| Method | Path | 인증 | 설명 |
|---|---|---|---|
| GET | `/api/health` | - | 헬스체크 |
| GET | `/api/stores/:code` | - | 메뉴·잔여수량·대기 현황 |
| POST | `/api/stores/:code/tickets/:ticketNo/cancel` | 예약 키 또는 취소 코드 | `bizDate`와 모바일 `requestKey` 또는 현장 `code`로 전 품목 취소 |
| POST | `/api/stores/:code/reservations` | 선택 | 예약+대기번호 (토큰 있으면 현장) |
| GET | `/api/stores/:code/tickets/:no` | - | 대기번호 상태 조회 |
| POST | `/api/admin/login` | - | 로그인 → JWT |
| GET | `/api/admin/dashboard` | O | 재고 + 통합 대기열 |
| PATCH | `/api/admin/tickets/:id/status` | O | `CALLED` / `COMPLETED` |
| GET/POST | `/api/admin/productions` | O | 생산 이력 / 회차 생산 등록 |
| POST | `/api/admin/tickets/:id/cancel` | O | 직원의 현장 예약 대리 취소 |
| PATCH | `/api/admin/business-days/mobile` | O | 현재 영업일의 모바일 예약 변경 `{dayId, enabled}` |
| GET | `/api/admin/business-days` | O | 영업일 목록 |
| POST | `/api/admin/business-days/open` · `/close` | O | 영업 시작 / 마감 |
| GET | `/api/admin/reports/:bizDate` | O | 영업 내역 |

> 빵 이미지는 직접 그린 SVG 일러스트, 가격은 시연용 예시 값.

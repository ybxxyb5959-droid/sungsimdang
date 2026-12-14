# 빵차례 시스템 구성도

![AWS 구성도](./architecture.svg)

## 1. AWS 인프라 (Mermaid)

```mermaid
flowchart LR
    C["손님 휴대폰<br/>/customer"] -->|"Internet · HTTP :80"| PUBLIC
    S["직원·운영자 PC<br/>/admin"] -->|"Internet · HTTP :80"| PUBLIC
    subgraph AWS["AWS 시드니 리전 ap-southeast-2"]
      subgraph VPC["동일 VPC"]
        PUBLIC(("Public IPv4"))
        subgraph SG["Public Subnet · EC2 SG: 80 전체 · 22 내 IP 권장"]
          subgraph EC2["EC2 Ubuntu 26.04.1 (t3.small)"]
            NG["Nginx :80<br/>정적 파일 + /api 프록시"]
            FE["React 빌드<br/>/var/www/breadturn"]
            PM2["PM2"] --> API["Node.js Express · 127.0.0.1:4000<br/>80% 한도 검증 · 예약 취소 및 재고 복구"]
            NG --> FE
            NG -->|"/api"| API
            API --> DRV["mysql2/promise<br/>연결 풀 최대 8개"]
          end
        end
        PUBLIC --> NG
        subgraph PRIVATE["Private DB · 퍼블릭 액세스 비활성화"]
          DBSG["RDS 보안 그룹 · EC2 SG만 허용"] --> RDS[("Amazon RDS MySQL 8 · InnoDB<br/>재고 · 대기표 · 취소 이력")]
        end
      end
    end
    DRV -->|"TLS · TCP 3306"| DBSG
```

## 2. 요청 흐름: 예약 1건

```mermaid
sequenceDiagram
    autonumber
    participant U as 손님(모바일) / 직원(현장)
    participant N as Nginx
    participant A as Express API
    participant D as RDS MySQL
    U->>N: POST /api/stores/DJ-MAIN/reservations
    N->>A: proxy_pass :4000
    A->>A: zod 입력 검증, 토큰 있으면 ONSITE / 없으면 MOBILE
    A->>D: START TRANSACTION 후 지점 행 SELECT FOR UPDATE
    A->>D: 영업일과 mobile_reservations 조회 (설정 없으면 OFF)
    break 영업 마감 또는 모바일 접수 OFF인 모바일 요청
      A->>D: ROLLBACK
      A-->>U: 409 BUSINESS_CLOSED 또는 MOBILE_DISABLED
    end
    break 이미 처리한 동일 요청 키
      A->>D: COMMIT
      A-->>U: 기존 대기표 반환
    end
    opt 모바일 예약
      A->>D: 영업일 전체 생산량과 순예약량 조회
      break 생산량 0 또는 80% 한도 내 추가 가능 수량 0
        A->>D: ROLLBACK
        A-->>U: 409 MOBILE_STOCK_LIMIT
      end
    end
    loop 빵마다
      A->>D: 잔여 수량이 충분한 경우에만 reserved_qty 증가
    end
    break 재고 부족 또는 모바일 주문 합계가 한도 초과
      A->>D: ROLLBACK
      A-->>U: 409 전체 예약 거절
    end
    A->>D: 영업일 대기번호 증가
    A->>D: INSERT tickets, reservation_items, reservation_requests (키 제공 시)
    A->>D: COMMIT
    A-->>U: 201 {ticketNo, waitingAhead, totalAmount}
    loop 3초마다
      U->>A: GET 상태 (Polling)
    end
```

## 3. 예약 취소와 재고 복구

```mermaid
sequenceDiagram
    participant C as 고객 또는 직원
    participant A as Express
    participant D as RDS MySQL
    C->>A: 취소 요청 및 접수 경로에 맞는 인증 정보 전송
    A->>D: 트랜잭션 시작 및 지점 행 SELECT FOR UPDATE
    A->>D: 영업일과 모바일 요청 키 또는 현장 코드·직원 권한 확인
    break 이미 취소된 예약
      A->>D: COMMIT
      A-->>C: 기존 취소 상태 반환
    end
    A->>D: 대기 또는 호출 상태 확인 후 ticket_cancellations 삽입
    A->>D: reservation_items의 수량만큼 inventory.reserved_qty 감소
    alt 검증 실패 또는 재고 복구 실패
      A->>D: ROLLBACK
      A-->>C: 취소 거절
    else 성공
      A->>D: COMMIT
      A-->>C: CANCELLED
    end
```

취소와 수령은 같은 지점 행을 잠근다. 취소 시 대기표 번호와 원래 결제 예정액은 DB에 보존한다. API는 취소 기록을 우선해 상태를 `CANCELLED`, 결제 금액을 0원으로 반환한다. 대기 인원과 미수령 집계도 취소 건을 제외한다.

## 4. 데이터베이스 (ERD)

영업일 전체의 `SUM(reserved_qty) / SUM(produced_qty)`가 소진율이다. 수령 완료는 한 번만 집계하고 취소 수량은 순예약량에서 제외한다. 80% 한도는 저장하지 않고 재고에서 계산한다. 생산량이 0이거나 남은 한도가 1개 미만이면 모바일 접수를 제한한다. 추가 생산 또는 취소로 한도가 회복되면 영업 중 수동 ON인 경우에만 재개한다.

```mermaid
erDiagram
    stores ||--o{ breads : has
    stores ||--o{ business_days : has
    stores ||--o{ admins : has
    business_days ||--o| mobile_reservations : "모바일 예약 허용"
    business_days ||--o{ inventory : "빵별 재고"
    business_days ||--o{ production_batches : "생산 회차"
    business_days ||--o{ tickets : "대기표"
    breads ||--o{ inventory : ""
    breads ||--o{ production_batches : ""
    tickets ||--|{ reservation_items : "예약 빵"
    breads ||--o{ reservation_items : ""

    tickets ||--o| ticket_cancellations : "예약 취소 및 재고 복구"
    ticket_cancellations {
        int ticket_id PK, FK
        datetime cancelled_at
    }
    tickets ||--o| reservation_requests : "중복 방지 및 취소 권한 확인"
    reservation_requests {
        text request_key PK
        text fingerprint
        int ticket_id FK
    }
    stores {
        int id PK
        text code UK
        text name
    }
    breads {
        int id PK
        int store_id FK
        text name
        int price
        int max_per_order
    }
    business_days {
        int id PK
        int store_id FK
        text biz_date
        text status "OPEN|CLOSED"
        int last_ticket_no
    }
    mobile_reservations {
        int business_day_id PK, FK
        boolean enabled
    }
    inventory {
        int business_day_id PK
        int bread_id PK
        int produced_qty "누적 생산량 · 모바일 한도 80%"
        int reserved_qty "순예약량 · 취소 시 감소"
    }
    production_batches {
        int id PK
        int bread_id FK
        int round_no
        int quantity
    }
    tickets {
        int id PK
        int business_day_id FK
        int ticket_no "UNIQUE(day,no)"
        text channel "MOBILE|ONSITE"
        text status "WAITING|CALLED|COMPLETED"
        int total_amount
        text payment_status
    }
    reservation_items {
        int id PK
        int ticket_id FK
        int bread_id FK
        int quantity
        int unit_price
    }
    admins {
        int id PK
        int store_id FK
        text username
        text password_hash
    }
```

| 테이블 | 역할 | 핵심 제약 |
|---|---|---|
| stores | 지점 | `code` UNIQUE, 지점별 주요 테이블이 `store_id` 참조 → 다지점 확장 |
| breads | 지점별 메뉴 | 가격, 1인 최대 수량 |
| business_days | 영업일 + 대기번호 카운터 | `UNIQUE(store_id, biz_date)`, OPEN/CLOSED |
| mobile_reservations | 운영자만 영업일별 ON/OFF 변경 | 설정 변경과 예약은 동일 지점 행 잠금 사용 |
| inventory | 영업일×빵 재고 | `CHECK(reserved_qty <= produced_qty)` — 초과예약 최후 방어선 |
| production_batches | 회차별 생산 이력 | `UNIQUE(day, bread, round_no)` |
| ticket_cancellations | 취소 시각 및 최종 상태 | 대기표 하나당 최대 한 행 |
| tickets | 통합 대기열 | `UNIQUE(business_day_id, ticket_no)` — 번호 중복 불가 |
| reservation_items | 예약한 빵 | 예약 시점 단가 저장 |

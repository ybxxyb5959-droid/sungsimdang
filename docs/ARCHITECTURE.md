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
            PM2["PM2"] --> API["Node.js Express<br/>127.0.0.1:4000"]
            NG --> FE
            NG -->|"/api"| API
            API --> DRV["mysql2/promise<br/>연결 풀 최대 8개"]
          end
        end
        PUBLIC --> NG
        subgraph PRIVATE["Private DB · 퍼블릭 액세스 비활성화"]
          DBSG["RDS 보안 그룹 · EC2 SG만 허용"] --> RDS[("Amazon RDS MySQL 8<br/>InnoDB")]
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
    A->>D: 요청 키 확인 (동일 예약이면 기존 대기표 반환)
    loop 빵마다
      A->>D: UPDATE inventory SET reserved+=q WHERE 잔여>=q
      alt changes = 0
        A->>D: ROLLBACK
        A-->>U: 409 SOLD_OUT / INSUFFICIENT_STOCK
      end
    end
    A->>D: UPDATE business_days SET last_ticket_no = last_ticket_no + 1
    A->>D: INSERT tickets, reservation_items, reservation_requests (키 제공 시)
    A->>D: COMMIT
    A-->>U: 201 {ticketNo, waitingAhead, totalAmount}
    loop 3초마다
      U->>A: GET 상태 (Polling)
    end
```

## 3. 데이터베이스 (ERD)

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

    tickets ||--o| reservation_requests : "중복 방지"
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
        int produced_qty
        int reserved_qty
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
| tickets | 통합 대기열 | `UNIQUE(business_day_id, ticket_no)` — 번호 중복 불가 |
| reservation_items | 예약한 빵 | 예약 시점 단가 저장 |

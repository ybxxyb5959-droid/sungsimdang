-- 빵차례(BreadTurn) DB 스키마 (MySQL 8 InnoDB)
-- 주요 업무 테이블은 store_id 를 가져 추후 다지점 확장이 가능하다.

-- 지점
CREATE TABLE IF NOT EXISTS stores (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  code        VARCHAR(255)    NOT NULL UNIQUE,          -- 예: DJ-MAIN
  name        VARCHAR(255)    NOT NULL,
  address     VARCHAR(255),
  created_at  DATETIME    NOT NULL DEFAULT (UTC_TIMESTAMP())
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- 관리자(직원/운영자) 계정
CREATE TABLE IF NOT EXISTS admins (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  store_id      INT NOT NULL,
  username      VARCHAR(255)    NOT NULL UNIQUE,
  password_hash VARCHAR(255)    NOT NULL,
  created_at    DATETIME    NOT NULL DEFAULT (UTC_TIMESTAMP()),
  FOREIGN KEY (store_id) REFERENCES stores(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- 빵 메뉴 (지점별)
CREATE TABLE IF NOT EXISTS breads (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  store_id    INT NOT NULL,
  name        VARCHAR(255)    NOT NULL,
  description VARCHAR(255),
  price       INT NOT NULL CHECK (price >= 0),
  image_url   VARCHAR(255),
  max_per_order INT NOT NULL DEFAULT 5 CHECK (max_per_order > 0),
  sort_order  INT NOT NULL DEFAULT 0,
  is_active   INT NOT NULL DEFAULT 1,
  UNIQUE (store_id, name),
  FOREIGN KEY (store_id) REFERENCES stores(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- 영업일 (지점별 하루 1행). 대기번호 카운터를 여기서 관리한다.
CREATE TABLE IF NOT EXISTS business_days (
  id             INT AUTO_INCREMENT PRIMARY KEY,
  store_id       INT NOT NULL,
  biz_date DATE    NOT NULL,              -- YYYY-MM-DD (Asia/Seoul)
  status         VARCHAR(255)    NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','CLOSED')),
  last_ticket_no INT NOT NULL DEFAULT 0,    -- 마지막 발급 대기번호
  opened_at      DATETIME    NOT NULL DEFAULT (UTC_TIMESTAMP()),
  closed_at      DATETIME,
  UNIQUE (store_id, biz_date),
  FOREIGN KEY (store_id) REFERENCES stores(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- 영업일별 빵 재고 (생산 누계 / 예약 누계). 잔여 = produced - reserved
CREATE TABLE IF NOT EXISTS inventory (
  business_day_id INT NOT NULL,
  bread_id        INT NOT NULL,
  store_id        INT NOT NULL,
  produced_qty    INT NOT NULL DEFAULT 0 CHECK (produced_qty >= 0),
  reserved_qty    INT NOT NULL DEFAULT 0 CHECK (reserved_qty >= 0),
  updated_at      DATETIME    NOT NULL DEFAULT (UTC_TIMESTAMP()),
  PRIMARY KEY (business_day_id, bread_id),
  CHECK (reserved_qty <= produced_qty),          -- DB 레벨 초과예약 방지(최후 방어선)
  FOREIGN KEY (business_day_id) REFERENCES business_days(id),
  FOREIGN KEY (bread_id) REFERENCES breads(id),
  FOREIGN KEY (store_id) REFERENCES stores(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- 생산 이력 (회차별 생산수량 등록 기록)
CREATE TABLE IF NOT EXISTS production_batches (
  id              INT AUTO_INCREMENT PRIMARY KEY,
  store_id        INT NOT NULL,
  business_day_id INT NOT NULL,
  bread_id        INT NOT NULL,
  round_no        INT NOT NULL,             -- 영업일 내 빵별 회차 1,2,3...
  quantity        INT NOT NULL CHECK (quantity > 0),
  created_by      VARCHAR(255),
  created_at      DATETIME    NOT NULL DEFAULT (UTC_TIMESTAMP()),
  UNIQUE (business_day_id, bread_id, round_no),
  FOREIGN KEY (store_id) REFERENCES stores(id),
  FOREIGN KEY (business_day_id) REFERENCES business_days(id),
  FOREIGN KEY (bread_id) REFERENCES breads(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- 대기표 (현장/모바일 통합 대기열)
CREATE TABLE IF NOT EXISTS tickets (
  id              INT AUTO_INCREMENT PRIMARY KEY,
  store_id        INT NOT NULL,
  business_day_id INT NOT NULL,
  ticket_no       INT NOT NULL,
  channel         VARCHAR(255)    NOT NULL CHECK (channel IN ('MOBILE','ONSITE')),
  customer_name   VARCHAR(255)    NOT NULL,
  phone_last4     VARCHAR(255)    NOT NULL,
  party_size      INT NOT NULL DEFAULT 1 CHECK (party_size BETWEEN 1 AND 10),
  status          VARCHAR(255)    NOT NULL DEFAULT 'WAITING' CHECK (status IN ('WAITING','CALLED','COMPLETED')),
  total_amount    INT NOT NULL DEFAULT 0,   -- 현장 결제 예정 금액(실결제 X)
  payment_status  VARCHAR(255)    NOT NULL DEFAULT 'PAY_ON_SITE' CHECK (payment_status IN ('PAY_ON_SITE','PAID')),
  created_at      DATETIME    NOT NULL DEFAULT (UTC_TIMESTAMP()),
  called_at       DATETIME,
  completed_at    DATETIME,
  UNIQUE (business_day_id, ticket_no),           -- 같은 영업일 대기번호 중복 불가
  FOREIGN KEY (store_id) REFERENCES stores(id),
  FOREIGN KEY (business_day_id) REFERENCES business_days(id),
  INDEX idx_tickets_day_status (business_day_id, status, ticket_no)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- 예약 품목 (대기표 1 : N 빵)
CREATE TABLE IF NOT EXISTS reservation_items (
  id         INT AUTO_INCREMENT PRIMARY KEY,
  ticket_id  INT NOT NULL,
  bread_id   INT NOT NULL,
  quantity   INT NOT NULL CHECK (quantity > 0),
  unit_price INT NOT NULL CHECK (unit_price >= 0),
  UNIQUE (ticket_id, bread_id),
  FOREIGN KEY (ticket_id) REFERENCES tickets(id),
  FOREIGN KEY (bread_id) REFERENCES breads(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- 동일 접수 요청의 재전송은 기존 대기표로 연결
CREATE TABLE IF NOT EXISTS reservation_requests (
  request_key VARCHAR(255) PRIMARY KEY,
  fingerprint VARCHAR(255) NOT NULL,
  ticket_id INT NOT NULL UNIQUE,
  FOREIGN KEY (ticket_id) REFERENCES tickets(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

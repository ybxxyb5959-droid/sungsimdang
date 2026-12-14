-- 빵차례(BreadTurn) DB 스키마 (SQLite)
-- 모든 업무 테이블은 store_id 를 가져 추후 다지점 확장이 가능하다.
PRAGMA foreign_keys = ON;

-- 지점
CREATE TABLE IF NOT EXISTS stores (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  code        TEXT    NOT NULL UNIQUE,          -- 예: DJ-MAIN
  name        TEXT    NOT NULL,
  address     TEXT,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);

-- 관리자(직원/운영자) 계정
CREATE TABLE IF NOT EXISTS admins (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  store_id      INTEGER NOT NULL REFERENCES stores(id),
  username      TEXT    NOT NULL UNIQUE,
  password_hash TEXT    NOT NULL,
  created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
);

-- 빵 메뉴 (지점별)
CREATE TABLE IF NOT EXISTS breads (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  store_id    INTEGER NOT NULL REFERENCES stores(id),
  name        TEXT    NOT NULL,
  description TEXT,
  price       INTEGER NOT NULL CHECK (price >= 0),
  image_url   TEXT,
  max_per_order INTEGER NOT NULL DEFAULT 5 CHECK (max_per_order > 0),
  sort_order  INTEGER NOT NULL DEFAULT 0,
  is_active   INTEGER NOT NULL DEFAULT 1,
  UNIQUE (store_id, name)
);

-- 영업일 (지점별 하루 1행). 대기번호 카운터를 여기서 관리한다.
CREATE TABLE IF NOT EXISTS business_days (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  store_id       INTEGER NOT NULL REFERENCES stores(id),
  biz_date       TEXT    NOT NULL,              -- YYYY-MM-DD (Asia/Seoul)
  status         TEXT    NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','CLOSED')),
  last_ticket_no INTEGER NOT NULL DEFAULT 0,    -- 마지막 발급 대기번호
  opened_at      TEXT    NOT NULL DEFAULT (datetime('now')),
  closed_at      TEXT,
  UNIQUE (store_id, biz_date)
);

-- 영업일별 빵 재고 (생산 누계 / 예약 누계). 잔여 = produced - reserved
CREATE TABLE IF NOT EXISTS inventory (
  business_day_id INTEGER NOT NULL REFERENCES business_days(id),
  bread_id        INTEGER NOT NULL REFERENCES breads(id),
  store_id        INTEGER NOT NULL REFERENCES stores(id),
  produced_qty    INTEGER NOT NULL DEFAULT 0 CHECK (produced_qty >= 0),
  reserved_qty    INTEGER NOT NULL DEFAULT 0 CHECK (reserved_qty >= 0),
  updated_at      TEXT    NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (business_day_id, bread_id),
  CHECK (reserved_qty <= produced_qty)          -- DB 레벨 초과예약 방지(최후 방어선)
);

-- 생산 이력 (회차별 생산수량 등록 기록)
CREATE TABLE IF NOT EXISTS production_batches (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  store_id        INTEGER NOT NULL REFERENCES stores(id),
  business_day_id INTEGER NOT NULL REFERENCES business_days(id),
  bread_id        INTEGER NOT NULL REFERENCES breads(id),
  round_no        INTEGER NOT NULL,             -- 영업일 내 빵별 회차 1,2,3...
  quantity        INTEGER NOT NULL CHECK (quantity > 0),
  created_by      TEXT,
  created_at      TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (business_day_id, bread_id, round_no)
);

-- 대기표 (현장/모바일 통합 대기열)
CREATE TABLE IF NOT EXISTS tickets (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  store_id        INTEGER NOT NULL REFERENCES stores(id),
  business_day_id INTEGER NOT NULL REFERENCES business_days(id),
  ticket_no       INTEGER NOT NULL,
  channel         TEXT    NOT NULL CHECK (channel IN ('MOBILE','ONSITE')),
  customer_name   TEXT    NOT NULL,
  phone_last4     TEXT    NOT NULL,
  party_size      INTEGER NOT NULL DEFAULT 1 CHECK (party_size BETWEEN 1 AND 10),
  status          TEXT    NOT NULL DEFAULT 'WAITING' CHECK (status IN ('WAITING','CALLED','COMPLETED')),
  total_amount    INTEGER NOT NULL DEFAULT 0,   -- 현장 결제 예정 금액(실결제 X)
  payment_status  TEXT    NOT NULL DEFAULT 'PAY_ON_SITE' CHECK (payment_status IN ('PAY_ON_SITE','PAID')),
  created_at      TEXT    NOT NULL DEFAULT (datetime('now')),
  called_at       TEXT,
  completed_at    TEXT,
  UNIQUE (business_day_id, ticket_no)           -- 같은 영업일 대기번호 중복 불가
);
CREATE INDEX IF NOT EXISTS idx_tickets_day_status ON tickets(business_day_id, status, ticket_no);

-- 예약 품목 (대기표 1 : N 빵)
CREATE TABLE IF NOT EXISTS reservation_items (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_id  INTEGER NOT NULL REFERENCES tickets(id),
  bread_id   INTEGER NOT NULL REFERENCES breads(id),
  quantity   INTEGER NOT NULL CHECK (quantity > 0),
  unit_price INTEGER NOT NULL CHECK (unit_price >= 0),
  UNIQUE (ticket_id, bread_id)
);

-- 동일 접수 요청의 재전송은 기존 대기표로 연결
CREATE TABLE IF NOT EXISTS reservation_requests (
  request_key TEXT PRIMARY KEY,
  fingerprint TEXT NOT NULL,
  ticket_id INTEGER NOT NULL UNIQUE REFERENCES tickets(id)
);

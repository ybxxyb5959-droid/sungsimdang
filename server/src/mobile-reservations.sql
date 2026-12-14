-- 설정 행이 없는 영업일은 현장 우선(OFF). 기존 업무 테이블과 데이터는 변경하지 않는다.
CREATE TABLE IF NOT EXISTS mobile_reservations (
  business_day_id INT PRIMARY KEY,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  FOREIGN KEY (business_day_id) REFERENCES business_days(id)
) ENGINE=InnoDB;

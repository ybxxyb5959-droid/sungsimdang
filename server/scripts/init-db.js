/**
 * DB 초기화 스크립트
 *   npm run db:init           # 스키마 생성 + 기본 데이터(지점, 빵 4종, 관리자, 오늘 영업일)
 *   npm run db:init -- --demo # + 1회차 데모 생산수량
 *   npm run db:reset          # DB 파일 삭제 후 재생성 (주의: 모든 데이터 삭제)
 */
import fs from 'node:fs';
import { config } from '../src/config.js';
import { openDb } from '../src/db.js';
import { seed } from '../src/seed.js';

const args = process.argv.slice(2);
if (args.includes('--reset')) {
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(config.dbPath + suffix, { force: true });
  console.log('기존 DB 삭제:', config.dbPath);
}
const db = openDb(config.dbPath);
const store = seed(db, config, { demoProduction: args.includes('--demo') || args.includes('--reset') });
const breads = db.prepare('SELECT id, name, price FROM breads WHERE store_id = ? ORDER BY sort_order').all(store.id);
console.log('DB 준비 완료:', config.dbPath);
console.log('지점:', store.code, store.name);
console.table(breads);
console.log('관리자 계정:', config.adminUsername, '(비밀번호는 .env 의 ADMIN_PASSWORD)');
db.close();

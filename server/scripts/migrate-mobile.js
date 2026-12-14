import 'dotenv/config';
import mysql from 'mysql2/promise';
import { settings, migrateMobile, reportDbError } from '../src/db.js';

try {
  const conn = await mysql.createConnection(settings());
  try {
    await migrateMobile(conn);
    console.log('모바일 예약 설정 및 취소 이력 테이블 확인 완료');
  } finally { await conn.end(); }
} catch (error) {
  reportDbError(error);
  process.exitCode = 1;
}

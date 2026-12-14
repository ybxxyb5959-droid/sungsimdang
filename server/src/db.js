import mysql from 'mysql2/promise';
import fs from 'node:fs';
import { AsyncLocalStorage } from 'node:async_hooks';

export function settings(env = process.env) {
  const { DB_HOST: host, DB_USER: user, DB_PASSWORD: password, DB_NAME: database, DB_CA: ca } = env;
  if (!host || !user || !/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(database || ''))
    throw new Error('DB_HOST, DB_USER, DB_NAME 설정을 확인하세요.');
  if (!ca && !['127.0.0.1', 'localhost', '::1'].includes(host))
    throw new Error('원격 MySQL 연결에는 DB_CA 인증서가 필요합니다.');
  return {
    host, user, password, database, port: Number(env.DB_PORT || 3306),
    ssl: ca ? { ca: fs.readFileSync(ca), rejectUnauthorized: true, verifyIdentity: true } : undefined,
    dateStrings: true, decimalNumbers: true, charset: 'utf8mb4', connectTimeout: 8000,
  };
}

export async function migrateMobile(conn) {
  const sql = fs.readFileSync(new URL('mobile-reservations.sql', import.meta.url), 'utf8');
  await conn.query(sql);
  await conn.query(`CREATE TABLE IF NOT EXISTS ticket_cancellations (
    ticket_id INT PRIMARY KEY,
    cancelled_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
    FOREIGN KEY (ticket_id) REFERENCES tickets(id)
  ) ENGINE=InnoDB`);
  await conn.query('SELECT business_day_id, enabled FROM mobile_reservations LIMIT 0');
  await conn.query('SELECT ticket_id, cancelled_at FROM ticket_cancellations LIMIT 0');
}

export async function initialize(options) {
  const { database, ...connection } = options;
  const conn = await mysql.createConnection(connection);
  try {
    const name = mysql.escapeId(database);
    await conn.query('CREATE DATABASE IF NOT EXISTS ' + name + ' CHARACTER SET utf8mb4');
    await conn.query('USE ' + name);
    const sql = fs.readFileSync(new URL('schema.sql', import.meta.url), 'utf8');
    for (const stmt of sql.split(';')) if (stmt.trim()) await conn.query(stmt);
    await migrateMobile(conn);
  } finally { await conn.end(); }
}

export function openDb(options = settings()) {
  const pool = mysql.createPool({ ...options, connectionLimit: 8, queueLimit: 100 });
  const scope = new AsyncLocalStorage();
  function prepare(sql) {
    const run = async (...args) => {
      const [result] = await (scope.getStore() || pool).execute(sql, args);
      return result;
    };
    return { run, all: run, get: async (...args) => (await run(...args))[0] };
  }

  // 한 요청의 모든 쿼리를 동일한 InnoDB 트랜잭션에 묶는다.
  async function transaction(fn) {
    if (scope.getStore()) return fn();
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const result = await scope.run(conn, fn);
      await conn.commit();
      return result;
    } catch (error) {
      try { await conn.rollback(); } catch { conn.destroy(); }
      throw error;
    } finally { conn.release(); }
  }

  // 마감, 개점, 생산, 예약, 상태 변경은 지점 행을 먼저 잠근다.
  const write = fn => (storeId, ...args) => transaction(async () => {
    await prepare('SELECT id FROM stores WHERE id = ? FOR UPDATE').get(storeId);
    return fn(storeId, ...args);
  });
  return { prepare, transaction, write, close: () => pool.end() };
}

export function reportDbError(error) {
  console.error('MySQL 연결/초기화 실패:', error.code || 'CONFIG', '엔드포인트, 3306 보안 그룹, DB 권한, 비밀번호 및 CA를 확인하세요.');
}

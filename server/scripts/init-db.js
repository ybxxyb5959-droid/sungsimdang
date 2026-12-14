import { config } from '../src/config.js';
import { settings, initialize, openDb, reportDbError } from '../src/db.js';
import { seed } from '../src/seed.js';
import fs from 'node:fs';
import mysql from 'mysql2/promise';

const tables = ['stores','admins','breads','business_days','inventory','production_batches',
  'tickets','reservation_items','reservation_requests'];

async function ensureEmpty(db) {
  for (const table of tables) {
    if (await db.prepare('SELECT 1 FROM ' + table + ' LIMIT 1').get()) {
      console.error('이미 데이터가 있습니다. 이전용으로 새 DB 이름을 선택하세요.');
      throw new Error('Nonempty target');
    }
  }
}

async function importRows(db, data) {
  await ensureEmpty(db);
  for (const table of tables) {
    const columns = (await db.prepare('SHOW COLUMNS FROM ' + table).all()).map(c => c.Field);
    const statement = db.prepare('INSERT INTO ' + table + ' (' + columns.map(c => mysql.escapeId(c)).join(',') +
      ') VALUES (' + columns.map(() => '?').join(',') + ')');
    for (const row of data[table]) await statement.run(...columns.map(c => row[c]));
    const { n } = await db.prepare('SELECT COUNT(*) n FROM ' + table).get();
    if (n !== data[table].length) throw new Error('Count mismatch');
    console.log(table, n);
  }
  const admin = await db.prepare('SELECT a.id FROM admins a JOIN stores s ON s.id=a.store_id WHERE a.username=? AND s.code=?')
    .get(config.adminUsername, config.defaultStoreCode);
  if (!admin) throw new Error('Missing administrator');
}

try {
  const options = settings();
  await initialize(options);
  const db = openDb(options);
  try {
    if (process.argv.includes('--prepare')) await ensureEmpty(db);
    else if (process.argv.includes('--import')) {
      const data = JSON.parse(fs.readFileSync(0, 'utf8'));
      await db.transaction(() => importRows(db, data));
    } else {
      await db.transaction(async () => {
        if (process.argv.includes('--fresh')) await ensureEmpty(db);
        await seed(db, config, { demoProduction: process.argv.includes('--demo') });
      });
    }
    console.log('MySQL 준비 완료');
  } finally { await db.close(); }
} catch (error) {
  reportDbError(error);
  process.exitCode = 1;
}

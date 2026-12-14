import { config } from './config.js';
import { openDb, reportDbError } from './db.js';
import { createApp } from './app.js';

let db;
try {
  db = openDb();
  const store = await db.prepare('SELECT id FROM stores WHERE code = ?').get(config.defaultStoreCode);
  if (!store) throw new Error('Missing store');
} catch (error) {
  reportDbError(error);
  await db?.close();
  process.exit(1);
}

const app = createApp(db, config);
const server = app.listen(config.port, config.host, () => {
  console.log(`[BreadTurn] API listening on ${config.host}:${config.port} (MySQL)`);
});

// PM2 재시작/종료 시 DB를 안전하게 닫는다
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    server.close(async () => {
      await db.close();
      process.exit(0);
    });
  });
}

import { config } from './config.js';
import { openDb } from './db.js';
import { createApp } from './app.js';
import { seed } from './seed.js';

const db = openDb(config.dbPath);
seed(db, config); // 최초 1회만 기본 데이터 생성 (이미 있으면 건너뜀)

const app = createApp(db, config);
const server = app.listen(config.port, config.host, () => {
  console.log(`[BreadTurn] API listening on ${config.host}:${config.port} (db: ${config.dbPath})`);
});

// PM2 재시작/종료 시 DB를 안전하게 닫는다
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    server.close(() => {
      db.close();
      process.exit(0);
    });
  });
}

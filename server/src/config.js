import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const config = {
  port: Number(process.env.PORT || 4000),
  host: process.env.HOST || '127.0.0.1', // Nginx 뒤에서만 접근 (외부 직접 접근 차단)
  dbPath: process.env.DB_PATH || path.resolve(__dirname, '../data/breadturn.db'),
  jwtSecret: process.env.JWT_SECRET || 'dev-only-secret-change-me',
  adminUsername: process.env.ADMIN_USERNAME || 'admin',
  adminPassword: process.env.ADMIN_PASSWORD || 'breadturn1234',
  defaultStoreCode: process.env.DEFAULT_STORE_CODE || 'DJ-MAIN',
  timeZone: 'Asia/Seoul',
};

if (process.env.NODE_ENV === 'production' && config.jwtSecret === 'dev-only-secret-change-me') {
  console.error('[config] JWT_SECRET 를 .env 에 반드시 설정하세요.');
  process.exit(1);
}

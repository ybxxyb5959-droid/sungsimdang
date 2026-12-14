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

if (process.env.NODE_ENV === 'production') {
  if (config.jwtSecret.length < 32 || config.jwtSecret.startsWith('change-me') ||
      !process.env.ADMIN_PASSWORD || config.adminPassword === 'breadturn1234' ||
      config.adminPassword.length < 12 || Buffer.byteLength(config.adminPassword) > 72) {
    throw new Error('운영 JWT_SECRET(32자 이상)과 관리자 비밀번호(12자 이상, 72바이트 이하)를 설정하세요.');
  }
}

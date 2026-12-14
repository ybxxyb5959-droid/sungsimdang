import jwt from 'jsonwebtoken';
import { AppError } from './errors.js';

export function signToken(admin, secret) {
  return jwt.sign({ sub: admin.id, username: admin.username, storeId: admin.store_id }, secret, { expiresIn: '12h' });
}

/** Authorization: Bearer <token> 이 유효하면 req.admin 설정, 아니면 null */
export function readAdmin(req, secret) {
  const h = req.get('authorization') || '';
  const m = h.match(/^Bearer (.+)$/);
  if (!m) return null;
  try {
    return jwt.verify(m[1], secret);
  } catch {
    return null;
  }
}

export function requireAdmin(secret) {
  return (req, _res, next) => {
    const admin = readAdmin(req, secret);
    if (!admin) return next(new AppError(401, 'UNAUTHORIZED', '관리자 로그인이 필요합니다.'));
    req.admin = admin;
    next();
  };
}

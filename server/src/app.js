import express from 'express';
import bcrypt from 'bcryptjs';
import { AppError } from './errors.js';
import { createBakeryService, onsiteCode } from './services/bakery.js';
import { readAdmin, requireAdmin, signToken } from './auth.js';
import { parse, schemas } from './validation.js';

export function createApp(db, config) {
  const svc = createBakeryService(db, config.jwtSecret);
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // Nginx 뒤에서 동작
  app.use(express.json({ limit: '50kb' }));

  const api = express.Router();

  api.get('/health', async (_req, res) => {
    await db.prepare('SELECT id FROM stores LIMIT 1').get();
    res.json({ ok: true, time: new Date().toISOString() });
  });

  // ================= 공개 API (손님) =================
  // 메뉴 + 남은 수량 + 대기 현황
  api.get('/stores/:code', async (req, res) => {
    const store = await svc.getStore(req.params.code);
    res.json(await db.transaction(() => svc.getStoreSnapshot(store.id)));
  });

  /**
   * 예약 + 대기번호 발급 — 모바일/현장 공통 API
   * - 관리자 토큰이 있으면 ONSITE(직원 현장 접수), 없으면 MOBILE
   * - 채널은 서버가 결정하므로 손님이 ONSITE 로 위조할 수 없다.
   */
  api.post('/stores/:code/reservations', async (req, res) => {
    const store = await svc.getStore(req.params.code);
    const admin = readAdmin(req, config.jwtSecret);
    if (req.get("authorization") && !admin) throw new AppError(401, "UNAUTHORIZED", "다시 로그인하세요.");
    if (admin && admin.storeId !== store.id) throw new AppError(403, 'FORBIDDEN', '다른 지점 접수 권한이 없습니다.');
    const body = parse(schemas.reservation, req.body);
    const channel = admin ? 'ONSITE' : 'MOBILE';
    if (channel === 'MOBILE' && (!body.customerName || !body.phoneLast4)) {
      throw new AppError(400, 'BAD_REQUEST', '이름과 휴대폰 뒤 4자리를 입력하세요.');
    }
    const ticket = await svc.createReservation(store.id, {
      channel,
      requestKey: body.requestKey,
      customerName: body.customerName || '현장손님',
      phoneLast4: body.phoneLast4 || '0000',
      partySize: body.partySize,
      items: body.items,
    });
    if (channel === 'ONSITE') ticket.cancelCode = onsiteCode(config.jwtSecret, store.id, ticket.id);
    res.status(201).json(ticket);
  });

  // 대기번호로 내 상태 조회
  api.get('/stores/:code/tickets/:ticketNo', async (req, res) => {
    const store = await svc.getStore(req.params.code);
    const no = parse(schemas.ticketNo, req.params.ticketNo);
    res.json(await db.transaction(() => svc.getTicketStatus(store.id, no)));
  });

  api.post('/stores/:code/tickets/:ticketNo/cancel', async (req, res) => {
    const store = await svc.getStore(req.params.code);
    const no = parse(schemas.ticketNo, req.params.ticketNo);
    const body = parse(schemas.cancellation, req.body);
    res.json(await svc.cancelReservation(store.id, no, body));
  });

  // ================= 관리자 API =================
  api.post('/admin/login', async (req, res) => {
    const { username, password } = parse(schemas.login, req.body);
    const admin = await db.prepare('SELECT * FROM admins WHERE username = ?').get(username);
    if (!admin || !bcrypt.compareSync(password, admin.password_hash)) {
      throw new AppError(401, 'INVALID_CREDENTIALS', '아이디 또는 비밀번호가 올바르지 않습니다.');
    }
    const store = await db.prepare('SELECT code, name FROM stores WHERE id = ?').get(admin.store_id);
    res.json({ token: signToken(admin, config.jwtSecret), username: admin.username, store });
  });

  const admin = express.Router();
  admin.use(requireAdmin(config.jwtSecret));

  admin.get('/me', async (req, res) => {
    const store = await db.prepare('SELECT id, code, name FROM stores WHERE id = ?').get(req.admin.storeId);
    res.json({ username: req.admin.username, store });
  });

  // 대시보드: 재고 + 대기열 한 번에 (3초 폴링용)
  admin.get('/dashboard', async (req, res) => {
    res.json(await db.transaction(async () => {
      const snap = await svc.getStoreSnapshot(req.admin.storeId);
      const { tickets } = await svc.listQueue(req.admin.storeId);
      return { ...snap, tickets };
    }));
  });

  admin.post('/tickets/:id/cancel', async (req, res) => {
    const id = parse(schemas.id, req.params.id);
    res.json(await svc.cancelOnsite(req.admin.storeId, id));
  });

  admin.patch('/tickets/:id/status', async (req, res) => {
    const id = parse(schemas.id, req.params.id);
    const { status } = parse(schemas.ticketStatus, req.body);
    res.json(await svc.updateTicketStatus(req.admin.storeId, id, status));
  });

  admin.get('/productions', async (req, res) => {
    res.json(await svc.listProductions(req.admin.storeId));
  });

  admin.post('/productions', async (req, res) => {
    const { breadId, quantity } = parse(schemas.production, req.body);
    res.status(201).json(await svc.addProduction(req.admin.storeId, breadId, quantity, req.admin.username));
  });

  admin.get('/business-days', async (req, res) => {
    res.json(await svc.listBusinessDays(req.admin.storeId));
  });

  admin.patch('/business-days/mobile', async (req, res) => {
    const { dayId, enabled } = parse(schemas.mobile, req.body);
    res.json(await svc.setMobileReservations(req.admin.storeId, dayId, enabled));
  });

  admin.post('/business-days/open', async (req, res) => {
    const { bizDate } = parse(schemas.openDay, req.body);
    res.status(201).json(await svc.openBusinessDay(req.admin.storeId, bizDate));
  });

  admin.post('/business-days/close', async (req, res) => {
    res.json(await svc.closeBusinessDay(req.admin.storeId));
  });

  admin.get('/reports/:bizDate', async (req, res) => {
    const date = parse(schemas.date, req.params.bizDate);
    res.json(await db.transaction(() => svc.getDailyReport(req.admin.storeId, date)));
  });

  api.use('/admin', admin);
  api.use((_req, _res, next) => next(new AppError(404, 'NOT_FOUND', 'API 경로가 없습니다.')));
  app.use('/api', api);

  // 공통 에러 처리
  app.use((err, _req, res, _next) => {
    if (err instanceof AppError) {
      return res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
    }
    if (err?.type === 'entity.parse.failed') {
      return res.status(400).json({ error: { code: 'BAD_REQUEST', message: 'JSON 형식이 올바르지 않습니다.' } });
    }
    if (['ER_DUP_ENTRY', 'ER_CHECK_CONSTRAINT_VIOLATED'].includes(err?.code)) {
      return res.status(409).json({ error: { code: 'CONFLICT', message: '데이터 제약 조건에 위배되어 처리되지 않았습니다.' } });
    }
    if (['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT', 'ECONNREFUSED', 'ETIMEDOUT'].includes(err?.code)) {
      return res.status(503).json({ error: { code: 'BUSY', message: '요청이 많습니다. 잠시 후 다시 시도하세요.' } });
    }
    console.error('API error', err.code || err.name);
    res.status(500).json({ error: { code: 'INTERNAL', message: '서버 오류가 발생했습니다.' } });
  });

  return app;
}

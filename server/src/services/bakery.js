/**
 * 빵차례 핵심 비즈니스 로직.
 * - 모든 쓰기 작업은 InnoDB 트랜잭션으로 원자적으로 처리한다.
 * - 라우터(HTTP)와 분리해 두어 테스트/재사용이 쉽다.
 */
import { badRequest, conflict, notFound } from '../errors.js';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { todaySeoul } from '../time.js';

export const TICKET_FLOW = { WAITING: 'CALLED', CALLED: 'COMPLETED' };

// 접수 직원에게만 전달한다. 공개 대기번호 조회에는 포함하지 않는다.
export function onsiteCode(secret, storeId, ticketId) {
  return createHmac('sha256', secret).update(`onsite-cancel:${storeId}:${ticketId}`)
    .digest('hex').slice(0, 10).toUpperCase();
}

export function createBakeryService(db, secret) {
  // ---------- 조회 헬퍼 ----------
  // 기존 상태 제약과 원래 접수 내역은 보존하고, 조회 시 취소 기록을 우선한다.
  const ticketRows = `(
    SELECT t.id, t.store_id, t.business_day_id, t.ticket_no, t.channel, t.customer_name,
           t.phone_last4, t.party_size, t.created_at, t.called_at, t.completed_at,
           IF(c.ticket_id IS NULL, t.status, 'CANCELLED') AS status,
           IF(c.ticket_id IS NULL, t.total_amount, 0) AS total_amount,
           IF(c.ticket_id IS NULL, t.payment_status, 'CANCELLED') AS payment_status
    FROM tickets t LEFT JOIN ticket_cancellations c ON c.ticket_id = t.id
  ) AS effective_tickets`;
  const q = {
    storeByCode: db.prepare('SELECT * FROM stores WHERE code = ?'),
    storeById: db.prepare('SELECT * FROM stores WHERE id = ?'),
    openDay: db.prepare(`
      SELECT d.*, COALESCE(m.enabled, 0) AS mobile_enabled
      FROM business_days d LEFT JOIN mobile_reservations m ON m.business_day_id = d.id
      WHERE d.store_id = ? AND d.status = 'OPEN' ORDER BY d.id DESC LIMIT 1`),
    latestDay: db.prepare('SELECT * FROM business_days WHERE store_id = ? ORDER BY biz_date DESC, id DESC LIMIT 1'),
    dayByDate: db.prepare('SELECT * FROM business_days WHERE store_id = ? AND biz_date = ?'),
    days: db.prepare(`
      SELECT d.*, (SELECT COUNT(*) FROM tickets t WHERE t.business_day_id = d.id) AS ticket_count
      FROM business_days d WHERE d.store_id = ? ORDER BY d.biz_date DESC, d.id DESC`),
    activeBreads: db.prepare('SELECT * FROM breads WHERE store_id = ? AND is_active = 1 ORDER BY sort_order, id'),
    breadsWithStock: db.prepare(`
      SELECT b.id, b.name, b.description, b.price, b.image_url AS imageUrl, b.max_per_order AS maxPerOrder,
             COALESCE(i.produced_qty, 0) AS produced, COALESCE(i.reserved_qty, 0) AS reserved,
             COALESCE(i.produced_qty - i.reserved_qty, 0) AS remaining,
             (SELECT COUNT(*) FROM production_batches p WHERE p.business_day_id = ? AND p.bread_id = b.id) AS rounds
      FROM breads b
      LEFT JOIN inventory i ON i.bread_id = b.id AND i.business_day_id = ?
      WHERE b.store_id = ? AND b.is_active = 1
      ORDER BY b.sort_order, b.id`),
    stockTotals: db.prepare(`
      SELECT COALESCE(SUM(produced_qty), 0) AS produced,
             COALESCE(SUM(reserved_qty), 0) AS consumed
      FROM inventory WHERE business_day_id = ?`),
    queueStats: db.prepare(`
      SELECT
        SUM(CASE WHEN status = 'WAITING' THEN 1 ELSE 0 END) AS waiting,
        SUM(CASE WHEN status = 'CALLED' THEN 1 ELSE 0 END) AS called,
        SUM(CASE WHEN status = 'COMPLETED' THEN 1 ELSE 0 END) AS completed,
        COUNT(*) AS total
      FROM ${ticketRows} WHERE business_day_id = ?`),
    currentCalled: db.prepare(`
      SELECT ticket_no FROM ${ticketRows} WHERE business_day_id = ? AND status = 'CALLED'
      ORDER BY called_at DESC, ticket_no DESC LIMIT 1`),
    tickets: db.prepare(`SELECT * FROM ${ticketRows} WHERE business_day_id = ? ORDER BY ticket_no`),
    ticketByNo: db.prepare(`SELECT * FROM ${ticketRows} WHERE business_day_id = ? AND ticket_no = ?`),
    ticketById: db.prepare(`SELECT * FROM ${ticketRows} WHERE id = ? AND store_id = ?`),
    itemsByDay: db.prepare(`
      SELECT r.ticket_id, r.bread_id AS breadId, b.name, r.quantity, r.unit_price AS unitPrice
      FROM reservation_items r JOIN breads b ON b.id = r.bread_id
      JOIN tickets t ON t.id = r.ticket_id
      WHERE t.business_day_id = ? ORDER BY r.id`),
    itemsByTicket: db.prepare(`
      SELECT r.bread_id AS breadId, b.name, r.quantity, r.unit_price AS unitPrice
      FROM reservation_items r JOIN breads b ON b.id = r.bread_id WHERE r.ticket_id = ? ORDER BY r.id`),
    waitingAhead: db.prepare(`
      SELECT COUNT(*) AS n FROM ${ticketRows} WHERE business_day_id = ? AND status = 'WAITING' AND ticket_no < ?`),
    productions: db.prepare(`
      SELECT p.id, p.bread_id AS breadId, b.name AS breadName, p.round_no AS roundNo, p.quantity,
             p.created_by AS createdBy, p.created_at AS createdAt
      FROM production_batches p JOIN breads b ON b.id = p.bread_id
      WHERE p.business_day_id = ? ORDER BY p.id DESC`),
  };

  // ---------- 쓰기 문장 ----------
  const w = {
    insertDay: db.prepare("INSERT INTO business_days (store_id, biz_date, status) VALUES (?, ?, 'OPEN')"),
    closeDay: db.prepare("UPDATE business_days SET status = 'CLOSED', closed_at = UTC_TIMESTAMP() WHERE id = ? AND status = 'OPEN'"),
    initInventory: db.prepare(`
      INSERT IGNORE INTO inventory (business_day_id, bread_id, store_id) VALUES (?, ?, ?)`),
    nextRound: db.prepare(`
      SELECT COALESCE(MAX(round_no), 0) + 1 AS r FROM production_batches WHERE business_day_id = ? AND bread_id = ?`),
    insertBatch: db.prepare(`
      INSERT INTO production_batches (store_id, business_day_id, bread_id, round_no, quantity, created_by)
      VALUES (?, ?, ?, ?, ?, ?)`),
    addProduced: db.prepare(`
      UPDATE inventory SET produced_qty = produced_qty + ?, updated_at = UTC_TIMESTAMP()
      WHERE business_day_id = ? AND bread_id = ?`),
    // 핵심: "잔여 >= 요청수량" 일 때만 차감되는 조건부 UPDATE (Check-and-Set)
    reserveStock: db.prepare(`
      UPDATE inventory SET reserved_qty = reserved_qty + ?, updated_at = UTC_TIMESTAMP()
      WHERE business_day_id = ? AND bread_id = ? AND produced_qty - reserved_qty >= ?`),
    // 영업일별 대기번호 순차 발급 (OPEN 상태일 때만)
    nextTicketNo: db.prepare(`
      UPDATE business_days SET last_ticket_no = last_ticket_no + 1
      WHERE id = ? AND status = 'OPEN'`),
    insertTicket: db.prepare(`
      INSERT INTO tickets (store_id, business_day_id, ticket_no, channel, customer_name, phone_last4, party_size, total_amount)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`),
    insertItem: db.prepare(`
      INSERT INTO reservation_items (ticket_id, bread_id, quantity, unit_price) VALUES (?, ?, ?, ?)`),
    toCalled: db.prepare(`
      UPDATE tickets SET status = 'CALLED', called_at = UTC_TIMESTAMP() WHERE id = ? AND status = 'WAITING'`),
    toCompleted: db.prepare(`
      UPDATE tickets SET status = 'COMPLETED', payment_status = 'PAID', completed_at = UTC_TIMESTAMP()
      WHERE id = ? AND status = 'CALLED'`),
  };

  // ---------- 지점 / 영업일 ----------
  async function getStore(code) {
    const store = await q.storeByCode.get(code);
    if (!store) throw notFound('존재하지 않는 지점입니다.');
    return store;
  }

  async function requireOpenDay(storeId) {
    const day = await q.openDay.get(storeId);
    if (!day) throw conflict('BUSINESS_CLOSED', '영업 중이 아닙니다. (영업 마감 또는 영업 시작 전)');
    return day;
  }

  /** 현재 화면에 보여줄 영업일: 영업 중인 날, 없으면 가장 최근 영업일 */
  async function currentDay(storeId) {
    return await q.openDay.get(storeId) || await q.latestDay.get(storeId) || null;
  }

  const openBusinessDay = db.write(async (storeId, bizDate) => {
    const date = bizDate || todaySeoul();
    if (await q.openDay.get(storeId)) throw conflict('ALREADY_OPEN', '이미 영업 중인 영업일이 있습니다. 먼저 마감하세요.');
    if (await q.dayByDate.get(storeId, date)) throw conflict('DAY_EXISTS', `${date} 영업일은 이미 존재합니다. (마감된 날은 다시 열 수 없음)`);
    const latest = await q.latestDay.get(storeId);
    if (latest && latest.biz_date > date) throw badRequest('이전 날짜로 영업일을 열 수 없습니다.');
    const { insertId } = await w.insertDay.run(storeId, date);
    for (const b of await q.activeBreads.all(storeId)) await w.initInventory.run(insertId, b.id, storeId);
    return await db.prepare('SELECT * FROM business_days WHERE id = ?').get(insertId);
  });

  // 예약과 같은 지점 잠금을 사용한다. 이전 영업일 화면의 지연 요청도 거부한다.
  const setMobileReservations = db.write(async (storeId, dayId, enabled) => {
    const day = await requireOpenDay(storeId);
    if (day.id !== dayId) throw conflict('DAY_CHANGED', '영업일이 변경되었습니다. 다시 확인하세요.');
    await db.prepare(`INSERT INTO mobile_reservations (business_day_id, enabled) VALUES (?, ?)
      ON DUPLICATE KEY UPDATE enabled = ?`).run(day.id, enabled, enabled);
    return { dayId, enabled };
  });

  const closeBusinessDay = db.write(async (storeId) => {
    const day = await requireOpenDay(storeId);
    await w.closeDay.run(day.id);
    return await db.prepare('SELECT * FROM business_days WHERE id = ?').get(day.id);
  });

  // ---------- 메뉴 / 재고 ----------
  async function getBreads(storeId, day) {
    const dayId = day ? day.id : -1;
    return (await q.breadsWithStock.all(dayId, dayId, storeId)).map((b) => ({ ...b, soldOut: b.remaining <= 0 }));
  }

  async function getQueueSummary(day) {
    if (!day) return { waiting: 0, called: 0, completed: 0, total: 0, currentCalledNo: null, lastTicketNo: 0 };
    const s = await q.queueStats.get(day.id);
    const cur = await q.currentCalled.get(day.id);
    return {
      waiting: s.waiting || 0,
      called: s.called || 0,
      completed: s.completed || 0,
      total: s.total || 0,
      currentCalledNo: cur ? cur.ticket_no : null,
      lastTicketNo: day.last_ticket_no,
    };
  }

  async function stockPolicy(day) {
    // 수령 완료도 이미 예약한 수량에 포함된다. 비율 표시의 반올림은 승인에 사용하지 않는다.
    const { produced, consumed } = await q.stockTotals.get(day?.id ?? -1);
    const mobileQuota = Math.max(0, Math.floor(produced * 4 / 5) - consumed);
    const reason = !produced ? 'NO_PRODUCTION'
      : consumed * 5 >= produced * 4 ? 'LIMIT_REACHED'
      : !mobileQuota ? 'NO_WHOLE_UNIT' : null;
    return {
      produced, remaining: produced - consumed, mobileQuota, reason,
      depletionRate: produced ? consumed * 100 / produced : null,
    };
  }

  async function getStoreSnapshot(storeId) {
    const store = await q.storeById.get(storeId);
    const day = await currentDay(storeId);
    return {
      store: { id: store.id, code: store.code, name: store.name, address: store.address },
      mobileEnabled: day?.mobile_enabled === 1,
      stockPolicy: await stockPolicy(day),
      day: day ? { id: day.id, bizDate: day.biz_date, status: day.status, openedAt: day.opened_at, closedAt: day.closed_at } : null,
      breads: await getBreads(storeId, day),
      queue: await getQueueSummary(day),
    };
  }

  const addProduction = db.write(async (storeId, breadId, quantity, createdBy) => {
    const day = await requireOpenDay(storeId);
    const bread = await db.prepare('SELECT * FROM breads WHERE id = ? AND store_id = ? AND is_active = 1').get(breadId, storeId);
    if (!bread) throw notFound('해당 지점에 없는 빵입니다.');
    await w.initInventory.run(day.id, breadId, storeId); // 영업 중 신메뉴 대비
    const { r: roundNo } = await w.nextRound.get(day.id, breadId);
    await w.insertBatch.run(storeId, day.id, breadId, roundNo, quantity, createdBy || null);
    await w.addProduced.run(quantity, day.id, breadId);
    return { breadId, breadName: bread.name, roundNo, quantity };
  });

  // ---------- 예약 + 대기번호 발급 (핵심 트랜잭션) ----------
  /**
   * 재고 확인 → 차감 → 대기번호 생성 → 예약 저장 을 하나의 트랜잭션으로 처리.
   * 하나라도 실패하면 throw → 전체 ROLLBACK (부분 예약 없음).
   */
  const createReservation = db.write(async (storeId, input) => {
    const day = await requireOpenDay(storeId);

    if (input.channel === 'MOBILE' && day.mobile_enabled !== 1) {
      throw conflict('MOBILE_DISABLED', '현재 현장 고객 우선 접수 중입니다. 모바일 예약은 우선 접수 종료 후 시작됩니다.');
    }

    const key = input.requestKey;
    const fingerprint = key && createHash('sha256').update(JSON.stringify([storeId, day.id, input])).digest('hex');
    if (key) {
      const prev = await db.prepare('SELECT * FROM reservation_requests WHERE request_key = ?').get(key);
      if (prev) {
        if (prev.fingerprint !== fingerprint) throw conflict('REQUEST_CONFLICT', '이전에 사용한 요청 번호입니다.');
        const t = await q.ticketById.get(prev.ticket_id, storeId);
        return { ...(await getTicketStatus(storeId, t.ticket_no)), id: t.id, customerName: t.customer_name };
      }
    }

    // 지점 행을 잠근 뒤 동일한 연결에서 확인한다. 이미 처리한 요청은 위에서 반환한다.
    const policy = input.channel === 'MOBILE' ? await stockPolicy(day) : null;
    if (policy?.reason) {
      throw conflict('MOBILE_STOCK_LIMIT', '현장 고객의 구매 기회 보장을 위해 모바일 예약이 일시 제한되었습니다. 추가 생산 후 재개됩니다.');
    }

    // 같은 빵이 여러 번 들어오면 합산
    const merged = new Map();
    for (const it of input.items) merged.set(it.breadId, (merged.get(it.breadId) || 0) + it.quantity);

    const breads = new Map((await q.activeBreads.all(storeId)).map((b) => [b.id, b]));
    let total = 0;
    const lines = [];
    for (const [breadId, quantity] of merged) {
      const bread = breads.get(breadId);
      if (!bread) throw badRequest(`존재하지 않는 빵입니다. (id=${breadId})`);
      if (quantity > bread.max_per_order) throw badRequest(`${bread.name}은(는) 1인 최대 ${bread.max_per_order}개까지 예약할 수 있습니다.`);
      const res = await w.reserveStock.run(quantity, day.id, breadId, quantity);
      if (res.affectedRows === 0) {
        const inv = await db.prepare('SELECT produced_qty - reserved_qty AS remaining FROM inventory WHERE business_day_id = ? AND bread_id = ?').get(day.id, breadId);
        const remaining = inv ? inv.remaining : 0;
        throw conflict(remaining <= 0 ? 'SOLD_OUT' : 'INSUFFICIENT_STOCK',
          remaining <= 0 ? `${bread.name}이(가) 품절되었습니다.` : `${bread.name} 남은 수량(${remaining}개)이 부족합니다.`,
          { breadId, remaining });
      }
      total += bread.price * quantity;
      lines.push({ breadId, name: bread.name, quantity, unitPrice: bread.price });
    }

    // 개별 품목 오류를 우선 반환하고 한도 초과 시 모든 품목 차감을 롤백한다.
    if (policy && lines.reduce((sum, line) => sum + line.quantity, 0) > policy.mobileQuota) {
      throw conflict('MOBILE_QUOTA_EXCEEDED', `현재 모바일로 총 ${policy.mobileQuota}개까지 예약할 수 있습니다.`);
    }
    const row = await w.nextTicketNo.run(day.id);
    if (!row.affectedRows) throw conflict('BUSINESS_CLOSED', '영업이 마감되었습니다.');
    const ticketNo = day.last_ticket_no + 1;

    const { insertId: ticketId } = await w.insertTicket.run(
      storeId, day.id, ticketNo, input.channel, input.customerName, input.phoneLast4, input.partySize || 1, total,
    );
    for (const l of lines) await w.insertItem.run(ticketId, l.breadId, l.quantity, l.unitPrice);

    if (key) await db.prepare('INSERT INTO reservation_requests (request_key, fingerprint, ticket_id) VALUES (?, ?, ?)')
      .run(key, fingerprint, ticketId);
    const ahead = (await q.waitingAhead.get(day.id, ticketNo)).n;
    return {
      id: Number(ticketId), ticketNo, channel: input.channel, status: 'WAITING',
      bizDate: day.biz_date, customerName: input.customerName, items: lines,
      totalAmount: total, paymentStatus: 'PAY_ON_SITE', waitingAhead: ahead,
    };
  });

  // ---------- 대기열 ----------
  async function listQueue(storeId) {
    const day = await currentDay(storeId);
    if (!day) return { day: null, tickets: [] };
    return { day: { id: day.id, bizDate: day.biz_date, status: day.status }, tickets: await ticketsWithItems(day.id) };
  }

  async function ticketsWithItems(dayId) {
    const items = await q.itemsByDay.all(dayId);
    const byTicket = new Map();
    for (const it of items) {
      if (!byTicket.has(it.ticket_id)) byTicket.set(it.ticket_id, []);
      byTicket.get(it.ticket_id).push({ breadId: it.breadId, name: it.name, quantity: it.quantity, unitPrice: it.unitPrice });
    }
    return (await q.tickets.all(dayId)).map((t) => ({ ...formatTicket(t), items: byTicket.get(t.id) || [] }));
  }

  const cancelReservation = db.write(async (storeId, ticketNo, { bizDate, requestKey, code }) => {
    const day = await requireOpenDay(storeId);
    if (day.biz_date !== bizDate) throw conflict('DAY_CHANGED', '영업일이 변경되었습니다.');
    const ticket = await q.ticketByNo.get(day.id, ticketNo);
    const owned = ticket?.channel === 'ONSITE'
      ? Boolean(code && secret && timingSafeEqual(Buffer.from(code), Buffer.from(onsiteCode(secret, storeId, ticket.id))))
      : ticket && requestKey && await db.prepare(
      'SELECT 1 FROM reservation_requests WHERE request_key = ? AND ticket_id = ?'
    ).get(requestKey, ticket.id);
    if (!owned) throw notFound('예약 정보를 확인할 수 없습니다. 취소 코드를 확인하거나 직원에게 문의하세요.');
    return cancelAndRestore(storeId, day, ticket);
  });

  const cancelOnsite = db.write(async (storeId, ticketId) => {
    const day = await requireOpenDay(storeId);
    const ticket = await q.ticketById.get(ticketId, storeId);
    if (ticket?.channel !== 'ONSITE' || ticket.business_day_id !== day.id) {
      throw notFound('현재 영업일의 현장 예약이 아닙니다.');
    }
    return cancelAndRestore(storeId, day, ticket);
  });

  async function cancelAndRestore(storeId, day, ticket) {
    const ticketNo = ticket.ticket_no;
    if (ticket.status === 'CANCELLED') return getTicketStatus(storeId, ticketNo);
    if (!['WAITING', 'CALLED'].includes(ticket.status)) {
      throw conflict('INVALID_TRANSITION', '수령 완료된 예약은 취소할 수 없습니다.');
    }
    await db.prepare('INSERT INTO ticket_cancellations (ticket_id) VALUES (?)').run(ticket.id);
    for (const { breadId, quantity } of await q.itemsByTicket.all(ticket.id)) {
      const result = await db.prepare(`UPDATE inventory SET reserved_qty = reserved_qty - ?, updated_at = UTC_TIMESTAMP()
        WHERE business_day_id = ? AND bread_id = ? AND reserved_qty >= ?`).run(quantity, day.id, breadId, quantity);
      if (!result.affectedRows) throw conflict('STOCK_MISMATCH', '재고 확인이 필요합니다. 직원에게 문의하세요.');
    }
    return getTicketStatus(storeId, ticketNo);
  }

  const updateTicketStatus = db.write(async (storeId, ticketId, nextStatus) => {
    const t = await q.ticketById.get(ticketId, storeId);
    if (!t) throw notFound('대기표를 찾을 수 없습니다.');
    const day = await db.prepare('SELECT * FROM business_days WHERE id = ?').get(t.business_day_id);
    if (day.status !== 'OPEN') throw conflict('BUSINESS_CLOSED', '마감된 영업일의 대기표는 변경할 수 없습니다.');
    if (TICKET_FLOW[t.status] !== nextStatus) {
      throw conflict('INVALID_TRANSITION', `상태를 ${t.status} → ${nextStatus} 로 바꿀 수 없습니다. (대기 → 호출 → 수령완료 순서)`);
    }
    // 조건부 UPDATE: 다른 직원이 먼저 바꿨다면 changes = 0
    const res = nextStatus === 'CALLED' ? await w.toCalled.run(ticketId) : await w.toCompleted.run(ticketId);
    if (res.affectedRows === 0) throw conflict('INVALID_TRANSITION', '이미 다른 직원이 상태를 변경했습니다.');
    return formatTicket(await q.ticketById.get(ticketId, storeId));
  });

  /** 손님: 대기번호로 상태 조회 (개인정보는 마스킹) */
  async function getTicketStatus(storeId, ticketNo) {
    const day = await currentDay(storeId);
    if (!day) throw notFound('영업일 정보가 없습니다.');
    const t = await q.ticketByNo.get(day.id, ticketNo);
    if (!t) throw notFound(`오늘(${day.biz_date}) 발급된 ${ticketNo}번 대기표가 없습니다.`);
    const ahead = t.status === 'WAITING' ? (await q.waitingAhead.get(day.id, ticketNo)).n : 0;
    return {
      ticketNo: t.ticket_no,
      bizDate: day.biz_date,
      dayStatus: day.status,
      status: t.status,
      channel: t.channel,
      customerName: maskName(t.customer_name),
      waitingAhead: ahead,
      totalAmount: t.total_amount,
      paymentStatus: t.payment_status,
      items: await q.itemsByTicket.all(t.id),
      createdAt: t.created_at,
      calledAt: t.called_at,
      completedAt: t.completed_at,
      queue: await getQueueSummary(day),
    };
  }

  // ---------- 영업 내역 ----------
  async function listBusinessDays(storeId) {
    return (await q.days.all(storeId)).map((d) => ({
      id: d.id, bizDate: d.biz_date, status: d.status, lastTicketNo: d.last_ticket_no,
      ticketCount: d.ticket_count, openedAt: d.opened_at, closedAt: d.closed_at,
    }));
  }

  async function getDailyReport(storeId, bizDate) {
    const day = await q.dayByDate.get(storeId, bizDate);
    if (!day) throw notFound(`${bizDate} 영업일 기록이 없습니다.`);
    const breads = await db.prepare(`
      SELECT b.id AS breadId, b.name, b.price,
             i.produced_qty AS produced, i.reserved_qty AS reserved, i.produced_qty - i.reserved_qty AS remaining,
             COALESCE((SELECT SUM(r.quantity) FROM reservation_items r JOIN tickets t ON t.id = r.ticket_id
                       WHERE t.business_day_id = i.business_day_id AND r.bread_id = b.id AND t.status = 'COMPLETED'), 0) AS pickedUp,
             (SELECT COUNT(*) FROM production_batches p WHERE p.business_day_id = i.business_day_id AND p.bread_id = b.id) AS rounds
      FROM inventory i JOIN breads b ON b.id = i.bread_id
      WHERE i.business_day_id = ? ORDER BY b.sort_order, b.id`).all(day.id);
    const tickets = await ticketsWithItems(day.id);
    const sum = (arr, k) => arr.reduce((a, x) => a + x[k], 0);
    return {
      day: { id: day.id, bizDate: day.biz_date, status: day.status, openedAt: day.opened_at, closedAt: day.closed_at },
      breads,
      tickets,
      productions: await q.productions.all(day.id),
      totals: {
        produced: sum(breads, 'produced'),
        reserved: sum(breads, 'reserved'),
        remaining: sum(breads, 'remaining'),
        tickets: tickets.length,
        mobile: tickets.filter((t) => t.channel === 'MOBILE').length,
        onsite: tickets.filter((t) => t.channel === 'ONSITE').length,
        completed: tickets.filter((t) => t.status === 'COMPLETED').length,
        cancelled: tickets.filter((t) => t.status === 'CANCELLED').length,
        notPickedUp: tickets.filter((t) => t.status === 'WAITING' || t.status === 'CALLED').length,
        expectedSales: sum(tickets, 'totalAmount'),
        paidSales: tickets.filter((t) => t.paymentStatus === 'PAID').reduce((a, t) => a + t.totalAmount, 0),
      },
    };
  }

  async function listProductions(storeId) {
    const day = await currentDay(storeId);
    return day ? await q.productions.all(day.id) : [];
  }

  return {
    getStore, currentDay, requireOpenDay, openBusinessDay, closeBusinessDay, setMobileReservations,
    getStoreSnapshot, addProduction, listProductions, createReservation,
    listQueue, cancelReservation, cancelOnsite, updateTicketStatus, getTicketStatus, listBusinessDays, getDailyReport,
  };
}

function formatTicket(t) {
  return {
    id: t.id, ticketNo: t.ticket_no, channel: t.channel, customerName: t.customer_name,
    phoneLast4: t.phone_last4, partySize: t.party_size, status: t.status,
    totalAmount: t.total_amount, paymentStatus: t.payment_status,
    createdAt: t.created_at, calledAt: t.called_at, completedAt: t.completed_at,
  };
}

function maskName(name) {
  if (!name || name.length <= 1) return name;
  if (name.length === 2) return name[0] + '*';
  return name[0] + '*'.repeat(name.length - 2) + name[name.length - 1];
}

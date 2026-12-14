import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import mysql from 'mysql2/promise';
import request from 'supertest';
import { openDb, initialize, migrateMobile, settings } from '../src/db.js';
import { createApp } from '../src/app.js';
import { seed } from '../src/seed.js';
import { createBakeryService } from '../src/services/bakery.js';

const options = settings({
  DB_HOST: '127.0.0.1', DB_PORT: process.env.TEST_DB_PORT, DB_USER: process.env.TEST_DB_USER || 'root',
  DB_PASSWORD: process.env.TEST_DB_PASSWORD, DB_NAME: 'breadturn_test_' + randomBytes(8).toString('hex'),
});
const config = {
  jwtSecret: 'test-secret',
  adminUsername: 'admin',
  adminPassword: 'pw1234',
  defaultStoreCode: 'DJ-MAIN',
};
const S = '/api/stores/DJ-MAIN';

let db, app, token, breads;

async function login() {
  const r = await request(app).post('/api/admin/login').send({ username: 'admin', password: 'pw1234' });
  assert.equal(r.status, 200);
  return r.body.token;
}
const auth = () => ({ Authorization: `Bearer ${token}` });
const produce = (breadId, quantity) =>
  request(app).post('/api/admin/productions').set(auth()).send({ breadId, quantity });
const mobileReserve = (items, name = '김손님') =>
  request(app).post(`${S}/reservations`).send({ customerName: name, phoneLast4: '1234', items });
const onsiteReserve = (items) => request(app).post(`${S}/reservations`).set(auth()).send({ items });
const stockOf = async (breadId) => (await request(app).get(S)).body.breads.find((b) => b.id === breadId);

const mobilePath = '/api/admin/business-days/mobile';
const snapshot = async () => (await request(app).get(S).expect(200)).body;
const setMobile = (dayId, enabled) => request(app).patch(mobilePath).set(auth()).send({ dayId, enabled });

before(async () => {
  await initialize(options);
  db = openDb(options);
  await seed(db, config);
  app = createApp(db, config);
  token = await login();
  const initial = await snapshot();
  breads = initial.breads;
  assert.equal(initial.mobileEnabled, false);
  await setMobile(initial.day.id, true).expect(200);
});
after(async () => {
  await db.close();
  const conn = await mysql.createConnection(options);
  try { await conn.query('DROP DATABASE ' + mysql.escapeId(options.database)); }
  finally { await conn.end(); }
});

describe('기본 동작', () => {
  test('빵 4종, 생산 전에는 모두 품절', () => {
    assert.equal(breads.length, 4);
    assert.ok(breads.every((b) => b.remaining === 0 && b.soldOut));
  });

  test('생산수량 등록 → 남은 수량 표시, 회차 증가', async () => {
    const r1 = await produce(breads[0].id, 10);
    assert.equal(r1.status, 201);
    assert.equal(r1.body.roundNo, 1);
    const r2 = await produce(breads[0].id, 5);
    assert.equal(r2.body.roundNo, 2);
    const s = await stockOf(breads[0].id);
    assert.equal(s.produced, 15);
    assert.equal(s.remaining, 15);
    assert.equal(s.soldOut, false);
  });

  test('관리자 API는 인증 필요', async () => {
    const r = await request(app).post('/api/admin/productions').send({ breadId: breads[0].id, quantity: 3 });
    assert.equal(r.status, 401);
    const bad = await request(app).post('/api/admin/login').send({ username: 'admin', password: 'wrong' });
    assert.equal(bad.status, 401);
  });

  test('서버 측 입력값 검증', async () => {
    const r1 = await mobileReserve([]);
    assert.equal(r1.status, 400);
    const r2 = await request(app).post(`${S}/reservations`).send({ customerName: 'a', phoneLast4: '12ab', items: [{ breadId: breads[0].id, quantity: 1 }] });
    assert.equal(r2.status, 400);
    const r3 = await produce(breads[0].id, -5);
    assert.equal(r3.status, 400);
    const r4 = await mobileReserve([{ breadId: breads[0].id, quantity: 99 }]);
    assert.equal(r4.status, 400);
  });
});

describe('시험 요구 테스트', () => {
  test('1) 마지막 재고 1개에 동시에 두 건 예약 → 1건만 성공', async () => {
    const b = breads[1];
    await produce(b.id, 1);
    const [a, c] = await Promise.all([
      mobileReserve([{ breadId: b.id, quantity: 1 }], '동시A'),
      onsiteReserve([{ breadId: b.id, quantity: 1 }]),
    ]);
    const statuses = [a.status, c.status].sort();
    assert.deepEqual(statuses, [201, 409]);
    const fail = a.status === 409 ? a : c;
    assert.equal(fail.body.error.code, 'SOLD_OUT');
    const s = await stockOf(b.id);
    assert.equal(s.remaining, 0);
    assert.equal(s.soldOut, true);
  });

  test('1-b) 별도 DB 연결 2개(다중 프로세스 가정)에서도 초과 예약 불가', async () => {
    const db2 = openDb(options);
    const svc1 = createBakeryService(db);
    const svc2 = createBakeryService(db2);
    const storeId = (await svc1.getStore('DJ-MAIN')).id;
    const b = breads[2];
    await svc1.addProduction(storeId, b.id, 1, 't');
    const input = { channel: 'MOBILE', customerName: 'X', phoneLast4: '0000', items: [{ breadId: b.id, quantity: 1 }] };
    const results = await Promise.all([svc1, svc2].map(async (s) => {
      try { return (await s.createReservation(storeId, input)).ticketNo; } catch (e) { return e.code; }
    })).finally(() => db2.close());
    assert.equal(results.filter((r) => typeof r === 'number').length, 1);
    assert.ok(results.includes('SOLD_OUT'));
  });

  test('2) 현장·모바일 대기번호는 하나의 순번으로 중복 없이 발급', async () => {
    const b = breads[0];
    const reqs = [];
    for (let i = 0; i < 10; i++) {
      reqs.push(i % 2 ? onsiteReserve([{ breadId: b.id, quantity: 1 }]) : mobileReserve([{ breadId: b.id, quantity: 1 }], `손님${i}`));
    }
    const res = await Promise.all(reqs);
    assert.ok(res.every((r) => r.status === 201));
    const nos = res.map((r) => r.body.ticketNo);
    assert.equal(new Set(nos).size, nos.length, '중복 번호 없음');
    const channels = new Set(res.map((r) => r.body.channel));
    assert.deepEqual([...channels].sort(), ['MOBILE', 'ONSITE']);
    const dash = await request(app).get('/api/admin/dashboard').set(auth());
    const all = dash.body.tickets.map((t) => t.ticketNo);
    assert.deepEqual(all, [...all].sort((x, y) => x - y), '번호순 정렬');
    assert.deepEqual(all, Array.from({ length: all.length }, (_, i) => i + 1), '1부터 빈틈없이 순차');
  });

  test('3) 여러 빵 중 하나라도 재고 부족 → 전체 롤백', async () => {
    const ok = breads[0];
    const short = breads[3];
    await produce(short.id, 2);
    const beforeOk = await stockOf(ok.id);
    const beforeDash = await request(app).get('/api/admin/dashboard').set(auth());
    const r = await mobileReserve([{ breadId: ok.id, quantity: 2 }, { breadId: short.id, quantity: 2 }, { breadId: short.id, quantity: 1 }]);
    // 같은 빵 중복 입력은 합산(3개) → 1인 최대 2개 초과로 400
    assert.equal(r.status, 400);
    // short 재고 2개 중 1개를 먼저 소진
    assert.equal((await mobileReserve([{ breadId: short.id, quantity: 1 }])).status, 201);
    const before2 = await stockOf(ok.id);
    const r2 = await mobileReserve([{ breadId: ok.id, quantity: 2 }, { breadId: short.id, quantity: 2 }]);
    assert.equal(r2.status, 409);
    assert.equal(r2.body.error.code, 'INSUFFICIENT_STOCK');
    const after = await stockOf(ok.id);
    assert.equal(after.remaining, before2.remaining, '앞서 차감된 빵도 원복');
    assert.equal(beforeOk.remaining, before2.remaining);
    const afterDash = await request(app).get('/api/admin/dashboard').set(auth());
    assert.equal(afterDash.body.tickets.length, beforeDash.body.tickets.length + 1, '실패한 건은 대기번호도 발급 안 됨');
  });

  test('4) 호출 → 수령 완료 상태 변경 + 앞 대기 인원', async () => {
    const dash = await request(app).get('/api/admin/dashboard').set(auth());
    const [t1, t2, t3] = dash.body.tickets;
    let s3 = await request(app).get(`${S}/tickets/${t3.ticketNo}`);
    assert.equal(s3.body.status, 'WAITING');
    assert.equal(s3.body.waitingAhead, 2);

    // 순서 건너뛰기 불가: WAITING → COMPLETED
    const skip = await request(app).patch(`/api/admin/tickets/${t1.id}/status`).set(auth()).send({ status: 'COMPLETED' });
    assert.equal(skip.status, 409);

    const c = await request(app).patch(`/api/admin/tickets/${t1.id}/status`).set(auth()).send({ status: 'CALLED' });
    assert.equal(c.status, 200);
    assert.equal(c.body.status, 'CALLED');
    s3 = await request(app).get(`${S}/tickets/${t3.ticketNo}`);
    assert.equal(s3.body.waitingAhead, 1);
    assert.equal(s3.body.queue.currentCalledNo, t1.ticketNo);

    const done = await request(app).patch(`/api/admin/tickets/${t1.id}/status`).set(auth()).send({ status: 'COMPLETED' });
    assert.equal(done.body.status, 'COMPLETED');
    assert.equal(done.body.paymentStatus, 'PAID');
    const again = await request(app).patch(`/api/admin/tickets/${t1.id}/status`).set(auth()).send({ status: 'CALLED' });
    assert.equal(again.status, 409);

    const me = await request(app).get(`${S}/tickets/${t1.ticketNo}`);
    assert.equal(me.body.status, 'COMPLETED');
    assert.ok(t2);
  });

  test('5) 서버 재시작(DB 재연결) 후 데이터 유지', async () => {
    const before = (await request(app).get('/api/admin/dashboard').set(auth())).body;
    await db.close();
    db = openDb(options);
    await seed(db, config); // 재시작 시 seed 가 데이터를 덮어쓰지 않아야 함
    app = createApp(db, config);
    const after = (await request(app).get('/api/admin/dashboard').set(auth())).body;
    assert.equal(after.tickets.length, before.tickets.length);
    assert.deepEqual(after.breads.map((b) => b.remaining), before.breads.map((b) => b.remaining));
    assert.equal(after.tickets[0].status, 'COMPLETED');
  });

  test('6) 영업 마감 → 신규 예약 차단, 다음 영업일 번호 1번부터, 이전 내역 보존', async () => {
    const today = (await request(app).get(S)).body.day.bizDate;
    const beforeReport = (await request(app).get(`/api/admin/reports/${today}`).set(auth())).body;

    const close = await request(app).post('/api/admin/business-days/close').set(auth());
    assert.equal(close.status, 200);
    assert.equal(close.body.status, 'CLOSED');

    const blocked = await mobileReserve([{ breadId: breads[0].id, quantity: 1 }]);
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.error.code, 'BUSINESS_CLOSED');
    const prod = await produce(breads[0].id, 5);
    assert.equal(prod.status, 409);

    await onsiteReserve([{ breadId: breads[0].id, quantity: 1 }]).expect(409);
    await setMobile(beforeReport.day.id, true).expect(409);

    // 같은 날짜 재오픈 불가
    const reopen = await request(app).post('/api/admin/business-days/open').set(auth()).send({ bizDate: today });
    assert.equal(reopen.status, 409);

    const d = new Date(`${today}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 1);
    const tomorrow = d.toISOString().slice(0, 10);
    const open = await request(app).post('/api/admin/business-days/open').set(auth()).send({ bizDate: tomorrow });
    assert.equal(open.status, 201);

    const snap = (await request(app).get(S)).body;
    assert.equal(snap.day.bizDate, tomorrow);
    assert.equal(snap.mobileEnabled, false);
    await setMobile(beforeReport.day.id, true).expect(409);
    await setMobile(snap.day.id, true).expect(200);
    assert.ok(snap.breads.every((b) => b.remaining === 0), '빵 재고는 영업일마다 새로 시작');

    await produce(breads[0].id, 3);
    const t = await mobileReserve([{ breadId: breads[0].id, quantity: 1 }]);
    assert.equal(t.status, 201);
    assert.equal(t.body.ticketNo, 1, '대기번호는 영업일별로 1번부터');

    const oldReport = (await request(app).get(`/api/admin/reports/${today}`).set(auth())).body;
    assert.equal(oldReport.day.status, 'CLOSED');
    assert.equal(oldReport.tickets.length, beforeReport.tickets.length);
    assert.deepEqual(oldReport.breads, beforeReport.breads);
    assert.ok(oldReport.tickets.some((x) => x.status === 'COMPLETED'));
    assert.ok(oldReport.tickets.some((x) => x.status === 'WAITING'), '최종 상태가 그대로 보존');

    const days = (await request(app).get('/api/admin/business-days').set(auth())).body;
    assert.equal(days.length, 2);
  });
});

test('KST 자정 경계 및 존재하지 않는 날짜 거부', async () => {
  const { todaySeoul } = await import('../src/time.js');
  assert.equal(todaySeoul(new Date('2026-12-31T14:59:59Z')), '2026-12-31');
  assert.equal(todaySeoul(new Date('2026-12-31T15:00:00Z')), '2027-01-01');
  await request(app).post('/api/admin/business-days/open').set(auth()).send({ bizDate: '2027-02-30' }).expect(400);
});

test('모든 운영 경로는 인증 필수, 잘못된 토큰으로 현장 접수 불가', async () => {
  for (const [method, route] of [
    ['get', 'me'], ['get', 'dashboard'], ['patch', 'tickets/1/status'], ['get', 'productions'],
    ['post', 'productions'], ['get', 'business-days'], ['post', 'business-days/open'],
    ['post', 'business-days/close'], ['get', 'reports/2026-01-01'],
  ]) {
    await request(app)[method]('/api/admin/' + route).expect(401);
    await request(app)[method]('/api/admin/' + route).set('Authorization', 'Bearer invalid').expect(401);
  }
  await request(app).post(S + '/reservations').set('Authorization', 'Bearer invalid').expect(401);
});

test('SQL 특수문자를 포함한 사용자명과 지점 코드는 값으로만 처리', async () => {
  const value = "admin' OR 1=1 --";
  await request(app).post('/api/admin/login').send({ username: value, password: config.adminPassword }).expect(401);
  await request(app).get('/api/stores/' + encodeURIComponent(value)).expect(404);
});

test('잘못된 수량은 재고 변동 없이 거절', async () => {
  const breadId = breads[0].id;
  const before = await stockOf(breadId);
  for (const quantity of [-1, 0, 1.5, true, '1', null]) {
    await mobileReserve([{ breadId, quantity }]).expect(400);
    await produce(breadId, quantity).expect(400);
  }
  assert.deepEqual(await stockOf(breadId), before);
});

test('중복 품목 합산, 동일 요청 동시 재전송, 현장 결제와 보고서 일치', async () => {
  const b = breads[0];
  await produce(b.id, 5).expect(201);
  const before = await stockOf(b.id);
  const item = { breadId: b.id, quantity: 1 };
  const body = { requestKey: 'a'.repeat(32), items: [item, item], customerName: '손님', phoneLast4: '1234', channel: 'ONSITE' };
  const send = () => request(app).post(S + '/reservations').send(body).expect(201);
  const [a, retry] = await Promise.all([send(), send()]);
  assert.equal(a.body.id, retry.body.id);
  assert.equal(a.body.channel, 'MOBILE');
  assert.equal(a.body.items.length, 1);
  assert.equal(a.body.totalAmount, b.price * 2);
  assert.equal(a.body.paymentStatus, 'PAY_ON_SITE');
  await request(app).post(S + '/reservations').send({ ...body, items: [item] }).expect(409);
  for (const status of ['CALLED', 'COMPLETED']) {
    await request(app).patch('/api/admin/tickets/' + a.body.id + '/status').set(auth()).send({ status }).expect(200);
    const view = (await request(app).get(S + '/tickets/' + a.body.ticketNo)).body;
    assert.equal(view.status, status);
    assert.equal(view.queue.currentCalledNo, status === 'CALLED' ? a.body.ticketNo : null);
  }
  assert.equal((await stockOf(b.id)).remaining, before.remaining - 2);
  const report = (await request(app).get('/api/admin/reports/' + a.body.bizDate).set(auth())).body;
  for (const bread of report.breads) {
    const count = report.tickets.flatMap(t => t.items).filter(i => i.breadId === bread.breadId)
      .reduce((n, i) => n + i.quantity, 0);
    assert.equal(bread.reserved, count);
    assert.equal(bread.remaining, bread.produced - count);
    assert.ok(bread.remaining >= 0);
  }
  assert.equal(report.totals.paidSales, 2 * b.price);
});

test('모바일 설정은 관리자만 변경 가능하고 불리언만 허용', async () => {
  const { day } = await snapshot();
  const body = { dayId: day.id, enabled: false };
  await request(app).patch(mobilePath).send(body).expect(401);
  await request(app).patch(mobilePath).set('Authorization', 'Bearer invalid').send(body).expect(401);
  await setMobile(day.id, 'false').expect(400);
  assert.equal((await snapshot()).mobileEnabled, true);
});

test('OFF는 모바일만 차단하고 현장 접수와 기존 대기표 조회·호출을 유지', async () => {
  const item = { breadId: breads[0].id, quantity: 1 };
  await produce(item.breadId, 6).expect(201);
  const before = await snapshot();
  const existing = (await mobileReserve([item]).expect(201)).body;
  await setMobile(before.day.id, false).expect(200);
  const off = await snapshot();
  assert.equal(off.mobileEnabled, false);
  const denied = await mobileReserve([item]).expect(409);
  assert.equal(denied.body.error.code, 'MOBILE_DISABLED');
  await request(app).post(S + '/reservations').send({
    channel: 'ONSITE', customerName: '손님', phoneLast4: '1234', items: [item],
  }).expect(409);
  assert.deepEqual(await snapshot(), off);
  const onsite = (await onsiteReserve([item]).expect(201)).body;
  assert.equal(onsite.channel, 'ONSITE');
  assert.equal(onsite.ticketNo, existing.ticketNo + 1);
  const url = S + '/tickets/' + existing.ticketNo;
  assert.equal((await request(app).get(url).expect(200)).body.status, 'WAITING');
  await request(app).patch('/api/admin/tickets/' + existing.id + '/status').set(auth()).send({ status: 'CALLED' }).expect(200);
  assert.equal((await request(app).get(url).expect(200)).body.status, 'CALLED');
  await setMobile(before.day.id, true).expect(200);
  const next = (await mobileReserve([item]).expect(201)).body;
  assert.equal(next.ticketNo, onsite.ticketNo + 1);
  assert.equal((await stockOf(item.breadId)).remaining, before.breads[0].remaining - 3);
});

test('마이그레이션 반복 및 재연결 후에도 ON/OFF·대기표·재고 보존', async () => {
  const { day } = await snapshot();
  for (const enabled of [false, true]) {
    await setMobile(day.id, enabled).expect(200);
    const before = (await request(app).get('/api/admin/dashboard').set(auth()).expect(200)).body;
    await db.close();
    const conn = await mysql.createConnection(options);
    try { await migrateMobile(conn); } finally { await conn.end(); }
    db = openDb(options);
    app = createApp(db, config);
    assert.equal((await snapshot()).mobileEnabled, enabled);
    assert.deepEqual((await request(app).get('/api/admin/dashboard').set(auth()).expect(200)).body, before);
  }
});

test('OFF 변경과 모바일 접수가 경합해도 지점 잠금 순서대로 처리', async () => {
  const before = await snapshot();
  const conn = await mysql.createConnection(options);
  let pending;
  try {
    await conn.beginTransaction();
    await conn.execute('SELECT id FROM stores WHERE id = ? FOR UPDATE', [before.store.id]);
    await conn.execute('UPDATE mobile_reservations SET enabled = FALSE WHERE business_day_id = ?', [before.day.id]);
    pending = mobileReserve([{ breadId: breads[0].id, quantity: 1 }]).then(r => r);
    await new Promise(resolve => setTimeout(resolve, 50));
    await conn.commit();
  } finally { await conn.end(); }
  const response = await pending;
  assert.equal(response.status, 409);
  assert.equal(response.body.error.code, 'MOBILE_DISABLED');
  assert.deepEqual(await snapshot(), { ...before, mobileEnabled: false });
});

describe('영업일 전체 재고에 따른 모바일 자동 제한', () => {
  const item = (quantity, index = 0) => ({ breadId: breads[index].id, quantity });
  const close = () => request(app).post('/api/admin/business-days/close').set(auth()).expect(200);

  async function newDay() {
    const { day } = await snapshot();
    if (day.status === 'OPEN') await close();
    const next = new Date(day.bizDate + 'T00:00:00Z');
    next.setUTCDate(next.getUTCDate() + 1);
    await request(app).post('/api/admin/business-days/open').set(auth())
      .send({ bizDate: next.toISOString().slice(0, 10) }).expect(201);
    const id = (await snapshot()).day.id;
    await setMobile(id, true).expect(200);
    return id;
  }

  test('생산량 0이면 차단하고 최초 생산 후 수동 ON 유지', async () => {
    await newDay();
    const empty = await snapshot();
    assert.deepEqual(empty.stockPolicy, {
      produced: 0, remaining: 0, mobileQuota: 0, depletionRate: null, reason: 'NO_PRODUCTION',
    });
    assert.equal((await mobileReserve([item(1)]).expect(409)).body.error.code, 'MOBILE_STOCK_LIMIT');
    await produce(breads[0].id, 5).expect(201);
    await mobileReserve([item(1)]).expect(201);
  });

  test('다품목 합산 한도 초과 시 전체 원복, 정확히 80%까지 허용, 재전송 중복 방지', async () => {
    await newDay();
    await produce(breads[0].id, 5).expect(201);
    await produce(breads[1].id, 5).expect(201);
    await onsiteReserve([item(3), item(3, 1)]).expect(201);
    const before = await snapshot();
    assert.equal(before.stockPolicy.mobileQuota, 2);
    const rejected = await mobileReserve([item(2), item(1, 1)]).expect(409);
    assert.equal(rejected.body.error.code, 'MOBILE_QUOTA_EXCEEDED');
    assert.deepEqual(await snapshot(), before);
    const send = () => request(app).post(S + '/reservations').send({
      customerName: '고객', phoneLast4: '1234', requestKey: 'b'.repeat(32), items: [item(1), item(1, 1)],
    }).expect(201);
    const ticket = (await send()).body;
    assert.equal((await send()).body.id, ticket.id);
    assert.deepEqual((await snapshot()).stockPolicy, {
      produced: 10, remaining: 2, mobileQuota: 0, depletionRate: 80, reason: 'LIMIT_REACHED',
    });
    await mobileReserve([item(1)]).expect(409);
    for (const status of ['CALLED', 'COMPLETED']) {
      await request(app).patch('/api/admin/tickets/' + ticket.id + '/status').set(auth()).send({ status }).expect(200);
      const view = (await request(app).get(S + '/tickets/' + ticket.ticketNo).expect(200)).body;
      assert.equal(view.status, status);
      assert.equal((await snapshot()).stockPolicy.depletionRate, 80);
    }
    await onsiteReserve([item(1)]).expect(201);
    assert.equal((await snapshot()).stockPolicy.depletionRate, 90);
    await produce(breads[0].id, 4).expect(201);
    const reopened = await snapshot();
    assert.equal(reopened.mobileEnabled, true);
    assert.equal(reopened.stockPolicy.reason, null);
    await mobileReserve([item(2)]).expect(201);
  });

  test('생산 추가 후에도 수동 OFF 및 마감 우선', async () => {
    const id = await newDay();
    await produce(breads[0].id, 5).expect(201);
    await onsiteReserve([item(4)]).expect(201);
    await setMobile(id, false).expect(200);
    await produce(breads[1].id, 10).expect(201);
    assert.equal((await snapshot()).stockPolicy.reason, null);
    assert.equal((await mobileReserve([item(1)]).expect(409)).body.error.code, 'MOBILE_DISABLED');
    await setMobile(id, true).expect(200);
    await close();
    assert.equal((await snapshot()).mobileEnabled, false);
    await produce(breads[0].id, 5).expect(409);
    assert.equal((await mobileReserve([item(1)]).expect(409)).body.error.code, 'BUSINESS_CLOSED');
    await onsiteReserve([item(1)]).expect(409);
  });

  test('마지막 모바일 허용량 1개에 동시 요청이 들어와도 한 건만 승인', async () => {
    await newDay();
    await produce(breads[0].id, 5).expect(201);
    await onsiteReserve([item(3)]).expect(201);
    const pair = await Promise.all([mobileReserve([item(1)]), mobileReserve([item(1)])]);
    assert.deepEqual(pair.map(r => r.status).sort(), [201, 409]);
    const result = await snapshot();
    assert.equal(result.queue.lastTicketNo, 2);
    assert.equal(result.stockPolicy.remaining, 1);
    assert.equal(result.stockPolicy.depletionRate, 80);
  });

  test('80% 미만이라도 한 개를 더하면 초과하는 경우 반올림 없이 제한', async () => {
    await newDay();
    await produce(breads[0].id, 4).expect(201);
    await mobileReserve([item(3)]).expect(201);
    const { stockPolicy } = await snapshot();
    assert.equal(stockPolicy.depletionRate, 75);
    assert.equal(stockPolicy.reason, 'NO_WHOLE_UNIT');
    await mobileReserve([item(1)]).expect(409);
    await produce(breads[0].id, 1).expect(201);
    await mobileReserve([item(1)]).expect(201);
  });
});

describe('모바일 예약 취소', () => {
  const cancel = (ticket, requestKey) => request(app).post(S + '/tickets/' + ticket.ticketNo + '/cancel')
    .send({ bizDate: ticket.bizDate, requestKey });
  const change = (ticket, status) => request(app).patch('/api/admin/tickets/' + ticket.id + '/status').set(auth()).send({ status });
  const reserve = async (quantity = 1) => {
    const requestKey = randomBytes(16).toString('hex');
    const { body } = await request(app).post(S + '/reservations').send({
      customerName: '고객', phoneLast4: '1234', requestKey, items: [{ breadId: breads[0].id, quantity }],
    }).expect(201);
    return { ticket: body, requestKey };
  };
  before(async () => {
    const { day } = await snapshot();
    if (day.status === 'OPEN') await request(app).post('/api/admin/business-days/close').set(auth()).expect(200);
    const next = new Date(day.bizDate + 'T00:00:00Z');
    next.setUTCDate(next.getUTCDate() + 1);
    await request(app).post('/api/admin/business-days/open').set(auth()).send({bizDate: next.toISOString().slice(0, 10)}).expect(201);
    await setMobile((await snapshot()).day.id, true).expect(200);
    await produce(breads[0].id, 5).expect(201);
  });

  test('호출 후 취소는 본인 키만 허용하며 중복 요청에도 한 번만 복원', async () => {
    const { ticket, requestKey } = await reserve(4);
    await change(ticket, 'CALLED').expect(200);
    const before = await snapshot();
    assert.equal(before.stockPolicy.reason, 'LIMIT_REACHED');
    await cancel(ticket, undefined).expect(400);
    await cancel(ticket, randomBytes(16).toString('hex')).expect(404);
    assert.deepEqual(await snapshot(), before);
    const results = await Promise.all([cancel(ticket, requestKey), cancel(ticket, requestKey)]);
    assert.ok(results.every(r => r.status === 200 && r.body.status === 'CANCELLED'));
    const after = await snapshot();
    assert.equal(after.stockPolicy.remaining, 5);
    assert.equal(after.stockPolicy.reason, null);
    assert.equal(after.queue.currentCalledNo, null);
    assert.equal(after.queue.called, 0);
    await change(ticket, 'COMPLETED').expect(409);
    const report = (await request(app).get('/api/admin/reports/' + ticket.bizDate).set(auth()).expect(200)).body;
    assert.equal(report.tickets[0].status, 'CANCELLED');
    assert.equal(report.totals.expectedSales, 0);
    assert.equal(report.totals.notPickedUp, 0);
    assert.equal(report.totals.cancelled, 1);
    assert.equal(report.totals.reserved, 0);
  });

  test('대기 취소 시 뒷번호 유지, 앞 인원 감소 및 재호출 차단', async () => {
    const first = await reserve();
    const next = await reserve();
    await cancel(first.ticket, next.requestKey).expect(404);
    await cancel(first.ticket, first.requestKey).expect(200);
    await change(first.ticket, 'CALLED').expect(409);
    const { body } = await request(app).get(S + '/tickets/' + next.ticket.ticketNo).expect(200);
    assert.equal(body.waitingAhead, 0);
    assert.equal(body.ticketNo, first.ticket.ticketNo + 1);
    await change(next.ticket, 'CALLED').expect(200);
    await change(next.ticket, 'COMPLETED').expect(200);
    await cancel(next.ticket, next.requestKey).expect(409);
  });

  test('직원 수령 완료와 고객 취소 경합 시 정확히 한 상태만 확정', async () => {
    const { ticket, requestKey } = await reserve();
    await change(ticket, 'CALLED').expect(200);
    const before = await snapshot();
    const pair = await Promise.all([cancel(ticket, requestKey), change(ticket, 'COMPLETED')]);
    assert.deepEqual(pair.map(r => r.status).sort(), [200, 409]);
    const { body } = await request(app).get(S + '/tickets/' + ticket.ticketNo).expect(200);
    assert.equal(body.status, pair[0].status === 200 ? 'CANCELLED' : 'COMPLETED');
    assert.equal((await snapshot()).stockPolicy.remaining, before.stockPolicy.remaining + Number(body.status === 'CANCELLED'));
  });

  const cancelByStaff = id => request(app).post('/api/admin/tickets/' + id + '/cancel').set(auth());
  const cancelByCode = (t, code) => request(app).post(S + '/tickets/' + t.ticketNo + '/cancel')
    .send({ bizDate: t.bizDate, code });

  test('현장 고객은 호출 후 코드로 직접 취소하고, 직원 중복 취소도 재고는 한 번만 복구', async () => {
    await produce(breads[0].id, 10).expect(201);
    const before = await snapshot();
    const onsite = (await onsiteReserve([{ breadId: breads[0].id, quantity: 2 }]).expect(201)).body;
    assert.match(onsite.cancelCode, /^[A-F0-9]{10}$/);
    await change(onsite, 'CALLED').expect(200);
    const view = (await request(app).get(S + '/tickets/' + onsite.ticketNo).expect(200)).body;
    assert.equal(view.cancelCode, undefined);
    const wrong = (onsite.cancelCode[0] === 'A' ? 'B' : 'A') + onsite.cancelCode.slice(1);
    await cancelByCode(onsite, wrong).expect(404);
    assert.equal((await snapshot()).stockPolicy.remaining, before.stockPolicy.remaining - 2);
    const result = await cancelByCode(onsite, onsite.cancelCode.toLowerCase()).expect(200);
    assert.equal(result.body.status, 'CANCELLED');
    await cancelByStaff(onsite.id).expect(200);
    await change(onsite, 'COMPLETED').expect(409);
    assert.deepEqual((await snapshot()).stockPolicy, before.stockPolicy);
  });

  test('현장 대기 중 직원 대리 취소, 관리자 권한과 접수 경로 확인', async () => {
    const mobile = await reserve();
    await cancelByStaff(mobile.ticket.id).expect(404);
    await cancel(mobile.ticket, mobile.requestKey).expect(200);
    const before = await snapshot();
    const onsite = (await onsiteReserve([{ breadId: breads[0].id, quantity: 1 }]).expect(201)).body;
    await request(app).post('/api/admin/tickets/' + onsite.id + '/cancel').expect(401);
    const results = await Promise.all([cancelByStaff(onsite.id), cancelByCode(onsite, onsite.cancelCode)]);
    assert.ok(results.every(r => r.status === 200 && r.body.status === 'CANCELLED'));
    assert.deepEqual((await snapshot()).stockPolicy, before.stockPolicy);
    await change(onsite, 'CALLED').expect(409);
  });

  test('수령 완료한 현장 예약은 직원과 고객 모두 취소 불가', async () => {
    const onsite = (await onsiteReserve([{ breadId: breads[0].id, quantity: 1 }]).expect(201)).body;
    await change(onsite, 'CALLED').expect(200);
    await change(onsite, 'COMPLETED').expect(200);
    await cancelByStaff(onsite.id).expect(409);
    await cancelByCode(onsite, onsite.cancelCode).expect(409);
  });

  test('타인의 키로 현장 예약 취소 불가, 마감 후에는 양쪽 취소 불가', async () => {
    const { ticket, requestKey } = await reserve();
    const onsite = (await onsiteReserve([{breadId: breads[0].id, quantity: 1}]).expect(201)).body;
    await cancel(onsite, requestKey).expect(404);
    await request(app).post('/api/admin/business-days/close').set(auth()).expect(200);
    await cancel(ticket, requestKey).expect(409);
    await cancelByCode(onsite, onsite.cancelCode).expect(409);
    await cancelByStaff(onsite.id).expect(409);
  });
});

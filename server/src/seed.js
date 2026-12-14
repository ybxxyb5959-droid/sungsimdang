import bcrypt from 'bcryptjs';
import { todaySeoul } from './time.js';

export const DEFAULT_BREADS = [
  { name: '튀김소보로', description: '바삭한 소보로를 한 번 더 튀겨낸 대표 메뉴', price: 1700, image: '/images/twigim-soboro.svg', max: 5 },
  { name: '판타롱부추빵', description: '부추와 계란, 야채가 듬뿍 든 담백한 빵', price: 2000, image: '/images/buchu-bread.svg', max: 5 },
  { name: '명란바게트', description: '짭조름한 명란 크림을 바른 바게트', price: 3500, image: '/images/myeongran-baguette.svg', max: 3 },
  { name: '보문산메아리', description: '결결이 찢어먹는 페이스트리 식빵', price: 6000, image: '/images/bomunsan.svg', max: 2 },
];

/** 기본 데이터 생성 (멱등: 이미 있으면 건너뜀) */
export function seed(db, config, { demoProduction = false } = {}) {
  return db.transaction(async () => {
    let store = await db.prepare('SELECT * FROM stores WHERE code = ?').get(config.defaultStoreCode);
    if (!store) {
      await db.prepare('INSERT INTO stores (code, name, address) VALUES (?, ?, ?)')
        .run(config.defaultStoreCode, '성심당 대전 본점', '대전 중구 대종로480번길 15');
      store = await db.prepare('SELECT * FROM stores WHERE code = ?').get(config.defaultStoreCode);
    }
    const insBread = db.prepare(`INSERT IGNORE INTO breads (store_id, name, description, price, image_url, max_per_order, sort_order)
      VALUES (?, ?, ?, ?, ?, ?, ?)`);
    for (const [i, b] of DEFAULT_BREADS.entries()) await insBread.run(store.id, b.name, b.description, b.price, b.image, b.max, i + 1);

    if (!await db.prepare('SELECT 1 FROM admins WHERE username = ?').get(config.adminUsername)) {
      await db.prepare('INSERT INTO admins (store_id, username, password_hash) VALUES (?, ?, ?)')
        .run(store.id, config.adminUsername, bcrypt.hashSync(config.adminPassword, 10));
    }

    // 영업일이 하나도 없으면 오늘 영업일을 연다
    const anyDay = await db.prepare('SELECT 1 FROM business_days WHERE store_id = ?').get(store.id);
    if (!anyDay) {
      const { insertId: dayId } = await db.prepare("INSERT INTO business_days (store_id, biz_date, status) VALUES (?, ?, 'OPEN')")
        .run(store.id, todaySeoul());
      const breads = await db.prepare('SELECT id FROM breads WHERE store_id = ? ORDER BY sort_order, id').all(store.id);
      for (const b of breads) {
        await db.prepare('INSERT IGNORE INTO inventory (business_day_id, bread_id, store_id) VALUES (?, ?, ?)').run(dayId, b.id, store.id);
      }
      if (demoProduction) {
        const qty = [30, 20, 12, 8];
        for (const [i, b] of breads.entries()) {
          await db.prepare('INSERT INTO production_batches (store_id, business_day_id, bread_id, round_no, quantity, created_by) VALUES (?, ?, ?, 1, ?, ?)')
            .run(store.id, dayId, b.id, qty[i] ?? 10, 'seed');
          await db.prepare('UPDATE inventory SET produced_qty = produced_qty + ? WHERE business_day_id = ? AND bread_id = ?').run(qty[i] ?? 10, dayId, b.id);
        }
      }
    }
    return store;
  });
}

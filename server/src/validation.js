import { z } from 'zod';
import { badRequest } from './errors.js';

const intId = z.coerce.number().int().positive();

export const schemas = {
  login: z.object({
    username: z.string().trim().min(1).max(50),
    password: z.string().min(1).max(100),
  }),
  reservation: z.object({
    requestKey: z.string().regex(/^[a-f0-9]{32}$/).optional(),
    customerName: z.string().trim().min(1, '이름을 입력하세요.').max(20, '이름은 20자 이하').optional(),
    phoneLast4: z.string().regex(/^\d{4}$/, '휴대폰 뒤 4자리는 숫자 4개').optional(),
    partySize: z.number().int().min(1).max(10).optional(),
    items: z.array(z.object({
      breadId: z.number().int().positive(),
      quantity: z.number().int().min(1, '수량은 1개 이상').max(20),
    })).min(1, '빵을 1개 이상 선택하세요.').max(10),
  }),
  production: z.object({
    breadId: z.number().int().positive(),
    quantity: z.number().int().min(1, '생산수량은 1 이상').max(1000, '생산수량은 1000 이하'),
  }),
  ticketStatus: z.object({ status: z.enum(['CALLED', 'COMPLETED']) }),
  cancellation: z.union([
    z.object({ bizDate: z.iso.date(), requestKey: z.string().regex(/^[a-f0-9]{32}$/) }),
    z.object({ bizDate: z.iso.date(), code: z.string().trim().regex(/^[a-fA-F0-9]{10}$/).toUpperCase() }),
  ]),
  mobile: z.object({ dayId: z.number().int().positive(), enabled: z.boolean() }),
  openDay: z.object({
    bizDate: z.iso.date().optional(),
  }),
  ticketNo: z.coerce.number().int().positive().max(100000),
  id: intId,
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
};

export function parse(schema, data) {
  const r = schema.safeParse(data ?? {});
  if (!r.success) {
    const first = r.error.issues[0];
    throw badRequest(first?.message || '입력값이 올바르지 않습니다.', r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  }
  return r.data;
}

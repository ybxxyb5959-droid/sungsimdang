import type { DailyReport, Dashboard, DayListItem, Production, ReservationResult, StoreSnapshot, Ticket, TicketStatusView } from './types'

export const STORE_CODE = 'DJ-MAIN'
const TOKEN_KEY = 'breadturn.adminToken'

export class ApiError extends Error {
  status: number
  code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

export const auth = {
  get: () => localStorage.getItem(TOKEN_KEY),
  set: (t: string) => localStorage.setItem(TOKEN_KEY, t),
  clear: () => localStorage.removeItem(TOKEN_KEY),
}

async function request<T>(method: string, path: string, body?: unknown, withAuth = false): Promise<T> {
  const headers: Record<string, string> = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (withAuth) {
    const t = auth.get()
    if (t) headers.Authorization = `Bearer ${t}`
  }
  let res: Response
  try {
    res = await fetch(`/api${path}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined })
  } catch {
    throw new ApiError(0, 'NETWORK', '서버에 연결할 수 없습니다. 네트워크를 확인하세요.')
  }
  const data = await res.json().catch(() => null)
  if (!res.ok) {
    if (res.status === 401 && withAuth) {
      auth.clear()
      window.dispatchEvent(new Event('breadturn:logout'))
    }
    throw new ApiError(res.status, data?.error?.code ?? 'ERROR', data?.error?.message ?? `요청 실패 (${res.status})`)
  }
  return data as T
}

export type ReservationInput = {
  customerName?: string
  phoneLast4?: string
  partySize?: number
  items: { breadId: number; quantity: number }[]
}

// 응답 유실 시 같은 입력의 재시도에 기존 키 사용. HTTP에서도 getRandomValues 사용 가능.
function reservationSender(onsite: boolean) {
  let last = ''
  let requestKey = ''
  return async (input: ReservationInput) => {
    const payload = JSON.stringify(input)
    if (last !== payload) {
      requestKey = Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('')
      last = payload
    }
    const key = requestKey
    const result = await request<ReservationResult>('POST', `/stores/${STORE_CODE}/reservations`, { ...input, requestKey }, onsite)
    last = ''
    return { ...result, requestKey: key }
  }
}

export const api = {
  // 손님
  snapshot: () => request<StoreSnapshot>('GET', `/stores/${STORE_CODE}`),
  reserve: reservationSender(false),
  cancelOnsite: (id: number) => request<TicketStatusView>('POST', `/admin/tickets/${id}/cancel`, {}, true),
  cancelOnsiteTicket: (no: number, bizDate: string) =>
    request<TicketStatusView>('POST', `/stores/${STORE_CODE}/tickets/${no}/cancel`, { bizDate, channel: 'ONSITE' }),
  cancelTicket: (no: number, bizDate: string, requestKey: string) =>
    request<TicketStatusView>('POST', `/stores/${STORE_CODE}/tickets/${no}/cancel`, { bizDate, requestKey }),
  ticket: (no: number) => request<TicketStatusView>('GET', `/stores/${STORE_CODE}/tickets/${no}`),

  // 관리자
  login: (username: string, password: string) =>
    request<{ token: string; username: string; store: { code: string; name: string } }>('POST', '/admin/login', { username, password }),
  me: () => request<{ username: string; store: { id: number; code: string; name: string } }>('GET', '/admin/me', undefined, true),
  dashboard: () => request<Dashboard>('GET', '/admin/dashboard', undefined, true),
  // 현장 접수 — 손님과 같은 예약 API, 관리자 토큰으로 ONSITE 처리
  reserveOnsite: reservationSender(true),
  setStatus: (id: number, status: 'CALLED' | 'COMPLETED') => request<Ticket>('PATCH', `/admin/tickets/${id}/status`, { status }, true),
  productions: () => request<Production[]>('GET', '/admin/productions', undefined, true),
  addProduction: (breadId: number, quantity: number) =>
    request<{ roundNo: number; breadName: string; quantity: number }>('POST', '/admin/productions', { breadId, quantity }, true),
  days: () => request<DayListItem[]>('GET', '/admin/business-days', undefined, true),
  setMobile: (dayId: number, enabled: boolean) =>
    request<{ dayId: number; enabled: boolean }>('PATCH', '/admin/business-days/mobile', { dayId, enabled }, true),
  openDay: (bizDate?: string) => request<DayListItem>('POST', '/admin/business-days/open', bizDate ? { bizDate } : {}, true),
  closeDay: () => request<DayListItem>('POST', '/admin/business-days/close', {}, true),
  report: (bizDate: string) => request<DailyReport>('GET', `/admin/reports/${bizDate}`, undefined, true),
}

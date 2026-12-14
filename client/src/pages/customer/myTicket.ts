const KEY = 'breadturn.myTicket'

export function saveMyTicket(no: number, bizDate: string) {
  localStorage.setItem(KEY, JSON.stringify({ no, bizDate }))
}

/** 오늘 영업일에 받은 내 대기번호만 반환 (지난 날 번호는 무시) */
export function loadMyTicket(bizDate?: string): { no: number; bizDate: string } | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || 'null')
    if (v && bizDate && v.bizDate === bizDate) return v
  } catch { /* ignore */ }
  return null
}

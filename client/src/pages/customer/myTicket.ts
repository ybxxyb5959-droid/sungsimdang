const KEY = 'breadturn.myTicket'

export function cancellationKey(no: number, bizDate: string) {
  try { return localStorage.getItem(`${KEY}.${bizDate}.${no}`) } catch { return null }
}

export function saveMyTicket(no: number, bizDate: string, requestKey: string) {
  try {
    localStorage.setItem(`${KEY}.${bizDate}.${no}`, requestKey)
    localStorage.setItem(KEY, JSON.stringify({ no, bizDate }))
  } catch {
    // 저장이 차단돼도 이미 발급된 대기표는 표시한다.
  }
}

/** 오늘 영업일에 받은 내 대기번호만 반환 (지난 날 번호는 무시) */
export function loadMyTicket(bizDate?: string): { no: number; bizDate: string } | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || 'null')
    if (v && bizDate && v.bizDate === bizDate) return v
  } catch { /* ignore */ }
  return null
}

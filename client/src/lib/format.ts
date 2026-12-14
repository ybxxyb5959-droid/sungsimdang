export const won = (n: number) => `${n.toLocaleString('ko-KR')}원`

/** MySQL UTC_TIMESTAMP() 는 UTC → 한국시간 HH:MM 표기 */
export function timeKST(s: string | null | undefined) {
  if (!s) return '-'
  const d = new Date(s.replace(' ', 'T') + 'Z')
  return d.toLocaleTimeString('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false })
}

export const STATUS_LABEL = { WAITING: '대기', CALLED: '호출', COMPLETED: '수령 완료', CANCELLED: '예약 취소' } as const
export const CHANNEL_LABEL = { MOBILE: '모바일', ONSITE: '현장' } as const

import { useEffect, useRef, useState } from 'react'
import { BellRing } from 'lucide-react'
import type { TicketStatus } from '../../lib/types'

type Props = { ticketNo: number; status: TicketStatus; bizDate: string }

export default function CallToast({ ticketNo, status, bizDate }: Props) {
  const key = bizDate + ':' + ticketNo
  const previous = useRef({ key, status })
  const notified = useRef(new Set<string>())
  const [visible, setVisible] = useState<string | null>(null)

  useEffect(() => {
    const before = previous.current
    previous.current = { key, status }
    if (before.key !== key || before.status !== 'WAITING' || status !== 'CALLED' || notified.current.has(key)) return
    notified.current.add(key)
    setVisible(key)
    const timer = window.setTimeout(() => setVisible(null), 5500)
    return () => window.clearTimeout(timer)
  }, [key, status])

  if (visible !== key || status !== 'CALLED') return null
  return (
    <div role="alert" className="call-toast pointer-events-none fixed inset-x-4 z-50 mx-auto flex max-w-sm items-center gap-3 rounded-2xl border border-sand bg-ivory p-4 text-cocoa shadow-xl">
      <BellRing aria-hidden className="h-7 w-7 shrink-0 text-burgundy" />
      <div>
        <p className="text-xs font-bold text-burgundy">대기번호 {ticketNo}번</p>
        <p className="font-extrabold">고객님, 차례가 되었어요!</p>
        <p className="text-sm text-brown">예약하신 빵을 수령하러 와주세요.</p>
      </div>
    </div>
  )
}

import { useEffect, useState, type FormEvent } from 'react'
import { Ticket as TicketIcon, UserPlus } from 'lucide-react'
import { api, ApiError } from '../../lib/api'
import { won } from '../../lib/format'
import { Button, QtyStepper, useToast } from '../../components/ui'
import type { Dashboard, ReservationResult } from '../../lib/types'

export default function OnsiteTab({ dash, refresh }: { dash: Dashboard; refresh: () => void }) {
  const [cart, setCart] = useState<Record<number, number>>({})
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [party, setParty] = useState(1)
  const [loading, setLoading] = useState(false)
  const [last, setLast] = useState<ReservationResult | null>(null)
  const toast = useToast()
  const open = dash.day?.status === 'OPEN'

  useEffect(() => {
    setCart(cart => Object.fromEntries(dash.breads.map(b => [b.id, Math.min(cart[b.id] ?? 0, b.remaining)])))
  }, [dash.breads])

  const items = dash.breads.filter((b) => !b.soldOut && (cart[b.id] ?? 0) > 0).map((b) => ({ b, qty: Math.min(cart[b.id], b.remaining) }))
  const total = items.reduce((a, i) => a + i.b.price * i.qty, 0)
  const phoneOk = phone === '' || /^\d{4}$/.test(phone)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!items.length || !phoneOk) return
    setLoading(true)
    try {
      const r = await api.reserveOnsite({
        customerName: name.trim() || undefined,
        phoneLast4: phone || undefined,
        partySize: party,
        items: items.map((i) => ({ breadId: i.b.id, quantity: i.qty })),
      })
      setLast(r)
      setCart({}); setName(''); setPhone(''); setParty(1)
      toast('success', `현장 손님 대기번호 ${r.ticketNo}번 발급`)
      refresh()
    } catch (err) {
      toast('error', err instanceof ApiError ? err.message : '접수 실패')
      refresh()
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_340px]">
      <form onSubmit={submit} className="space-y-4">
        <div className="rounded-2xl bg-white p-4 ring-1 ring-sand/60">
          <h2 className="mb-3 flex items-center gap-1.5 font-bold"><UserPlus className="h-5 w-5 text-burgundy" />현장 손님 접수</h2>
          <ul className="grid gap-2 sm:grid-cols-2">
            {dash.breads.map((b) => (
              <li key={b.id} className={`flex items-center gap-3 rounded-xl border border-sand p-2.5 ${b.soldOut ? 'opacity-60' : ''}`}>
                <img src={b.imageUrl} alt="" className="h-12 w-12 rounded-lg bg-cream object-cover" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold">{b.name}</p>
                  <p className="tabular text-xs text-brown/80">{won(b.price)} · {b.soldOut ? <b className="text-burgundy">품절</b> : `잔여 ${b.remaining}`}</p>
                </div>
                <QtyStepper value={cart[b.id] ?? 0} max={Math.min(b.remaining, b.maxPerOrder)} disabled={!open || b.soldOut}
                  onChange={(v) => setCart((c) => ({ ...c, [b.id]: v }))} />
              </li>
            ))}
          </ul>
          <div className="mt-4 grid grid-cols-3 gap-2">
            <label className="text-xs font-semibold text-brown">이름 (선택)
              <input value={name} onChange={(e) => setName(e.target.value)} maxLength={20} placeholder="현장손님" className="mt-1 w-full rounded-xl border border-sand px-3 py-2 text-sm outline-none focus:border-burgundy" />
            </label>
            <label className="text-xs font-semibold text-brown">휴대폰 뒤 4자리 (선택)
              <input value={phone} onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(0, 4))} inputMode="numeric" className="tabular mt-1 w-full rounded-xl border border-sand px-3 py-2 text-sm outline-none focus:border-burgundy" />
            </label>
            <label className="text-xs font-semibold text-brown">인원
              <select value={party} onChange={(e) => setParty(Number(e.target.value))} className="mt-1 w-full rounded-xl border border-sand bg-white px-3 py-2 text-sm">
                {Array.from({ length: 10 }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}명</option>)}
              </select>
            </label>
          </div>
          <div className="mt-4 flex items-center justify-between rounded-xl bg-cream px-4 py-3">
            <span className="text-sm text-brown">현장 결제 예정 금액</span>
            <span className="tabular text-xl font-extrabold text-burgundy">{won(total)}</span>
          </div>
          <Button type="submit" className="mt-3 h-11 w-full" loading={loading} disabled={!open || !items.length || !phoneOk}>
            {open ? '대기번호 발급' : '영업 마감 상태 — 접수 불가'}
          </Button>
        </div>
      </form>

      <aside className="rounded-2xl bg-white p-5 text-center ring-1 ring-sand/60">
        <p className="flex items-center justify-center gap-1 text-sm font-semibold text-brown"><TicketIcon className="h-4 w-4" />방금 발급한 번호</p>
        {last ? (
          <>
            <p className="tabular mt-3 text-7xl font-black text-burgundy">{last.ticketNo}</p>
            {last.cancelCode && <p className="mt-2 rounded-xl bg-cream p-2 text-sm text-brown">
              취소 코드 <b className="font-mono">{last.cancelCode}</b><br />대기번호와 함께 손님에게 전달하세요.
            </p>}
            <p className="mt-2 text-sm">앞 대기 <b>{last.waitingAhead}</b>명</p>
            <ul className="mt-3 space-y-1 text-left text-sm">
              {last.items.map((i) => <li key={i.breadId} className="tabular flex justify-between"><span>{i.name} × {i.quantity}</span><span>{won(i.unitPrice * i.quantity)}</span></li>)}
            </ul>
            <p className="tabular mt-2 border-t border-sand pt-2 text-right font-bold">현장 결제 {won(last.totalAmount)}</p>
            <p className="mt-3 text-xs text-brown/70">손님은 /customer 에서 이 번호로 상태를 조회할 수 있습니다.</p>
          </>
        ) : (
          <p className="mt-6 text-sm text-brown/60">아직 발급 내역이 없습니다.</p>
        )}
      </aside>
    </div>
  )
}

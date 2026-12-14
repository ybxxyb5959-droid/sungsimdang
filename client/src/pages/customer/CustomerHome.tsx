import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { BellRing, ChevronRight, Clock, CreditCard, Search, ShoppingBag, Store, Users, X } from 'lucide-react'
import { api, ApiError } from '../../lib/api'
import { usePolling } from '../../lib/usePolling'
import { won } from '../../lib/format'
import { Button, ErrorBox, QtyStepper, Spinner, useToast } from '../../components/ui'
import type { Bread } from '../../lib/types'
import { loadMyTicket, saveMyTicket } from './myTicket'

export default function CustomerHome() {
  const { data, error, refresh } = usePolling(api.snapshot, 3000)
  const [cart, setCart] = useState<Record<number, number>>({})
  const [sheetOpen, setSheetOpen] = useState(false)
  const myTicket = loadMyTicket(data?.day?.bizDate)

  const isOpen = data?.day?.status === 'OPEN'
  const quota = data?.stockPolicy?.mobileQuota ?? 0
  const canReserve = isOpen && data.mobileEnabled && quota > 0

  const selected = useMemo(
    () => (data?.breads ?? []).filter((b) => (cart[b.id] ?? 0) > 0).map((b) => ({ bread: b, qty: cart[b.id] })),
    [data, cart],
  )
  const totalQty = selected.reduce((a, s) => a + s.qty, 0)
  const totalAmount = selected.reduce((a, s) => a + s.qty * s.bread.price, 0)
  const overQuota = totalQty > quota

  // 폴링으로 남은 수량이 줄어들면 장바구니 수량도 자동 보정
  useEffect(() => {
    if (!data) return
    if (!canReserve || overQuota || data.breads.every(b => !b.remaining || !cart[b.id])) setSheetOpen(false)
    setCart((c) => {
      let changed = false
      const next = { ...c }
      for (const b of data.breads) {
        const cap = Math.min(b.remaining, b.maxPerOrder)
        if ((next[b.id] ?? 0) > cap) { next[b.id] = cap; changed = true }
      }
      return changed ? next : c
    })
  }, [data, cart, canReserve, overQuota])

  return (
    <div className="mx-auto min-h-dvh max-w-md pb-32">
      <header className="sticky top-0 z-20 flex items-center justify-between border-b border-sand/70 bg-ivory/95 px-5 py-3 backdrop-blur">
        <div>
          <p className="text-lg font-extrabold tracking-tight text-burgundy">빵차례</p>
          <p className="flex items-center gap-1 text-xs text-brown/80"><Store className="h-3.5 w-3.5" />{data?.store.name ?? '성심당'}</p>
        </div>
        <Link to="/customer/lookup" className="flex items-center gap-1 rounded-xl border border-sand bg-white px-3 py-2 text-xs font-semibold text-brown">
          <Search className="h-4 w-4" /> 대기번호 조회
        </Link>
      </header>

      <main className="space-y-4 px-5 pt-4">
        {error && <ErrorBox message={error} onRetry={refresh} />}
        {!data && !error && <Spinner />}

        {data && (
          <>
            {isOpen && !canReserve && (
              <p role="status" className="rounded-2xl bg-cream px-4 py-3 text-sm font-semibold text-brown ring-1 ring-sand">
                {data.mobileEnabled
                  ? '현장 고객의 구매 기회 보장을 위해 모바일 예약이 일시 제한되었습니다. 추가 생산 후 재개됩니다.'
                  : '현재 현장 고객 우선 접수 중입니다. 모바일 예약은 우선 접수 종료 후 시작됩니다.'}
              </p>
            )}
            {!isOpen && (
              <div className="rounded-2xl bg-cocoa px-4 py-3 text-sm text-ivory">
                <p className="font-bold">{data.day ? '오늘 영업이 마감되었습니다.' : '영업 준비 중입니다.'}</p>
                <p className="mt-0.5 text-ivory/80">지금은 예약할 수 없어요. 다음 영업일에 만나요.</p>
              </div>
            )}

            <section className="grid grid-cols-2 gap-3">
              <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-sand/60">
                <p className="flex items-center gap-1 text-xs font-medium text-brown/80"><Users className="h-3.5 w-3.5" />지금 대기</p>
                <p className="tabular mt-1 text-3xl font-extrabold">{data.queue.waiting}<span className="ml-0.5 text-base font-bold">팀</span></p>
              </div>
              <div className="rounded-2xl bg-burgundy p-4 text-ivory shadow-sm">
                <p className="flex items-center gap-1 text-xs font-medium text-ivory/80"><BellRing className="h-3.5 w-3.5" />현재 호출 번호</p>
                <p className="tabular mt-1 text-3xl font-extrabold">{data.queue.currentCalledNo ?? '-'}<span className="ml-0.5 text-base font-bold">{data.queue.currentCalledNo ? '번' : ''}</span></p>
              </div>
            </section>

            {myTicket && (
              <Link to={`/customer/ticket/${myTicket.no}?day=${myTicket.bizDate}`} className="flex items-center justify-between rounded-2xl border-2 border-burgundy/30 bg-white px-4 py-3">
                <span className="text-sm">내 대기번호 <b className="tabular text-lg text-burgundy">{myTicket.no}번</b></span>
                <span className="flex items-center text-sm font-semibold text-burgundy">상태 보기<ChevronRight className="h-4 w-4" /></span>
              </Link>
            )}

            <section>
              <div className="mb-2 flex items-end justify-between">
                <h2 className="text-base font-bold">오늘의 빵</h2>
                <p className="flex items-center gap-1 text-xs text-brown/70"><Clock className="h-3.5 w-3.5" />3초마다 자동 갱신</p>
              </div>
              <ul className="space-y-3">
                {data.breads.map((b) => (
                  <BreadCard key={b.id} bread={b} qty={cart[b.id] ?? 0} disabled={!canReserve}
                    onChange={(v) => setCart((c) => ({ ...c, [b.id]: v }))} />
                ))}
              </ul>
            </section>

            <p className="flex items-start gap-2 rounded-xl bg-cream px-4 py-3 text-xs leading-relaxed text-brown">
              <CreditCard className="mt-0.5 h-4 w-4 shrink-0" />
              앱에서는 빵을 미리 확보하고 대기번호만 받아요. 결제는 차례가 되어 매장에서 빵을 받을 때 진행합니다.
            </p>
          </>
        )}
      </main>

      {data && isOpen && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-sand bg-white/95 backdrop-blur">
          <div className="mx-auto flex max-w-md items-center gap-3 px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            <div className="min-w-0 flex-1">
              <p className="text-xs text-brown/80">{canReserve && overQuota ? `모바일 총 ${quota}개까지 가능` : totalQty > 0 ? `${totalQty}개 선택` : '빵을 선택하세요'}</p>
              <p className="tabular text-lg font-extrabold">{won(totalAmount)}</p>
            </div>
            <Button className="h-12 px-5 text-base" disabled={!canReserve || overQuota || totalQty === 0} onClick={() => setSheetOpen(true)}>
              <ShoppingBag className="h-5 w-5" /> 예약하고 번호 받기
            </Button>
          </div>
        </div>
      )}

      {sheetOpen && data && canReserve && !overQuota && totalQty > 0 && (
        <ReserveSheet
          items={selected}
          total={totalAmount}
          waiting={data.queue.waiting}
          onClose={() => setSheetOpen(false)}
          onFailed={refresh}
        />
      )}
    </div>
  )
}

function BreadCard({ bread, qty, onChange, disabled }: { bread: Bread; qty: number; onChange: (v: number) => void; disabled: boolean }) {
  const max = Math.min(bread.remaining, bread.maxPerOrder)
  const low = !bread.soldOut && bread.remaining <= 5
  return (
    <li className={`flex gap-3 rounded-2xl bg-white p-3 shadow-sm ring-1 ring-sand/60 ${bread.soldOut ? 'opacity-70' : ''}`}>
      <div className="relative h-24 w-24 shrink-0 overflow-hidden rounded-xl bg-cream">
        <img src={bread.imageUrl} alt={bread.name} className={`h-full w-full object-cover ${bread.soldOut ? 'grayscale' : ''}`} />
        {bread.soldOut && <span className="absolute inset-0 flex items-center justify-center bg-cocoa/55 text-sm font-extrabold text-ivory">품절</span>}
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <p className="font-bold">{bread.name}</p>
        <p className="line-clamp-2 text-xs text-brown/75">{bread.description}</p>
        <div className="mt-auto flex items-end justify-between pt-2">
          <div>
            <p className="tabular text-sm font-bold">{won(bread.price)}</p>
            {bread.soldOut ? (
              <p className="text-xs font-semibold text-burgundy">{bread.produced === 0 ? '곧 구워져 나와요' : '이번 회차 품절'}</p>
            ) : (
              <p className={`tabular text-xs font-semibold ${low ? 'text-burgundy' : 'text-leaf'}`}>남은 수량 {bread.remaining}개</p>
            )}
          </div>
          <QtyStepper value={qty} max={max} onChange={onChange} disabled={disabled || bread.soldOut} />
        </div>
      </div>
    </li>
  )
}

function ReserveSheet({ items, total, waiting, onClose, onFailed }: {
  items: { bread: Bread; qty: number }[]; total: number; waiting: number; onClose: () => void; onFailed: () => void
}) {
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [loading, setLoading] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const toast = useToast()
  const navigate = useNavigate()
  const valid = name.trim().length > 0 && /^\d{4}$/.test(phone)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!valid || loading) return
    setLoading(true)
    setErr(null)
    try {
      const r = await api.reserve({
        customerName: name.trim(),
        phoneLast4: phone,
        items: items.map((i) => ({ breadId: i.bread.id, quantity: i.qty })),
      })
      saveMyTicket(r.ticketNo, r.bizDate, r.requestKey)
      toast('success', `예약 완료! 대기번호 ${r.ticketNo}번`)
      navigate(`/customer/ticket/${r.ticketNo}?new=1&day=${r.bizDate}`)
    } catch (e) {
      const msg = e instanceof ApiError ? e.message : '예약에 실패했습니다.'
      setErr(msg)
      toast('error', msg)
      onFailed()
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-cocoa/40" onClick={onClose}>
      <form onSubmit={submit} onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-t-3xl bg-ivory px-5 pt-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-lg font-extrabold">예약 확인</h3>
          <button type="button" aria-label="닫기" onClick={onClose} className="rounded-lg p-1 text-brown"><X className="h-5 w-5" /></button>
        </div>

        <ul className="divide-y divide-sand rounded-2xl bg-white px-4 ring-1 ring-sand/60">
          {items.map(({ bread, qty }) => (
            <li key={bread.id} className="tabular flex justify-between py-2.5 text-sm">
              <span>{bread.name} × {qty}</span><span className="font-semibold">{won(bread.price * qty)}</span>
            </li>
          ))}
          <li className="tabular flex justify-between py-3 text-sm font-extrabold">
            <span>현장 결제 예정 금액</span><span className="text-burgundy">{won(total)}</span>
          </li>
        </ul>

        <div className="mt-4 grid grid-cols-5 gap-2">
          <label className="col-span-3 text-xs font-semibold text-brown">이름
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={20} placeholder="홍길동"
              className="mt-1 w-full rounded-xl border border-sand bg-white px-3 py-2.5 text-base outline-none focus:border-burgundy" />
          </label>
          <label className="col-span-2 text-xs font-semibold text-brown">휴대폰 뒤 4자리
            <input value={phone} onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(0, 4))} inputMode="numeric" placeholder="1234"
              className="tabular mt-1 w-full rounded-xl border border-sand bg-white px-3 py-2.5 text-base outline-none focus:border-burgundy" />
          </label>
        </div>

        <div className="mt-3 space-y-1 rounded-xl bg-cream px-4 py-3 text-xs text-brown">
          <p className="flex items-center gap-1.5"><Users className="h-3.5 w-3.5" />지금 예약하면 앞에 약 {waiting}팀이 기다리고 있어요.</p>
          <p className="flex items-center gap-1.5"><CreditCard className="h-3.5 w-3.5" />결제: 매장 수령 시 현장 결제 (앱 결제 없음)</p>
        </div>

        {err && <p className="mt-3 text-sm font-semibold text-burgundy">{err}</p>}

        <Button type="submit" className="mt-4 h-12 w-full text-base" loading={loading} disabled={!valid}>
          {loading ? '예약 처리 중' : '예약 확정하고 대기번호 받기'}
        </Button>
      </form>
    </div>
  )
}

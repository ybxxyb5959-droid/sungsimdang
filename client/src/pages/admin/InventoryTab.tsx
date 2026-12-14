import { useCallback, useEffect, useState } from 'react'
import { Flame, History } from 'lucide-react'
import { api, ApiError } from '../../lib/api'
import { timeKST, won } from '../../lib/format'
import { Button, useToast } from '../../components/ui'
import type { Bread, Dashboard, Production } from '../../lib/types'

export default function InventoryTab({ dash, refresh }: { dash: Dashboard; refresh: () => void }) {
  const [history, setHistory] = useState<Production[]>([])
  const open = dash.day?.status === 'OPEN'

  const loadHistory = useCallback(() => {
    api.productions().then(setHistory).catch(() => {})
  }, [])
  useEffect(() => { loadHistory() }, [loadHistory, dash.day?.id])

  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_340px]">
      <div className="space-y-3">
        {!open && <p className="rounded-xl bg-cocoa px-4 py-3 text-sm text-ivory">영업이 마감되어 생산 등록을 할 수 없습니다. 상단에서 새 영업일을 시작하세요.</p>}
        <ul className="grid gap-3 sm:grid-cols-2">
          {dash.breads.map((b) => <BreadStock key={b.id} bread={b} open={open} onDone={() => { refresh(); loadHistory() }} />)}
        </ul>
      </div>
      <aside className="rounded-2xl bg-white p-4 ring-1 ring-sand/60">
        <h3 className="mb-2 flex items-center gap-1.5 font-bold"><History className="h-4 w-4" />오늘 생산 이력</h3>
        {history.length === 0 && <p className="py-6 text-center text-sm text-brown/60">등록된 생산 회차가 없습니다.</p>}
        <ul className="divide-y divide-sand text-sm">
          {history.map((p) => (
            <li key={p.id} className="tabular flex items-center justify-between py-2">
              <span><b>{p.breadName}</b> <span className="text-brown/70">{p.roundNo}회차</span></span>
              <span className="text-right">+{p.quantity}개 <span className="ml-1 text-xs text-brown/60">{timeKST(p.createdAt)}</span></span>
            </li>
          ))}
        </ul>
      </aside>
    </div>
  )
}

function BreadStock({ bread, open, onDone }: { bread: Bread; open: boolean; onDone: () => void }) {
  const [qty, setQty] = useState('')
  const [loading, setLoading] = useState(false)
  const toast = useToast()
  const n = Number(qty)
  const valid = Number.isInteger(n) && n >= 1 && n <= 1000
  const pct = bread.produced ? Math.round((bread.reserved / bread.produced) * 100) : 0

  async function submit() {
    if (!valid) return
    setLoading(true)
    try {
      const r = await api.addProduction(bread.id, n)
      toast('success', `${r.breadName} ${r.roundNo}회차 ${r.quantity}개 등록`)
      setQty('')
      onDone()
    } catch (e) {
      toast('error', e instanceof ApiError ? e.message : '생산 등록 실패')
    } finally {
      setLoading(false)
    }
  }

  return (
    <li className="rounded-2xl bg-white p-4 ring-1 ring-sand/60">
      <div className="flex items-center gap-3">
        <img src={bread.imageUrl} alt="" className="h-14 w-14 rounded-xl bg-cream object-cover" />
        <div className="flex-1">
          <p className="font-bold">{bread.name}</p>
          <p className="tabular text-xs text-brown/70">{won(bread.price)} · 1인 최대 {bread.maxPerOrder}개 · {bread.rounds}회차까지 생산</p>
        </div>
        {bread.soldOut && <span className="rounded-full bg-burgundy px-2 py-0.5 text-xs font-bold text-ivory">품절</span>}
      </div>
      <div className="tabular mt-3 grid grid-cols-3 gap-2 text-center">
        <div className="rounded-xl bg-cream py-2"><p className="text-[11px] text-brown/80">생산</p><p className="text-lg font-extrabold">{bread.produced}</p></div>
        <div className="rounded-xl bg-cream py-2"><p className="text-[11px] text-brown/80">예약</p><p className="text-lg font-extrabold">{bread.reserved}</p></div>
        <div className={`rounded-xl py-2 ${bread.soldOut ? 'bg-burgundy text-ivory' : 'bg-leaf/10 text-leaf'}`}><p className="text-[11px]">잔여</p><p className="text-lg font-extrabold">{bread.remaining}</p></div>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-cream"><div className="h-full bg-burgundy" style={{ width: `${pct}%` }} /></div>
      <div className="mt-3 flex gap-2">
        <input value={qty} onChange={(e) => setQty(e.target.value.replace(/\D/g, '').slice(0, 4))} inputMode="numeric" placeholder="이번 회차 생산수량"
          disabled={!open} className="tabular min-w-0 flex-1 rounded-xl border border-sand px-3 py-2 text-sm outline-none focus:border-burgundy disabled:bg-cream" />
        <Button onClick={submit} loading={loading} disabled={!open || !valid}><Flame className="h-4 w-4" />{bread.rounds + 1}회차 등록</Button>
      </div>
    </li>
  )
}

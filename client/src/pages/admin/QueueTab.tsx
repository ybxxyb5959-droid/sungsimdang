import { useState } from 'react'
import { BellRing, CheckCheck, Smartphone, Store } from 'lucide-react'
import { api, ApiError } from '../../lib/api'
import { timeKST, won } from '../../lib/format'
import { Button, StatusBadge, useToast } from '../../components/ui'
import type { Dashboard, Ticket, TicketStatus } from '../../lib/types'

const FILTERS: { key: 'ACTIVE' | 'ALL' | TicketStatus; label: string }[] = [
  { key: 'ACTIVE', label: '진행 중' },
  { key: 'WAITING', label: '대기' },
  { key: 'CALLED', label: '호출' },
  { key: 'COMPLETED', label: '수령 완료' },
  { key: 'CANCELLED', label: '예약 취소' },
  { key: 'ALL', label: '전체' },
]

export default function QueueTab({ dash, refresh }: { dash: Dashboard; refresh: () => void }) {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['key']>('ACTIVE')
  const [busyId, setBusyId] = useState<number | null>(null)
  const toast = useToast()
  const open = dash.day?.status === 'OPEN'

  const tickets = dash.tickets.filter((t) =>
    filter === 'ALL' ? true : filter === 'ACTIVE' ? (t.status === 'WAITING' || t.status === 'CALLED') : t.status === filter)
  const nextWaiting = dash.tickets.find((t) => t.status === 'WAITING')

  async function cancelOnsite(t: Ticket) {
    if (!window.confirm(`현장 ${t.ticketNo}번 예약 전체를 취소하고 재고를 복구할까요? 취소 후에는 되돌릴 수 없습니다.`)) return
    setBusyId(t.id)
    try {
      await api.cancelOnsite(t.id)
      toast('success', `현장 ${t.ticketNo}번 예약이 취소되었습니다.`)
    } catch (e) {
      toast('error', e instanceof ApiError ? e.message : '예약 취소 실패')
    } finally {
      refresh()
      setBusyId(null)
    }
  }

  async function change(t: Ticket, status: 'CALLED' | 'COMPLETED') {
    setBusyId(t.id)
    try {
      await api.setStatus(t.id, status)
      toast('success', status === 'CALLED' ? `${t.ticketNo}번 손님을 호출했습니다.` : `${t.ticketNo}번 수령 완료 (현장 결제 ${won(t.totalAmount)})`)
      refresh()
    } catch (e) {
      toast('error', e instanceof ApiError ? e.message : '상태 변경 실패')
      refresh()
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="대기" value={dash.queue.waiting} />
        <Stat label="호출 중" value={dash.queue.called} accent />
        <Stat label="수령 완료" value={dash.queue.completed} />
        <Stat label="현재 호출 번호" value={dash.queue.currentCalledNo ?? '-'} />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {FILTERS.map((f) => (
          <button key={f.key} onClick={() => setFilter(f.key)}
            className={`rounded-full px-3.5 py-1.5 text-sm font-semibold ${filter === f.key ? 'bg-cocoa text-ivory' : 'bg-white text-brown ring-1 ring-sand'}`}>{f.label}</button>
        ))}
        <div className="ml-auto">
          {nextWaiting && open && (
            <Button loading={busyId === nextWaiting.id} onClick={() => change(nextWaiting, 'CALLED')}>
              <BellRing className="h-4 w-4" />다음 번호 호출 ({nextWaiting.ticketNo}번)
            </Button>
          )}
        </div>
      </div>

      <div className="overflow-x-auto rounded-2xl bg-white ring-1 ring-sand/60">
        <table className="w-full min-w-[760px] text-sm">
          <thead className="bg-cream text-left text-xs text-brown">
            <tr>
              <th className="px-4 py-2.5">번호</th><th className="px-2">경로</th><th className="px-2">손님</th>
              <th className="px-2">예약 빵</th><th className="px-2 text-right">결제 예정</th><th className="px-2">접수</th>
              <th className="px-2">상태</th><th className="px-4 text-right">처리</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-sand/70">
            {tickets.length === 0 && (
              <tr><td colSpan={8} className="py-10 text-center text-brown/60">해당하는 대기표가 없습니다.</td></tr>
            )}
            {tickets.map((t) => (
              <tr key={t.id} className={t.status === 'CALLED' ? 'bg-burgundy/5' : ''}>
                <td className="tabular px-4 py-3 text-2xl font-black">{t.ticketNo}</td>
                <td className="px-2">
                  <span className="inline-flex items-center gap-1 rounded-md bg-cream px-2 py-0.5 text-xs font-semibold text-brown">
                    {t.channel === 'MOBILE' ? <Smartphone className="h-3.5 w-3.5" /> : <Store className="h-3.5 w-3.5" />}
                    {t.channel === 'MOBILE' ? '모바일' : '현장'}
                  </span>
                </td>
                <td className="px-2"><p className="font-semibold">{t.customerName}</p><p className="tabular text-xs text-brown/70">{t.phoneLast4}</p></td>
                <td className="px-2 text-xs">{t.items.map((i) => `${i.name} ${i.quantity}`).join(', ')}</td>
                <td className="tabular px-2 text-right font-semibold">{won(t.totalAmount)}</td>
                <td className="tabular px-2 text-xs text-brown/80">{timeKST(t.createdAt)}</td>
                <td className="px-2"><StatusBadge status={t.status} /></td>
                <td className="px-4 text-right">
                  {t.status === 'WAITING' && (
                    <Button variant="secondary" className="py-1.5" disabled={!open} loading={busyId === t.id} onClick={() => change(t, 'CALLED')}>
                      <BellRing className="h-4 w-4" />호출
                    </Button>
                  )}
                  {t.status === 'CALLED' && (
                    <Button variant="success" className="py-1.5" disabled={!open} loading={busyId === t.id} onClick={() => change(t, 'COMPLETED')}>
                      <CheckCheck className="h-4 w-4" />결제·수령 완료
                    </Button>
                  )}
                  {open && t.channel === 'ONSITE' && (t.status === 'WAITING' || t.status === 'CALLED') && (
                    <Button variant="danger" className="ml-2 py-1.5" disabled={busyId !== null} onClick={() => cancelOnsite(t)}>
                      예약 취소
                    </Button>
                  )}
                  {t.status === 'COMPLETED' && <span className="tabular text-xs text-brown/70">{timeKST(t.completedAt)} 수령</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-brown/60">모바일·현장 손님이 하나의 대기열에 번호순으로 표시됩니다. 3초마다 자동 갱신.</p>
    </div>
  )
}

function Stat({ label, value, accent }: { label: string; value: number | string; accent?: boolean }) {
  return (
    <div className={`rounded-2xl p-4 ${accent ? 'bg-burgundy text-ivory' : 'bg-white ring-1 ring-sand/60'}`}>
      <p className={`text-xs font-medium ${accent ? 'text-ivory/80' : 'text-brown/80'}`}>{label}</p>
      <p className="tabular mt-1 text-3xl font-extrabold">{value}</p>
    </div>
  )
}

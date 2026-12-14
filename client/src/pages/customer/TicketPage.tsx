import { useState } from 'react'
import { cancellationKey } from './myTicket'
import CallToast from "./CallToast"
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft, BellRing, Check, CreditCard, PartyPopper, RefreshCw, Users } from 'lucide-react'
import { api } from '../../lib/api'
import { usePolling } from '../../lib/usePolling'
import { CHANNEL_LABEL, timeKST, won } from '../../lib/format'
import { Button, ErrorBox, Spinner, StatusBadge, useToast } from '../../components/ui'
import type { TicketStatus } from '../../lib/types'

const STEPS: { key: TicketStatus; label: string }[] = [
  { key: 'WAITING', label: '대기' },
  { key: 'CALLED', label: '호출' },
  { key: 'COMPLETED', label: '수령 완료' },
]

export default function TicketPage() {
  const { no } = useParams()
  const [sp] = useSearchParams()
  const ticketNo = Number(no)
  const { data: snapshot, error: fetchError, updatedAt, refresh } = usePolling(() => api.ticket(ticketNo), 3000, Number.isInteger(ticketNo) && ticketNo > 0)
  const mismatch = snapshot && sp.has('day') && sp.get('day') !== snapshot.bizDate
  const t = mismatch ? null : snapshot
  const error = mismatch ? '영업일이 변경되었습니다. 대기번호를 다시 확인하세요.' : fetchError
  const closed = t?.dayStatus === 'CLOSED'
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const cancelled = t?.status === 'CANCELLED'
  const key = t && !closed && t.channel === 'MOBILE' && (t.status === 'WAITING' || t.status === 'CALLED')
    ? cancellationKey(t.ticketNo, t.bizDate) : null

  const onsite = t && !closed && t.channel === 'ONSITE' && (t.status === 'WAITING' || t.status === 'CALLED')

  async function cancel() {
    if (!t || (!key && !onsite) || busy) return
    const code = onsite ? window.prompt('현장 접수 때 받은 취소 코드 10자리를 입력하세요. 코드가 없으면 직원에게 요청하세요.')?.trim() : null
    if (onsite && !code) return
    if (code && !/^[a-fA-F0-9]{10}$/.test(code)) {
      toast('error', '취소 코드 10자리를 확인하세요.')
      return
    }
    if (!window.confirm(`${t.ticketNo}번 예약을 취소할까요? 예약한 빵 전체가 재고로 돌아가며 대기번호는 복구할 수 없습니다.`)) return
    setBusy(true)
    try {
      if (code) await api.cancelByCode(t.ticketNo, t.bizDate, code)
      else if (key) await api.cancelTicket(t.ticketNo, t.bizDate, key)
      toast('success', '예약이 취소되었습니다.')
    } catch (e) {
      toast('error', e instanceof Error ? e.message : '취소에 실패했습니다.')
    } finally {
      await refresh()
      setBusy(false)
    }
  }

  const stepIdx = t ? STEPS.findIndex((s) => s.key === t.status) : 0

  return (
    <div className="mx-auto min-h-dvh max-w-md px-5 pb-10">
      {t && !closed && <CallToast key={t.bizDate + ":" + t.ticketNo} ticketNo={t.ticketNo} bizDate={t.bizDate} status={t.status} />}
      <header className="flex items-center justify-between py-3">
        <Link to="/customer" className="flex items-center gap-1 text-sm font-semibold text-brown"><ArrowLeft className="h-4 w-4" />빵 목록</Link>
        <button onClick={refresh} className="flex items-center gap-1 text-xs text-brown/70"><RefreshCw className="h-3.5 w-3.5" />{updatedAt ? updatedAt.toLocaleTimeString('ko-KR', { hour12: false }) : ''}</button>
      </header>

      {error && <ErrorBox message={error} onRetry={refresh} />}
      {!t && !error && <Spinner />}

      {t && (
        <div className="space-y-4">
          {closed && <p>마감된 영업일의 최종 상태입니다.</p>}
          {!closed && sp.get('new') && t.status === 'WAITING' && (
            <p className="rounded-xl bg-leaf/10 px-4 py-2.5 text-center text-sm font-semibold text-leaf">예약이 완료되었습니다. 이 화면을 저장해 두세요.</p>
          )}

          <section className={`rounded-3xl p-6 text-center shadow-sm ${t.status === 'CALLED' ? 'bg-burgundy text-ivory' : 'bg-white ring-1 ring-sand/60'}`}>
            <p className={`text-sm font-semibold ${t.status === 'CALLED' ? 'text-ivory/80' : 'text-brown/80'}`}>{t.bizDate} · {CHANNEL_LABEL[t.channel]} 접수 · {t.customerName}님</p>
            <p className="tabular mt-2 text-8xl font-black leading-none tracking-tight">{t.ticketNo}</p>
            <p className={`mt-1 text-sm ${t.status === 'CALLED' ? 'text-ivory/80' : 'text-brown/70'}`}>대기번호</p>
            <div className="mt-4">
              {t.status === 'WAITING' && (
                <p className="flex items-center justify-center gap-2 text-lg font-bold">
                  <Users className="h-5 w-5 text-burgundy" />내 앞 대기 <span className="tabular text-3xl font-black text-burgundy">{t.waitingAhead}</span>명
                </p>
              )}
              {!closed && t.status === 'CALLED' && (
                <p className="flex items-center justify-center gap-2 text-xl font-extrabold"><BellRing className="h-6 w-6 animate-bounce" />차례입니다! 픽업 카운터로 와주세요</p>
              )}
              {cancelled && <p className="text-lg font-bold text-burgundy">예약이 취소되었습니다.</p>}
              {t.status === 'COMPLETED' && (
                <p className="flex items-center justify-center gap-2 text-lg font-bold text-leaf"><PartyPopper className="h-5 w-5" />수령이 완료되었습니다. 감사합니다</p>
              )}
            </div>
          </section>

          {!cancelled && <ol className="flex items-center rounded-2xl bg-white px-4 py-3 ring-1 ring-sand/60">
            {STEPS.map((s, i) => (
              <li key={s.key} className="flex flex-1 items-center last:flex-none">
                <span className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold ${i <= stepIdx ? 'bg-burgundy text-ivory' : 'bg-cream text-brown/60'}`}>
                  {i < stepIdx ? <Check className="h-4 w-4" /> : i + 1}
                </span>
                <span className={`ml-1.5 text-xs font-semibold ${i <= stepIdx ? 'text-cocoa' : 'text-brown/50'}`}>{s.label}</span>
                {i < STEPS.length - 1 && <span className={`mx-2 h-0.5 flex-1 rounded ${i < stepIdx ? 'bg-burgundy' : 'bg-sand'}`} />}
              </li>
            ))}
          </ol>}

          <section className="grid grid-cols-2 gap-3 text-center">
            <div className="rounded-2xl bg-cream p-3">
              <p className="text-xs text-brown/80">현재 호출 번호</p>
              <p className="tabular text-2xl font-extrabold">{t.queue.currentCalledNo ?? '-'}</p>
            </div>
            <div className="rounded-2xl bg-cream p-3">
              <p className="text-xs text-brown/80">전체 대기</p>
              <p className="tabular text-2xl font-extrabold">{t.queue.waiting}팀</p>
            </div>
          </section>

          <section className="rounded-2xl bg-white p-4 ring-1 ring-sand/60">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="font-bold">예약한 빵</h3>
              <StatusBadge status={t.status} />
            </div>
            <ul className="divide-y divide-sand text-sm">
              {t.items.map((i) => (
                <li key={i.breadId} className="tabular flex justify-between py-2"><span>{i.name} × {i.quantity}</span><span>{won(i.unitPrice * i.quantity)}</span></li>
              ))}
            </ul>
            <div className="mt-2 flex items-center justify-between border-t border-sand pt-3">
              <span className="flex items-center gap-1 text-sm font-bold"><CreditCard className="h-4 w-4" />{cancelled ? '결제 금액' : t.paymentStatus === 'PAID' ? '결제 완료' : '현장 결제 예정'}</span>
              <span className="tabular text-lg font-extrabold text-burgundy">{won(t.totalAmount)}</span>
            </div>
            <p className="mt-2 text-xs text-brown/70">접수 {timeKST(t.createdAt)} · 호출 {timeKST(t.calledAt)} · 수령 {timeKST(t.completedAt)}</p>
          </section>
          {(key || onsite) && (
            <Button variant="danger" className="h-12 w-full" loading={busy} onClick={cancel}>
              예약 취소
            </Button>
          )}
          <p className="text-center text-xs text-brown/60">이 화면은 3초마다 자동으로 새로고침됩니다.</p>
        </div>
      )}
    </div>
  )
}

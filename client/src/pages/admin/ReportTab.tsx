import { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { api, ApiError } from '../../lib/api'
import { CHANNEL_LABEL, timeKST, won } from '../../lib/format'
import { ErrorBox, Spinner, StatusBadge } from '../../components/ui'
import type { DailyReport, DayListItem } from '../../lib/types'

export default function ReportTab({ currentDate }: { currentDate?: string }) {
  const [days, setDays] = useState<DayListItem[]>([])
  const [date, setDate] = useState<string | undefined>(currentDate)
  const [report, setReport] = useState<DailyReport | null>(null)
  const [loading, setLoading] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [tick, setTick] = useState(0)

  useEffect(() => {
    api.days().then((d) => {
      setDays(d)
      setDate((cur) => cur ?? d[0]?.bizDate)
    }).catch((e) => setErr(e instanceof ApiError ? e.message : '영업일 목록 조회 실패'))
  }, [tick])

  useEffect(() => {
    if (!date) return
    let active = true
    setReport(null)
    setLoading(true)
    setErr(null)
    api.report(date).then(r => { if (active) setReport(r) })
      .catch((e) => { if (active) setErr(e instanceof ApiError ? e.message : "내역 조회 실패") })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [date, tick])

  const t = report?.totals

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <label className="text-sm font-semibold text-brown">영업일</label>
        <select value={date ?? ''} onChange={(e) => setDate(e.target.value)} className="tabular rounded-xl border border-sand bg-white px-3 py-2 text-sm">
          {days.map((d) => <option key={d.id} value={d.bizDate}>{d.bizDate} · {d.status === 'OPEN' ? '영업 중' : '마감'} · {d.ticketCount}건</option>)}
        </select>
        <button onClick={() => setTick((x) => x + 1)} className="flex items-center gap-1 rounded-xl px-3 py-2 text-sm font-semibold text-brown hover:bg-cream">
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />새로고침
        </button>
        {report && <span className={`ml-auto rounded-full px-3 py-1 text-xs font-bold ${report.day.status === 'OPEN' ? 'bg-leaf/10 text-leaf' : 'bg-cocoa text-ivory'}`}>
          {report.day.status === 'OPEN' ? '영업 중 (집계 진행 중)' : `마감 ${timeKST(report.day.closedAt)}`}
        </span>}
      </div>

      {err && <ErrorBox message={err} onRetry={() => setTick((x) => x + 1)} />}
      {!report && loading && <Spinner />}

      {report && t && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Card label="총 대기번호" value={`${t.tickets}건`} sub={`모바일 ${t.mobile} · 현장 ${t.onsite}`} />
            <Card label="수령 완료 / 미수령" value={`${t.completed} / ${t.notPickedUp}`} sub={`취소 ${t.cancelled}건 제외`} />
            <Card label="생산 · 예약 · 잔여" value={`${t.produced} · ${t.reserved} · ${t.remaining}`} sub="빵 개수 합계" />
            <Card label="결제 완료 / 예약 금액" value={won(t.paidSales)} sub={`예약 총액 ${won(t.expectedSales)}`} />
          </div>

          <section className="overflow-x-auto rounded-2xl bg-white ring-1 ring-sand/60">
            <h3 className="px-4 pt-3 font-bold">빵별 수량</h3>
            <table className="tabular mt-2 w-full min-w-[560px] text-sm">
              <thead className="bg-cream text-left text-xs text-brown">
                <tr><th className="px-4 py-2">빵</th><th className="px-2 text-right">생산 회차</th><th className="px-2 text-right">생산</th><th className="px-2 text-right">예약</th><th className="px-2 text-right">수령</th><th className="px-4 text-right">잔여</th></tr>
              </thead>
              <tbody className="divide-y divide-sand/70">
                {report.breads.map((b) => (
                  <tr key={b.breadId}>
                    <td className="px-4 py-2.5 font-semibold">{b.name}</td><td className="px-2 text-right">{b.rounds}</td>
                    <td className="px-2 text-right">{b.produced}</td><td className="px-2 text-right font-bold text-burgundy">{b.reserved}</td>
                    <td className="px-2 text-right">{b.pickedUp}</td><td className="px-4 text-right">{b.remaining}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section className="overflow-x-auto rounded-2xl bg-white ring-1 ring-sand/60">
            <h3 className="px-4 pt-3 font-bold">대기번호별 최종 상태</h3>
            <table className="mt-2 w-full min-w-[720px] text-sm">
              <thead className="bg-cream text-left text-xs text-brown">
                <tr><th className="px-4 py-2">번호</th><th className="px-2">경로</th><th className="px-2">손님</th><th className="px-2">빵</th><th className="px-2 text-right">금액</th><th className="px-2">접수/호출/수령</th><th className="px-4">최종 상태</th></tr>
              </thead>
              <tbody className="divide-y divide-sand/70">
                {report.tickets.length === 0 && <tr><td colSpan={7} className="py-8 text-center text-brown/60">대기 내역이 없습니다.</td></tr>}
                {report.tickets.map((x) => (
                  <tr key={x.id}>
                    <td className="tabular px-4 py-2 text-lg font-black">{x.ticketNo}</td>
                    <td className="px-2 text-xs">{CHANNEL_LABEL[x.channel]}</td>
                    <td className="px-2">{x.customerName} <span className="tabular text-xs text-brown/60">{x.phoneLast4}</span></td>
                    <td className="px-2 text-xs">{x.items.map((i) => `${i.name} ${i.quantity}`).join(', ')}</td>
                    <td className="tabular px-2 text-right">{won(x.totalAmount)}</td>
                    <td className="tabular px-2 text-xs text-brown/80">{timeKST(x.createdAt)} / {timeKST(x.calledAt)} / {timeKST(x.completedAt)}</td>
                    <td className="px-4"><StatusBadge status={x.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </>
      )}
    </div>
  )
}

function Card({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="rounded-2xl bg-white p-4 ring-1 ring-sand/60">
      <p className="text-xs font-medium text-brown/80">{label}</p>
      <p className="tabular mt-1 text-xl font-extrabold">{value}</p>
      <p className="text-xs text-brown/60">{sub}</p>
    </div>
  )
}

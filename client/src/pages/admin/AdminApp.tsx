import { useEffect, useState, type FormEvent } from 'react'
import { ClipboardList, Croissant, History, LogOut, Lock, Power, PowerOff, UserPlus } from 'lucide-react'
import { api, ApiError, auth } from '../../lib/api'
import { usePolling } from '../../lib/usePolling'
import { Button, ErrorBox, Spinner, useToast } from '../../components/ui'
import QueueTab from './QueueTab'
import OnsiteTab from './OnsiteTab'
import InventoryTab from './InventoryTab'
import ReportTab from './ReportTab'
import type { Dashboard } from '../../lib/types'

export default function AdminApp() {
  const [token, setToken] = useState(auth.get())
  useEffect(() => {
    const onLogout = () => setToken(null)
    window.addEventListener('breadturn:logout', onLogout)
    return () => window.removeEventListener('breadturn:logout', onLogout)
  }, [])
  if (!token) return <Login onLogin={(t) => { auth.set(t); setToken(t) }} />
  return <AdminShell onLogout={() => { auth.clear(); setToken(null) }} />
}

function Login({ onLogin }: { onLogin: (t: string) => void }) {
  const [username, setUsername] = useState('admin')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setLoading(true)
    setErr(null)
    try {
      const r = await api.login(username, password)
      onLogin(r.token)
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : '로그인 실패')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="flex min-h-dvh items-center justify-center px-5">
      <form onSubmit={submit} className="w-full max-w-sm rounded-3xl bg-white p-7 shadow-sm ring-1 ring-sand/60">
        <p className="text-2xl font-extrabold text-burgundy">빵차례</p>
        <p className="mt-1 flex items-center gap-1 text-sm text-brown/80"><Lock className="h-4 w-4" />직원 · 운영자 로그인</p>
        <label className="mt-6 block text-xs font-semibold text-brown">아이디
          <input value={username} onChange={(e) => setUsername(e.target.value)} className="mt-1 w-full rounded-xl border border-sand px-3 py-2.5 outline-none focus:border-burgundy" />
        </label>
        <label className="mt-3 block text-xs font-semibold text-brown">비밀번호
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus className="mt-1 w-full rounded-xl border border-sand px-3 py-2.5 outline-none focus:border-burgundy" />
        </label>
        {err && <p className="mt-3 text-sm font-semibold text-burgundy">{err}</p>}
        <Button type="submit" className="mt-5 h-11 w-full" loading={loading} disabled={!username || !password}>로그인</Button>
      </form>
    </div>
  )
}

const TABS = [
  { key: 'queue', label: '통합 대기열', icon: ClipboardList },
  { key: 'onsite', label: '현장 접수', icon: UserPlus },
  { key: 'inventory', label: '생산 · 재고', icon: Croissant },
  { key: 'report', label: '영업 내역', icon: History },
] as const
type TabKey = (typeof TABS)[number]['key']

function AdminShell({ onLogout }: { onLogout: () => void }) {
  const [tab, setTab] = useState<TabKey>('queue')
  const dash = usePolling(api.dashboard, 3000)
  const d = dash.data

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-20 border-b border-sand bg-ivory/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3 px-5 py-3">
          <div className="mr-auto">
            <p className="text-lg font-extrabold text-burgundy">빵차례 <span className="text-sm font-bold text-brown">운영</span></p>
            <p className="text-xs text-brown/80">{d?.store.name ?? ''}</p>
          </div>
          {d && <DayControl dash={d} onChanged={dash.refresh} />}
          <button onClick={onLogout} className="flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold text-brown hover:bg-cream">
            <LogOut className="h-4 w-4" />로그아웃
          </button>
        </div>
        <nav className="mx-auto flex max-w-6xl gap-1 overflow-x-auto px-3">
          {TABS.map(({ key, label, icon: Icon }) => (
            <button key={key} onClick={() => setTab(key)}
              className={`flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2.5 text-sm font-semibold ${tab === key ? 'border-burgundy text-burgundy' : 'border-transparent text-brown/70 hover:text-cocoa'}`}>
              <Icon className="h-4 w-4" />{label}
              {key === 'queue' && d && d.queue.waiting > 0 && <span className="tabular rounded-full bg-burgundy px-1.5 text-[11px] text-ivory">{d.queue.waiting}</span>}
            </button>
          ))}
        </nav>
      </header>

      <main className="mx-auto max-w-6xl px-5 py-5">
        {dash.error && <div className="mb-4"><ErrorBox message={dash.error} onRetry={dash.refresh} /></div>}
        {!d && !dash.error && <Spinner />}
        {d?.stockPolicy && <StockSummary dash={d} />}
        {d && tab === 'queue' && <QueueTab dash={d} refresh={dash.refresh} />}
        {d && tab === 'onsite' && <OnsiteTab dash={d} refresh={dash.refresh} />}
        {d && tab === 'inventory' && <InventoryTab dash={d} refresh={dash.refresh} />}
        {tab === 'report' && <ReportTab key={d?.day?.id + "-" + d?.day?.status} currentDate={d?.day?.bizDate} />}
      </main>
    </div>
  )
}

function StockSummary({ dash }: { dash: Dashboard }) {
  const { produced, remaining, depletionRate, reason } = dash.stockPolicy
  const notice = dash.day?.status !== 'OPEN' ? '영업 마감'
    : reason === 'NO_PRODUCTION' ? '자동 제한 · 생산량 0개'
    : reason === 'LIMIT_REACHED' ? '자동 제한 · 소진율 80% 이상'
    : reason === 'NO_WHOLE_UNIT' ? '자동 제한 · 1개 예약 시 80% 초과'
    : dash.mobileEnabled ? '모바일 예약 가능' : '모바일 예약 수동 OFF'
  return (
    <div className="tabular mb-4 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl bg-cream px-4 py-3 text-sm font-semibold text-brown">
      <span>총 생산량 {produced}개</span>
      <span>남은 재고 {remaining}개</span>
      <span>소진율 {depletionRate === null ? '—' : `${Math.floor(depletionRate * 100) / 100}%`}</span>
      <span className="text-burgundy">{notice}</span>
    </div>
  )
}

function todayKST() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date())
}

function DayControl({ dash, onChanged }: { dash: Dashboard; onChanged: () => void }) {
  const toast = useToast()
  const [loading, setLoading] = useState(false)
  const [date, setDate] = useState(todayKST())
  const day = dash.day
  const open = day?.status === 'OPEN'

  async function toggleMobile() {
    if (!open || loading) return
    setLoading(true)
    try {
      const { enabled } = await api.setMobile(day.id, !dash.mobileEnabled)
      toast('success', enabled ? '모바일 예약 수동 설정을 ON으로 변경했습니다.' : '모바일 예약을 중지했습니다.')
    } catch (e) {
      toast('error', e instanceof ApiError ? e.message : '모바일 예약 설정 실패')
    } finally {
      await onChanged()
      setLoading(false)
    }
  }

  async function closeDay() {
    const pending = dash.queue.waiting + dash.queue.called
    const msg = pending > 0
      ? `아직 수령하지 않은 대기표가 ${pending}건 있습니다.\n마감하면 신규 예약이 막히고 해당 대기표는 현재 상태로 기록됩니다. 마감할까요?`
      : `${day?.bizDate} 영업을 마감할까요? 마감 후에는 신규 예약이 차단됩니다.`
    if (!window.confirm(msg)) return
    setLoading(true)
    try {
      await api.closeDay()
      toast('success', '영업이 마감되었습니다.')
      onChanged()
    } catch (e) {
      toast('error', e instanceof ApiError ? e.message : '마감 실패')
    } finally {
      setLoading(false)
    }
  }

  async function openDay() {
    if (!window.confirm(`${date} 영업을 시작할까요? 대기번호는 1번부터, 재고는 0부터 시작합니다.`)) return
    setLoading(true)
    try {
      await api.openDay(date)
      toast('success', `${date} 영업을 시작했습니다.`)
      onChanged()
    } catch (e) {
      toast('error', e instanceof ApiError ? e.message : '영업 시작 실패')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className={`tabular rounded-full px-3 py-1 text-xs font-bold ${open ? 'bg-leaf/10 text-leaf' : 'bg-cocoa text-ivory'}`}>
        {day ? `${day.bizDate} ${open ? '영업 중' : '마감'}` : '영업일 없음'}
      </span>
      <button type="button" role="switch" aria-label="모바일 예약" aria-checked={open && dash.mobileEnabled}
        disabled={!open || loading} onClick={toggleMobile}
        className="flex items-center gap-2 rounded-xl border border-sand bg-white px-3 py-2 text-xs font-bold text-brown disabled:opacity-50">
        모바일 수동 허용 {open && dash.mobileEnabled ? 'ON' : 'OFF'}
        <span className={`h-5 w-9 rounded-full p-0.5 transition-colors ${open && dash.mobileEnabled ? 'bg-leaf' : 'bg-brown/40'}`}>
          <span className={`block h-4 w-4 rounded-full bg-white transition-transform ${open && dash.mobileEnabled ? 'translate-x-4' : ''}`} />
        </span>
      </button>
      {open ? (
        <Button variant="danger" className="py-1.5" loading={loading} onClick={closeDay}><PowerOff className="h-4 w-4" />영업 마감</Button>
      ) : (
        <>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="rounded-lg border border-sand bg-white px-2 py-1.5 text-xs" />
          <Button className="py-1.5" loading={loading} onClick={openDay}><Power className="h-4 w-4" />영업 시작</Button>
        </>
      )}
    </div>
  )
}

import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowLeft, Search } from 'lucide-react'
import { api, ApiError } from '../../lib/api'
import { Button } from '../../components/ui'

export default function LookupPage() {
  const [no, setNo] = useState('')
  const [loading, setLoading] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const navigate = useNavigate()

  async function submit(e: FormEvent) {
    e.preventDefault()
    const n = Number(no)
    if (!Number.isInteger(n) || n <= 0) return setErr('대기번호를 숫자로 입력하세요.')
    setLoading(true)
    setErr(null)
    try {
      const ticket = await api.ticket(n) // 존재 확인
      navigate(`/customer/ticket/${n}?day=${ticket.bizDate}`)
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : '조회에 실패했습니다.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="mx-auto min-h-dvh max-w-md px-5">
      <header className="py-3">
        <Link to="/customer" className="flex items-center gap-1 text-sm font-semibold text-brown"><ArrowLeft className="h-4 w-4" />빵 목록</Link>
      </header>
      <form onSubmit={submit} className="mt-6 rounded-3xl bg-white p-6 ring-1 ring-sand/60">
        <h1 className="text-xl font-extrabold">대기번호 조회</h1>
        <p className="mt-1 text-sm text-brown/80">현장에서 받은 번호도 조회할 수 있어요.</p>
        <input value={no} onChange={(e) => setNo(e.target.value.replace(/\D/g, '').slice(0, 5))} inputMode="numeric" placeholder="예: 12" autoFocus
          className="tabular mt-5 w-full rounded-2xl border border-sand bg-ivory px-4 py-4 text-center text-4xl font-black outline-none focus:border-burgundy" />
        {err && <p className="mt-3 text-sm font-semibold text-burgundy">{err}</p>}
        <Button type="submit" className="mt-4 h-12 w-full text-base" loading={loading} disabled={!no}>
          <Search className="h-5 w-5" /> 내 상태 확인
        </Button>
      </form>
    </div>
  )
}

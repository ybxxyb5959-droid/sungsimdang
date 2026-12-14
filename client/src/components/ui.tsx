import { createContext, useCallback, useContext, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { CheckCircle2, Loader2, Minus, Plus, XCircle } from 'lucide-react'
import type { TicketStatus } from '../lib/types'
import { STATUS_LABEL } from '../lib/format'

// ---------- Button (로딩 상태 내장) ----------
type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'success'
const variants: Record<Variant, string> = {
  primary: 'bg-burgundy text-ivory hover:bg-burgundy-dark disabled:bg-sand disabled:text-brown/60',
  secondary: 'bg-cream text-cocoa border border-sand hover:bg-sand/60 disabled:opacity-50',
  ghost: 'text-brown hover:bg-cream disabled:opacity-40',
  danger: 'bg-white text-burgundy border border-burgundy/40 hover:bg-burgundy/5 disabled:opacity-50',
  success: 'bg-leaf text-white hover:bg-leaf/90 disabled:opacity-50',
}

export function Button({
  variant = 'primary', loading = false, className = '', children, disabled, ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; loading?: boolean }) {
  return (
    <button
      {...rest}
      disabled={disabled || loading}
      className={`inline-flex items-center justify-center gap-1.5 rounded-xl px-4 py-2.5 text-sm font-semibold transition-colors ${variants[variant]} ${className}`}
    >
      {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
      {children}
    </button>
  )
}

export function Spinner({ label = '불러오는 중' }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-10 text-sm text-brown/70">
      <Loader2 className="h-5 w-5 animate-spin" /> {label}
    </div>
  )
}

// ---------- 수량 선택 ----------
export function QtyStepper({ value, max, onChange, disabled }: { value: number; max: number; onChange: (v: number) => void; disabled?: boolean }) {
  return (
    <div className="inline-flex items-center rounded-xl border border-sand bg-white">
      <button type="button" aria-label="수량 감소" className="p-2 text-brown disabled:text-sand" disabled={disabled || value <= 0} onClick={() => onChange(value - 1)}>
        <Minus className="h-4 w-4" />
      </button>
      <span className="tabular w-7 text-center text-sm font-bold">{value}</span>
      <button type="button" aria-label="수량 증가" className="p-2 text-brown disabled:text-sand" disabled={disabled || value >= max} onClick={() => onChange(value + 1)}>
        <Plus className="h-4 w-4" />
      </button>
    </div>
  )
}

// ---------- 상태 배지 ----------
const badge: Record<TicketStatus, string> = {
  WAITING: 'bg-cream text-brown border-sand',
  CALLED: 'bg-burgundy text-ivory border-burgundy',
  CANCELLED: 'bg-cream text-brown border-sand',
  COMPLETED: 'bg-leaf/10 text-leaf border-leaf/30',
}
export function StatusBadge({ status, className = '' }: { status: TicketStatus; className?: string }) {
  return <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-bold ${badge[status]} ${className}`}>{STATUS_LABEL[status]}</span>
}

// ---------- 토스트 (성공/실패 알림) ----------
type Toast = { id: number; kind: 'success' | 'error'; message: string }
const ToastCtx = createContext<(kind: Toast['kind'], message: string) => void>(() => {})
export const useToast = () => useContext(ToastCtx)

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  const push = useCallback((kind: Toast['kind'], message: string) => {
    const id = Date.now() + Math.random()
    setToasts((t) => [...t, { id, kind, message }])
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3200)
  }, [])
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 top-3 z-50 flex flex-col items-center gap-2 px-4" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`pointer-events-auto flex max-w-md items-center gap-2 rounded-xl px-4 py-3 text-sm font-medium shadow-lg ${t.kind === 'success' ? 'bg-cocoa text-ivory' : 'bg-burgundy text-ivory'}`}>
            {t.kind === 'success' ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <XCircle className="h-4 w-4 shrink-0" />}
            {t.message}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  )
}

export function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl border border-burgundy/30 bg-burgundy/5 px-4 py-3 text-sm text-burgundy">
      <span>{message}</span>
      {onRetry && <button className="font-semibold underline" onClick={onRetry}>다시 시도</button>}
    </div>
  )
}

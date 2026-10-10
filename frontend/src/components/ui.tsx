import type { ReactNode } from 'react'
import type { SessionStatus } from '../api/types'

export function Card({ title, children, className = '' }: { title?: string; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-lg border border-neutral-200 bg-white p-4 ${className}`}>
      {title && <h2 className="text-sm font-medium text-neutral-600 mb-3">{title}</h2>}
      {children}
    </section>
  )
}

export function Stat({ label, value, unit }: { label: string; value: string | number; unit?: string }) {
  return (
    <div>
      <div className="text-xs text-neutral-500">{label}</div>
      <div className="text-2xl font-semibold tabular-nums">
        {value}
        {unit && <span className="text-sm font-normal text-neutral-500 ml-1">{unit}</span>}
      </div>
    </div>
  )
}

const statusStyle: Record<SessionStatus, { bg: string; label: string }> = {
  queued: { bg: 'bg-neutral-100 text-neutral-700', label: 'Queued' },
  processing: { bg: 'bg-blue-50 text-blue-800', label: 'Processing' },
  needs_retake: { bg: 'bg-amber-50 text-amber-800', label: 'Retake needed' },
  complete: { bg: 'bg-green-50 text-green-800', label: 'Complete' },
  failed: { bg: 'bg-red-50 text-red-800', label: 'Failed' },
}

export function StatusBadge({ status }: { status: SessionStatus }) {
  const s = statusStyle[status]
  return <span className={`inline-block rounded px-2 py-0.5 text-xs font-medium ${s.bg}`}>{s.label}</span>
}

export const exerciseLabel = (e: string) => e.replace('_', ' ').replace(/^\w/, (c) => c.toUpperCase())

export const fmtDate = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

export function Button({
  children,
  onClick,
  disabled,
  variant = 'primary',
  type = 'button',
}: {
  children: ReactNode
  onClick?: () => void
  disabled?: boolean
  variant?: 'primary' | 'secondary'
  type?: 'button' | 'submit'
}) {
  const base = 'rounded-md px-3 py-1.5 text-sm font-medium disabled:opacity-50 disabled:cursor-not-allowed'
  const v =
    variant === 'primary'
      ? 'bg-[var(--series-1)] text-white hover:brightness-95'
      : 'border border-neutral-300 bg-white hover:bg-neutral-50'
  return (
    <button type={type} onClick={onClick} disabled={disabled} className={`${base} ${v}`}>
      {children}
    </button>
  )
}

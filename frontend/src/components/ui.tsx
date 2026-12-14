import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { SessionStatus } from '../api/types'
import Icon from './Icon'

// ---- layout pieces ------------------------------------------------------------

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        {/* A short bronze rule over the title, as on a gallery label. */}
        <span aria-hidden="true" className="mb-5 block h-px w-10 bg-sand-strong/50" />
        <h1 className="text-[2.3rem] font-normal leading-[1.1] tracking-[-0.01em] text-ink sm:text-[2.6rem]">{title}</h1>
        {subtitle && <p className="mt-3 max-w-2xl text-base leading-relaxed text-neutral-600">{subtitle}</p>}
      </div>
      {actions && <div className="ml-auto flex items-center gap-2">{actions}</div>}
    </div>
  )
}

/** The small link above a page title that leads back to the list it came from. */
export function BackLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className="inline-flex items-center gap-1 font-ui text-[0.8rem] font-medium text-neutral-500 no-underline hover:text-brand-strong">
      <Icon name="arrowLeft" size={15} />
      {children}
    </Link>
  )
}

export function Card({
  title,
  action,
  children,
  tone = 'plain',
  className = '',
}: {
  title?: string
  action?: ReactNode
  children: ReactNode
  /** `danger` is for the one thing on a page that must not be missed. */
  tone?: 'plain' | 'danger'
  className?: string
}) {
  const surface = tone === 'danger' ? 'border-red-300 bg-red-50' : 'border-line bg-white shadow-card'
  return (
    <section className={`rounded-2xl border p-6 sm:p-8 ${surface} ${className}`}>
      {(title || action) && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          {title && <h2 className="text-[1.35rem] font-normal leading-snug text-ink">{title}</h2>}
          {action}
        </div>
      )}
      {children}
    </section>
  )
}

export function Stat({ label, value, unit }: { label: string; value: string | number; unit?: string }) {
  return (
    <div>
      <div className="eyebrow">{label}</div>
      <div className="mt-2 text-[2.4rem] font-normal leading-none tabular-nums text-ink">
        {value}
        {/* A degree sign keeps to its number, in the same face; a word unit sits small beside it. */}
        {unit === '°' ? (
          <span className="text-neutral-400">°</span>
        ) : (
          unit && <span className="ml-1 font-ui text-[0.85rem] font-medium text-neutral-500">{unit}</span>
        )}
      </div>
    </div>
  )
}

type Tone = 'neutral' | 'info' | 'ok' | 'warn' | 'danger'
/** Quiet badges, for the usual state of a thing: grey text after a small dot, no pill.
 *  `done` (a teal dot) is for "finished as expected", `muted` for "nothing to say". */
type BadgeTone = Tone | 'done' | 'muted'

const toneStyle: Record<Tone, string> = {
  neutral: 'bg-neutral-100 text-neutral-700 ring-neutral-200',
  info: 'bg-brand-soft text-brand-strong ring-brand/20',
  ok: 'bg-teal-soft text-teal-strong ring-teal/25',
  warn: 'bg-amber-50 text-amber-900 ring-amber-600/25',
  danger: 'bg-red-50 text-red-800 ring-red-600/20',
}

const quietDot: Record<'done' | 'muted', string> = { done: 'bg-teal', muted: 'bg-neutral-300' }

export function Badge({ tone = 'neutral', children }: { tone?: BadgeTone; children: ReactNode }) {
  if (tone === 'done' || tone === 'muted') {
    return (
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap font-ui text-[0.75rem] font-medium text-neutral-500">
        <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${quietDot[tone]}`} />
        {children}
      </span>
    )
  }
  return (
    <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 font-ui text-[0.72rem] font-semibold ring-1 ring-inset ${toneStyle[tone]}`}>
      {children}
    </span>
  )
}

const noticeStyle: Record<Tone, string> = {
  neutral: 'border-sand-line bg-sand text-neutral-800',
  info: 'border-brand/25 bg-brand-soft text-neutral-800',
  ok: 'border-teal/30 bg-teal-soft text-teal-strong',
  warn: 'border-amber-300 bg-amber-50 text-amber-900',
  danger: 'border-red-300 bg-red-50 text-red-900',
}

/** A message that sits in the page: a hint, a warning, a saved confirmation. */
export function Notice({ tone = 'info', children, role }: { tone?: Tone; children: ReactNode; role?: 'status' | 'alert' }) {
  return (
    <div role={role} className={`rounded-xl border px-4 py-3 text-sm leading-relaxed ${noticeStyle[tone]}`}>
      {children}
    </div>
  )
}

export function ErrorText({ error }: { error: unknown }) {
  if (!error) return null
  return (
    <p role="alert" className="text-sm font-medium text-red-700">
      {error instanceof Error ? error.message : String(error)}
    </p>
  )
}

export function Loading({ what = 'Loading' }: { what?: string }) {
  return (
    <p className="flex items-center gap-2 text-sm text-neutral-500" role="status">
      <span className="h-4 w-4 animate-spin rounded-full border-2 border-neutral-300 border-t-brand" aria-hidden="true" />
      {what}…
    </p>
  )
}

/** What a list shows when it has nothing in it yet: a line of text and what to do next. */
export function Empty({ children, action, art }: { children: ReactNode; action?: ReactNode; art?: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-neutral-300 bg-neutral-50 px-4 py-8 text-center">
      {art && <div className="mb-3 flex justify-center">{art}</div>}
      <p className="mx-auto max-w-md text-sm leading-relaxed text-neutral-600">{children}</p>
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  )
}

// ---- status ---------------------------------------------------------------------

// Only what needs the patient's attention is coloured; a finished session is quiet.
const statusStyle: Record<SessionStatus, { tone: BadgeTone; label: string }> = {
  queued: { tone: 'muted', label: 'Queued' },
  processing: { tone: 'info', label: 'Processing' },
  needs_retake: { tone: 'warn', label: 'Retake needed' },
  complete: { tone: 'done', label: 'Complete' },
  failed: { tone: 'danger', label: 'Failed' },
}

export function StatusBadge({ status }: { status: SessionStatus }) {
  const s = statusStyle[status]
  return <Badge tone={s.tone}>{s.label}</Badge>
}

// ---- controls -------------------------------------------------------------------

type Variant = 'primary' | 'secondary' | 'danger' | 'quiet'

// Primary actions are navy, the colour of the frame; the logo blue is kept for
// links and for the measurements, so it stands for "your numbers".
const buttonBase =
  'inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 font-ui text-[0.82rem] font-semibold tracking-[0.01em] transition-colors ' +
  'disabled:cursor-not-allowed disabled:opacity-45'
const buttonVariant: Record<Variant, string> = {
  primary: 'bg-navy text-white hover:bg-navy-soft',
  secondary: 'border border-neutral-300 bg-white text-ink hover:border-navy/40 hover:bg-neutral-50',
  danger: 'border border-red-300 bg-white text-red-700 hover:bg-red-50',
  quiet: 'text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900',
}

export function Button({
  children,
  onClick,
  disabled,
  variant = 'primary',
  type = 'button',
  className = '',
  pressed,
}: {
  children: ReactNode
  onClick?: () => void
  disabled?: boolean
  variant?: Variant
  type?: 'button' | 'submit'
  className?: string
  /** For a button that switches something on and off: whether it is on. */
  pressed?: boolean
}) {
  return (
    <button type={type} onClick={onClick} disabled={disabled} aria-pressed={pressed} className={`${buttonBase} ${buttonVariant[variant]} ${className}`}>
      {children}
    </button>
  )
}

/** A choice between a few named views, shown as one row of buttons. */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: { value: T; label: string }[]
  value: T
  onChange: (value: T) => void
  label: string
}) {
  return (
    <div role="group" aria-label={label} className="inline-flex max-w-full flex-wrap gap-1 rounded-xl bg-neutral-100 p-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === value}
          onClick={() => onChange(o.value)}
          className={`rounded-lg px-3 py-1.5 text-[0.8rem] font-semibold transition-colors ${
            o.value === value ? 'bg-white text-ink shadow-sm ring-1 ring-line' : 'text-neutral-600 hover:text-ink'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** A link that looks like a button (for navigation, not actions). */
export function ButtonLink({ to, children, variant = 'primary' }: { to: string; children: ReactNode; variant?: Variant }) {
  return (
    <Link to={to} className={`${buttonBase} ${buttonVariant[variant]} no-underline`}>
      {children}
    </Link>
  )
}

/** A labelled form control; `hint` explains it, in grey, under the control. */
export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block text-sm font-medium text-neutral-800">
      {label}
      {children}
      {hint && <span className="mt-1.5 block text-xs font-normal leading-relaxed text-neutral-500">{hint}</span>}
    </label>
  )
}

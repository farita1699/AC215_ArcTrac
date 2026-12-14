import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode, type Ref } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import type { SessionStatus } from '../api/types'
import Icon from './Icon'

// ---- layout pieces ------------------------------------------------------------

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        <h1 className="text-[1.85rem] font-semibold leading-tight tracking-tight text-ink">{title}</h1>
        {subtitle && <p className="mt-1.5 max-w-2xl text-[0.98rem] leading-relaxed text-neutral-600">{subtitle}</p>}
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
  step,
  action,
  children,
  tone = 'plain',
  flush = false,
  id,
  className = '',
}: {
  title?: string
  /** For a card that is one step of a sequence: its number, drawn before the title. */
  step?: number
  action?: ReactNode
  children: ReactNode
  /** `danger` is for the one thing on a page that must not be missed. */
  tone?: 'plain' | 'danger'
  /** No padding around the content, for a table that runs from edge to edge. */
  flush?: boolean
  /** For a card that a link on the page jumps to. */
  id?: string
  className?: string
}) {
  // A clean sheet: the page's background drawing stays in the margins around it.
  const surface = tone === 'danger' ? 'border-red-300 bg-red-50' : 'border-line bg-surface shadow-card'
  return (
    <section id={id} className={`rounded-xl border ${flush ? 'overflow-hidden' : 'p-5 sm:p-6'} ${surface} ${className}`}>
      {(title || action) && (
        <div className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-2 ${flush ? 'border-b border-line px-5 py-3.5 sm:px-6' : 'mb-4'}`}>
          {title && (
            <h2 className="flex items-center gap-2.5 text-[1.15rem] font-semibold leading-snug text-ink">
              {step != null && (
                <>
                  <span aria-hidden="true" className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-frame font-ui text-[0.78rem] font-semibold text-white">
                    {step}
                  </span>
                  <span className="sr-only">{step}.</span>{' '}
                </>
              )}
              {title}
            </h2>
          )}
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
      <div className="mt-1 text-[1.9rem] font-semibold leading-none tabular-nums text-ink">
        {value}
        {unit && <span className="ml-0.5 text-base font-normal text-neutral-500">{unit}</span>}
      </div>
    </div>
  )
}

type Tone = 'neutral' | 'info' | 'ok' | 'warn' | 'danger'

const toneStyle: Record<Tone, string> = {
  neutral: 'bg-neutral-100 text-neutral-700 ring-neutral-200',
  info: 'bg-brand-soft text-brand-strong ring-brand/20',
  ok: 'bg-teal-soft text-teal-strong ring-teal/25',
  warn: 'bg-amber-50 text-amber-900 ring-amber-600/25',
  danger: 'bg-red-50 text-red-800 ring-red-600/20',
}

export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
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
    <p className="flex items-center gap-2 font-ui text-[0.85rem] text-neutral-500" role="status">
      <span className="h-4 w-4 animate-spin rounded-full border-2 border-neutral-300 border-t-brand" aria-hidden="true" />
      {what}…
    </p>
  )
}

/** A list or a table that is being fetched: grey lines where its rows will be. */
export function LoadingRows({ rows = 4 }: { rows?: number }) {
  return (
    <div role="status" className="space-y-3 p-5 sm:p-6">
      <span className="sr-only">Loading…</span>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} aria-hidden="true" className="h-8 animate-pulse rounded-md bg-neutral-100" />
      ))}
    </div>
  )
}

/** What a list shows when it has nothing in it yet: what is missing and what to do next. */
export function Empty({ title, children, action, art }: { title?: string; children: ReactNode; action?: ReactNode; art?: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-neutral-300 bg-neutral-50/70 px-4 py-9 text-center">
      {art && <div className="mb-3 flex justify-center">{art}</div>}
      {title && <p className="mb-1 text-[1.05rem] font-semibold text-ink">{title}</p>}
      <p className="mx-auto max-w-md text-sm leading-relaxed text-neutral-600">{children}</p>
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  )
}

/** The mark next to a button whose saving worked. */
export function Saved({ children = 'Saved.' }: { children?: ReactNode }) {
  return (
    <span role="status" className="inline-flex items-center gap-1.5 font-ui text-[0.82rem] font-semibold text-teal-strong">
      <Icon name="check" size={15} />
      {children}
    </span>
  )
}

/** A page or a record that is not there, with the way back. */
export function Missing({ children, back }: { children: ReactNode; back?: ReactNode }) {
  return (
    <div className="space-y-3">
      {back}
      <Notice tone="danger" role="alert">{children}</Notice>
    </div>
  )
}

// ---- status ---------------------------------------------------------------------

const statusStyle: Record<SessionStatus, { tone: Tone; label: string }> = {
  queued: { tone: 'neutral', label: 'Queued' },
  processing: { tone: 'info', label: 'Processing' },
  needs_retake: { tone: 'warn', label: 'Retake needed' },
  complete: { tone: 'ok', label: 'Complete' },
  failed: { tone: 'danger', label: 'Failed' },
}

export function StatusBadge({ status }: { status: SessionStatus }) {
  const s = statusStyle[status]
  return <Badge tone={s.tone}>{s.label}</Badge>
}

// ---- controls -------------------------------------------------------------------

type Variant = 'primary' | 'secondary' | 'danger' | 'destructive' | 'quiet'

const buttonBase =
  'inline-flex items-center justify-center gap-2 rounded-lg px-3.5 py-2 font-ui text-[0.82rem] font-semibold transition-colors ' +
  'disabled:cursor-not-allowed disabled:opacity-50'
const buttonVariant: Record<Variant, string> = {
  primary: 'bg-brand text-white shadow-sm hover:bg-brand-strong',
  secondary: 'border border-neutral-300 bg-white text-neutral-800 shadow-sm hover:border-neutral-400 hover:bg-neutral-50',
  danger: 'border border-red-300 bg-white text-red-700 shadow-sm hover:bg-red-50',
  destructive: 'bg-red-700 text-white shadow-sm hover:bg-red-800',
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
  ref,
}: {
  children: ReactNode
  onClick?: () => void
  disabled?: boolean
  variant?: Variant
  type?: 'button' | 'submit'
  className?: string
  /** For a button that switches something on and off: whether it is on. */
  pressed?: boolean
  ref?: Ref<HTMLButtonElement>
}) {
  return (
    <button ref={ref} type={type} onClick={onClick} disabled={disabled} aria-pressed={pressed} className={`${buttonBase} ${buttonVariant[variant]} ${className}`}>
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

/** Asks before something is removed for good. Shown while the question is open:
 *  the page under it is dimmed and out of reach, Escape and "cancel" both leave
 *  things as they are, and the keyboard goes back to where it was afterwards. */
export function ConfirmDialog({
  title,
  children,
  confirmLabel,
  cancelLabel = 'Cancel',
  onConfirm,
  onCancel,
}: {
  title: string
  children: ReactNode
  /** What pressing the button does, in its own words: "Delete session". */
  confirmLabel: string
  cancelLabel?: string
  onConfirm: () => void
  onCancel: () => void
}) {
  const id = useId()
  const cancel = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const before = document.activeElement as HTMLElement
    cancel.current!.focus() // the safe answer is the one under the hand
    return () => before.focus()
  }, [])

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    event.stopPropagation() // a key pressed here is not for the page or the panel behind
    if (event.key === 'Escape') onCancel()
    if (event.key !== 'Tab') return
    // Tab goes round the dialog's own buttons and not out to the page behind it.
    const buttons = event.currentTarget.querySelectorAll('button')
    const [from, to] = event.shiftKey ? [0, buttons.length - 1] : [buttons.length - 1, 0]
    if (document.activeElement === buttons[from]) {
      event.preventDefault()
      buttons[to].focus()
    }
  }

  // On the body, so that no card or panel around the button that asked can clip it.
  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-frame/50 p-4 sm:items-center"
      onClick={(event) => {
        event.stopPropagation()
        onCancel()
      }}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-text`}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={onKeyDown}
        className="w-full max-w-md animate-rise rounded-xl border border-line bg-surface p-5 text-left shadow-raised sm:p-6"
      >
        <h2 id={`${id}-title`} className="font-serif text-[1.2rem] font-semibold leading-snug text-ink">{title}</h2>
        <div id={`${id}-text`} className="mt-2 font-serif text-[0.95rem] font-normal leading-relaxed text-neutral-700">{children}</div>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button ref={cancel} type="button" onClick={onCancel} className={`${buttonBase} ${buttonVariant.secondary}`}>
            {cancelLabel}
          </button>
          <Button variant="destructive" onClick={onConfirm}>{confirmLabel}</Button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

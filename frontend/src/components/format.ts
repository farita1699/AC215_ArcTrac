// Words, dates and shared class names used across pages. Kept apart from ui.tsx so
// that file exports only components.

export const inputClass =
  'mt-1.5 block w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 font-ui text-[0.85rem] font-normal text-ink ' +
  'placeholder:text-neutral-400 disabled:bg-neutral-50 disabled:text-neutral-500'

/** The parts of a data table (Sessions, the therapist's patient list), for a
 *  table that runs from edge to edge of a `flush` card. */
export const table = {
  table: 'w-full border-collapse text-[0.92rem]',
  head: 'border-b border-line bg-neutral-50 text-left font-ui text-[0.76rem] text-neutral-600',
  th: 'whitespace-nowrap px-3 py-2.5 font-semibold first:pl-5 last:pr-5 sm:first:pl-6 sm:last:pr-6',
  row: 'border-b border-line/70 transition-colors last:border-0 hover:bg-brand-soft/50',
  td: 'px-3 py-3 first:pl-5 last:pr-5 sm:first:pl-6 sm:last:pr-6',
}

// The interface is in English, so dates are too, whatever the browser's language.
export const LOCALE = 'en-US'

export const exerciseLabel = (e: string) => e.replace('_', ' ').replace(/^\w/, (c) => c.toUpperCase())

export const phaseLabel = (phase: string) => {
  const n = /^phase_(\d)$/.exec(phase)
  return n ? `Phase ${n[1]}` : phase.replace(/_/g, ' ')
}

export const fmtDate = (iso: string) =>
  new Date(iso).toLocaleString(LOCALE, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

/** A calendar date ("2026-12-02") as local text. Not through `new Date(iso)`,
 *  which reads it as UTC midnight and can land on the day before. */
export function fmtDay(day: string, withYear = true): string {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString(LOCALE, {
    month: 'short',
    day: 'numeric',
    ...(withYear ? { year: 'numeric' } : {}),
  })
}

/** Whole weeks from a calendar date to today (never negative). */
export function weeksSince(day: string): number {
  const [y, m, d] = day.split('-').map(Number)
  const days = Math.floor((Date.now() - new Date(y, m - 1, d).getTime()) / 86_400_000)
  return Math.max(0, Math.floor(days / 7))
}

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

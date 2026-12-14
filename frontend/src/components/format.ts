// Words, dates and shared class names used across pages. Kept apart from ui.tsx so
// that file exports only components.

import type { RoadmapStage, SessionStatus } from '../api/types'

export const inputClass =
  'mt-1.5 block w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 font-ui text-[0.85rem] font-normal text-ink ' +
  'placeholder:text-neutral-400 disabled:bg-neutral-50 disabled:text-neutral-500'

// The interface is in English, so dates are too, whatever the browser's language.
export const LOCALE = 'en-US'

export const exerciseLabel = (e: string) => e.replace('_', ' ').replace(/^\w/, (c) => c.toUpperCase())

export const phaseLabel = (phase: string) => {
  const n = /^phase_(\d)$/.exec(phase)
  return n ? `Phase ${n[1]}` : phase.replace(/_/g, ' ')
}

export const fmtDate = (iso: string) =>
  new Date(iso).toLocaleString(LOCALE, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

/** The day of a moment, without the time: "Dec 1". For the axis of a chart. */
export const fmtShortDay = (iso: string) => new Date(iso).toLocaleDateString(LOCALE, { month: 'short', day: 'numeric' })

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

/** The weeks a stage of recovery covers, in words; the last stage has no end. */
export const stageWeeks = (s: RoadmapStage) => (s.to_week == null ? `From week ${s.from_week}` : `Weeks ${s.from_week} to ${s.to_week}`)

export type Tone = 'neutral' | 'info' | 'ok' | 'warn' | 'danger'

/** What a session's status is called, and the tone of its badge. */
export const STATUS: Record<SessionStatus, { tone: Tone; label: string }> = {
  queued: { tone: 'neutral', label: 'Queued' },
  processing: { tone: 'info', label: 'Processing' },
  needs_retake: { tone: 'warn', label: 'Retake needed' },
  complete: { tone: 'ok', label: 'Complete' },
  failed: { tone: 'danger', label: 'Failed' },
}

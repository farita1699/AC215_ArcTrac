import type { ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from '../api/client'
import type { ExercisePlan, LiveSummary, MovementCheck, Session } from '../api/types'
import type { FormCheck } from '../live/form'
import { FORM_ORDER, FORM_TITLES, repsNamed } from '../live/messages'
import { bestPeak } from '../live/summary'
import ExerciseFigure, { ScaleKey } from './ExerciseFigure'
import RepBars from './RepBars'
import SessionReplay from './SessionReplay'
import { Badge, Card, Notice, Stat } from './ui'

const sentence = (text: string) => text.replace(/^\w/, (c) => c.toUpperCase())
const checkName = (key: string) => sentence(key.replace(/_/g, ' '))

/** Titles and cues of the movement checks, from the exercise guide, so the
 *  wording is the same everywhere. Empty until the guide has loaded. */
function useCheckWords() {
  const guide = useQuery({ queryKey: ['guide'], queryFn: api.exerciseGuide, staleTime: Infinity })
  const words = new Map<string, { title: string; cue: string }>()
  for (const exercise of guide.data?.exercises ?? []) for (const c of exercise.checks) words.set(c.check, c)
  return words
}

const LIVE_ENDINGS: Record<LiveSummary['ended'], string> = {
  target: 'The set was completed.',
  pause: 'The set ended after a long pause.',
  manual: 'The set was ended with the Finish button.',
  pain: '',
}

/** What live coaching counted while the recording was made. These numbers come
 *  from the patient's device and are shown beside the report, never in it. */
function LiveNotes({ live }: { live: LiveSummary }) {
  const words = useCheckWords()
  const order = (check: string) => (FORM_ORDER.indexOf(check as FormCheck) + 1) || FORM_ORDER.length + 1
  const points = Object.keys(live.faults)
    .filter((check) => live.faults[check].length > 0)
    .sort((a, b) => order(a) - order(b))
  const best = bestPeak(live.peaks_deg)

  return (
    <div className="space-y-3">
      {live.ended === 'pain' && (
        <Notice tone="warn">This set was stopped with the “Stop, I feel pain” button.</Notice>
      )}
      <p className="text-[0.95rem] leading-relaxed text-neutral-800">
        {live.reps} of {live.target_reps} repetitions counted
        {best !== null && (
          <>
            , best {best}°, target of {live.target_rom_deg}° reached in {live.target_hits} of {live.reps}
          </>
        )}
        . {LIVE_ENDINGS[live.ended]}
      </p>
      {live.peaks_deg.length > 0 && (
        <div className="max-w-md">
          <RepBars peaks={live.peaks_deg} targetDeg={live.target_rom_deg} className="h-20" />
          <p className="mt-1 font-ui text-[0.72rem] text-neutral-500">
            Each bar is one repetition as it was counted live. The dashed line is the target of {live.target_rom_deg}°.
          </p>
        </div>
      )}
      {points.length > 0 && (
        <div>
          <div className="font-ui text-sm font-semibold text-ink">Coaching points given</div>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-[0.95rem] text-neutral-700">
            {points.map((check) => (
              <li key={check}>
                {words.get(check)?.title ?? FORM_TITLES[check as FormCheck] ?? checkName(check)} (in{' '}
                {repsNamed(live.faults[check])})
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="font-ui text-[0.75rem] leading-relaxed text-neutral-500">
        Live estimates from the device that made the recording. The measurements, the movement checks and the score on
        this page come from the recording itself.
      </p>
    </div>
  )
}

/** The replay of the recording, with the movement checks in the words of the exercise guide. */
function Replay({ s, plan, series, checks }: { s: Session; plan?: ExercisePlan; series: number[]; checks: MovementCheck[] }) {
  const words = useCheckWords()
  return (
    <SessionReplay
      exercise={s.exercise}
      series={series}
      counted={s.metrics?.rep_count ?? 0}
      target={plan?.target_rom_deg}
      limit={plan?.max_rom_deg}
      checks={checks}
      checkName={(check) => words.get(check)?.title ?? checkName(check)}
    />
  )
}

function MovementChecks({ checks }: { checks: MovementCheck[] }) {
  const words = useCheckWords()

  return (
    <ul className="divide-y divide-line">
      {checks.map((c) => {
        const w = words.get(c.check)
        return (
          <li key={c.check} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 py-2.5 first:pt-0 last:pb-0">
            <div className="min-w-0 flex-1">
              <div className="font-semibold text-ink">{w?.title ?? checkName(c.check)}</div>
              {c.status === 'flagged' && (
                <p className="text-[0.95rem] leading-relaxed text-neutral-700">
                  {w?.cue}
                  {c.detail && ` Seen: ${c.detail}.`}
                  {c.reps?.length ? ` Seen in repetition${c.reps.length === 1 ? '' : 's'} ${c.reps.join(', ')}.` : ''}
                </p>
              )}
              {c.status === 'not_assessed' && c.reason && <p className="text-sm text-neutral-500">{sentence(c.reason)}.</p>}
            </div>
            {c.status === 'flagged' ? (
              <Badge tone="warn">Needs attention</Badge>
            ) : c.status === 'ok' ? (
              <Badge tone="ok">Looks good</Badge>
            ) : (
              <Badge>Not assessed</Badge>
            )}
          </li>
        )
      })}
    </ul>
  )
}

/** What the analysis found for one session: status, measurements, the angle
 *  through the recording, movement checks and the recommendation. `children`
 *  go under the recommendation (the patient's "send to my PT" controls);
 *  `banner` goes above its text (service notices); `after` is a card that
 *  follows the recommendation. */
export default function SessionReport({
  s,
  plan,
  banner,
  retake,
  after,
  children,
}: {
  s: Session
  plan?: ExercisePlan
  banner?: ReactNode
  retake?: ReactNode
  after?: ReactNode
  children?: ReactNode
}) {
  const m = s.metrics
  const r = s.recommendation
  const series = m?.raw.angle_series ?? []
  const checks = m?.raw.movement?.checks ?? []
  const done = s.status === 'complete'
  const showTrace = series.length > 1 && done
  const showChecks = checks.length > 0 && done
  // On a wide screen the report is two columns: what was measured, and what it
  // means. Each column stacks by itself, so a long recommendation leaves no gap
  // beside it. On a phone the cards come one after another, in `order`.
  const twoColumns = (!!m || showChecks || !!s.live_summary) && (showTrace || !!r || !!after)
  const column = twoColumns ? 'contents xl:flex xl:flex-col xl:gap-6' : 'contents'

  return (
    <>
      {(s.status === 'queued' || s.status === 'processing') && (
        <Card>
          <p className="flex items-center gap-2.5 text-[0.95rem] text-neutral-700" role="status">
            <span className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-neutral-300 border-t-brand" aria-hidden="true" />
            Analysing the recording… this page updates by itself.
          </p>
        </Card>
      )}
      {s.status === 'failed' && <Notice tone="danger">Analysis failed: {s.error_message}</Notice>}

      <div className={`flex flex-col gap-6 ${twoColumns ? 'xl:grid xl:grid-cols-2 xl:items-start' : ''}`}>
        <div className={column}>
          {m && (
            <Card title="Measurements" className="order-1 @container">
              <div className="grid gap-6 @sm:grid-cols-[9.5rem_minmax(0,1fr)] @sm:items-center @2xl:grid-cols-[11rem_minmax(0,1fr)]">
                <div className="mx-auto w-40 rounded-2xl bg-neutral-50 p-1.5 ring-1 ring-line @sm:w-full">
                  <ExerciseFigure
                    scale
                    exercise={s.exercise}
                    angle={m.peak_angle_deg}
                    target={plan?.target_rom_deg}
                    limit={plan?.max_rom_deg}
                    className="h-auto w-full"
                  />
                </div>
                <div>
                  <div className="grid grid-cols-2 gap-x-4 gap-y-5 @2xl:grid-cols-4">
                    <Stat label="Peak angle" value={m.peak_angle_deg.toFixed(0)} unit="°" />
                    <Stat label="Mean angle" value={m.mean_angle_deg.toFixed(0)} unit="°" />
                    <Stat label="Repetitions" value={m.rep_count} />
                    <Stat label="Recovery score" value={m.recovery_score?.toFixed(0) ?? '–'} unit="/100" />
                  </div>
                  <div className="mt-5 border-t border-line pt-4">
                    <ScaleKey reached={m.peak_angle_deg} target={plan?.target_rom_deg} limit={plan?.max_rom_deg} />
                    {plan && (
                      <p className="mt-3 text-[0.95rem] text-neutral-700">
                        Prescribed: {plan.target_reps} repetitions to {plan.target_rom_deg}°
                        {plan.max_rom_deg ? `, never past ${plan.max_rom_deg}°` : ''}.
                      </p>
                    )}
                    <p className="mt-1 font-ui text-[0.75rem] text-neutral-500">
                      Recording quality {(m.quality_score * 100).toFixed(0)}% · {m.quality_passed ? 'passed' : 'failed'} the quality check
                    </p>
                  </div>
                </div>
              </div>
            </Card>
          )}

          {s.status === 'needs_retake' && (
            <Card title="This recording needs a retake" className="order-1">
              <ul className="list-disc pl-5 text-sm text-amber-900">
                {(m?.raw.quality_issues?.length ? m.raw.quality_issues : ['The recording could not be analysed reliably.']).map((i) => (
                  <li key={i}>{i}</li>
                ))}
              </ul>
              {retake && <div className="mt-3">{retake}</div>}
            </Card>
          )}

          {showChecks && (
            <Card title="How the movement looked" className="order-3">
              <MovementChecks checks={checks} />
            </Card>
          )}

          {s.live_summary && (
            <Card title="During the recording: live coaching" className="order-4">
              <LiveNotes live={s.live_summary} />
            </Card>
          )}
        </div>

        <div className={column}>
          {showTrace && (
            <Card title="Shoulder angle through the recording" className="order-2">
              <Replay s={s} plan={plan} series={series} checks={checks} />
            </Card>
          )}

          {r && (
            <Card
              title={r.escalate ? 'Clinician review required' : 'Recommendation'}
              tone={r.escalate ? 'danger' : 'plain'}
              className="order-5"
            >
              {banner}
              <p className="mb-2 text-[1.1rem] font-semibold leading-snug text-ink">{r.summary}</p>
              <p className="whitespace-pre-line leading-relaxed text-neutral-800">{r.body}</p>
              {r.escalate && r.escalation_reason && <p className="mt-2 text-xs text-red-800">Reason: {r.escalation_reason}</p>}
              {r.citations.length > 0 && (
                <div className="mt-4 border-t border-line pt-3 text-[0.85rem] text-neutral-600">
                  <div className="eyebrow mb-1">Sources</div>
                  <ul className="space-y-0.5 italic">
                    {r.citations.map((c) => (
                      <li key={c.id}>
                        [{c.id}] {c.title}
                        {c.section ? `, ${c.section}` : ''}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {children}
            </Card>
          )}
          {after && <div className="order-6">{after}</div>}
        </div>
      </div>
    </>
  )
}

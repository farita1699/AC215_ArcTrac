import type { ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from '../api/client'
import type { ExercisePlan, MovementCheck, Session } from '../api/types'
import AngleTrace from './AngleTrace'
import ExerciseFigure, { ScaleKey } from './ExerciseFigure'
import { Badge, Card, Stat } from './ui'

const sentence = (text: string) => text.replace(/^\w/, (c) => c.toUpperCase())
const checkName = (key: string) => sentence(key.replace(/_/g, ' '))

function MovementChecks({ checks }: { checks: MovementCheck[] }) {
  // Titles and cues come from the exercise guide, so the wording is the same everywhere.
  const guide = useQuery({ queryKey: ['guide'], queryFn: api.exerciseGuide, staleTime: Infinity })
  const words = new Map<string, { title: string; cue: string }>()
  for (const exercise of guide.data?.exercises ?? []) for (const c of exercise.checks) words.set(c.check, c)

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
 *  `banner` goes above its text (service notices). */
export default function SessionReport({
  s,
  plan,
  banner,
  retake,
  children,
}: {
  s: Session
  plan?: ExercisePlan
  banner?: ReactNode
  retake?: ReactNode
  children?: ReactNode
}) {
  const m = s.metrics
  const r = s.recommendation
  const series = m?.raw.angle_series ?? []
  const checks = m?.raw.movement?.checks ?? []

  return (
    <>
      {(s.status === 'queued' || s.status === 'processing') && (
        <Card>
          <p className="text-sm text-neutral-600" role="status">
            Analysing the recording… this page updates by itself.
          </p>
        </Card>
      )}
      {s.status === 'failed' && (
        <Card>
          <p className="text-sm text-red-700">Analysis failed: {s.error_message}</p>
        </Card>
      )}

      {m && (
        <Card title="Measurements">
          <div className="grid gap-6 sm:grid-cols-[11rem_minmax(0,1fr)] sm:items-center">
            <div className="mx-auto w-40 rounded-2xl bg-neutral-50 p-1.5 ring-1 ring-line sm:w-full">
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
              <div className="grid grid-cols-2 gap-x-4 gap-y-5 lg:grid-cols-4">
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
        <Card title="This recording needs a retake">
          <ul className="list-disc pl-5 text-sm text-amber-900">
            {(m?.raw.quality_issues?.length ? m.raw.quality_issues : ['The recording could not be analysed reliably.']).map((i) => (
              <li key={i}>{i}</li>
            ))}
          </ul>
          {retake && <div className="mt-3">{retake}</div>}
        </Card>
      )}

      {series.length > 1 && s.status === 'complete' && (
        <Card title="Shoulder angle through the recording">
          <AngleTrace series={series} target={plan?.target_rom_deg} limit={plan?.max_rom_deg} />
        </Card>
      )}

      {checks.length > 0 && s.status === 'complete' && (
        <Card title="How the movement looked">
          <MovementChecks checks={checks} />
        </Card>
      )}

      {r && (
        <Card
          title={r.escalate ? 'Clinician review required' : 'Recommendation'}
          tone={r.escalate ? 'danger' : 'plain'}
        >
          {banner}
          <p className="mb-2 text-[1.1rem] font-semibold leading-snug text-ink">{r.summary}</p>
          <p className="whitespace-pre-line leading-relaxed text-neutral-800">{r.body}</p>
          {r.escalate && r.escalation_reason && <p className="mt-2 text-xs text-red-800">Reason: {r.escalation_reason}</p>}
          {r.citations.length > 0 && (
            <div className="mt-4 border-t border-line pt-3 text-[0.85rem] text-neutral-600">
              <div className="mb-1 font-ui text-[0.68rem] font-semibold uppercase tracking-[0.06em] text-neutral-500">Sources</div>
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
    </>
  )
}

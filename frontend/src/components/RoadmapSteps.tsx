import type { Roadmap, RoadmapStage } from '../api/types'
import Icon from './Icon'
import { Badge } from './ui'

const weeks = (s: RoadmapStage) => (s.to_week == null ? `From week ${s.from_week}` : `Weeks ${s.from_week} to ${s.to_week}`)

/** The stages of recovery as a line of steps: the ones behind the patient are
 *  ticked, the current one is marked. With no current stage (a therapist, or no
 *  surgery date) every step is drawn the same. `compact` leaves out the summaries. */
export default function RoadmapSteps({ roadmap, compact = false }: { roadmap: Roadmap; compact?: boolean }) {
  const current = roadmap.stages.findIndex((s) => s.key === roadmap.current_stage)

  return (
    <ol className="grid gap-x-4 gap-y-5 md:grid-cols-4">
      {roadmap.stages.map((s, i) => {
        const state = current < 0 ? 'plain' : i < current ? 'done' : i === current ? 'here' : 'ahead'
        const last = i === roadmap.stages.length - 1
        return (
          <li key={s.key} aria-current={state === 'here' ? 'step' : undefined} className="relative flex gap-3 md:block">
            {/* the line to the next step: beside the steps on a phone, above them on wide screens */}
            {!last && (
              <span
                aria-hidden="true"
                className={`absolute left-[0.8rem] top-7 -bottom-5 w-0.5 md:left-7 md:right-[-1rem] md:top-[0.8rem] md:bottom-auto md:h-0.5 md:w-auto ${
                  state === 'done' ? 'bg-teal' : 'bg-neutral-200'
                }`}
              />
            )}
            <span
              aria-hidden="true"
              className={`relative z-10 flex h-[1.7rem] w-[1.7rem] shrink-0 items-center justify-center rounded-full ${
                state === 'done'
                  ? 'bg-teal text-white'
                  : state === 'here'
                    ? 'bg-brand ring-4 ring-brand/20'
                    : 'border-2 border-neutral-300 bg-white'
              }`}
            >
              {state === 'done' && <Icon name="check" size={15} />}
              {state === 'here' && <span className="h-2 w-2 rounded-full bg-white" />}
            </span>
            <div className="min-w-0 md:mt-3 md:pr-2">
              <div className="font-ui text-[0.7rem] font-semibold uppercase tracking-[0.06em] text-neutral-500">{weeks(s)}</div>
              <div className={`mt-0.5 text-[1.02rem] font-semibold leading-snug ${state === 'ahead' ? 'text-neutral-600' : 'text-ink'}`}>
                {s.title}
              </div>
              {state === 'here' && (
                <div className="mt-1.5">
                  <Badge tone="info">You are here: week {roadmap.weeks_since_surgery}</Badge>
                </div>
              )}
              {!compact && <p className="mt-1.5 text-[0.92rem] leading-relaxed text-neutral-700">{s.summary}</p>}
            </div>
          </li>
        )
      })}
    </ol>
  )
}

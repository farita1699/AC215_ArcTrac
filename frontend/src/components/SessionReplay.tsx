import { useCallback, useMemo } from 'react'
import type { Exercise, MovementCheck } from '../api/types'
import AngleTrace from './AngleTrace'
import ExerciseFigure from './ExerciseFigure'
import Icon from './Icon'
import { findReps, flaggedReps, repAt } from './repMarks'
import { Button } from './ui'
import { useReplay } from './useReplay'

/** The recording of a session to go through again: the angle curve is a
 *  scrubber, and the figure beside it holds the arm where it was at the sample
 *  looked at. Dragging along the curve, the arrow keys, the Play button and the
 *  numbered buttons of the repetitions all move it.
 *
 *  The repetitions the analysis counted are shaded on the curve and numbered as
 *  the report numbers them; one that a movement check pointed at is amber, and
 *  the replay says which checks. When the repetitions cannot be placed on the
 *  curve (see findReps) the replay works without them. */
export default function SessionReplay({
  exercise,
  series,
  counted,
  target,
  limit,
  checks,
  checkName,
}: {
  exercise: Exercise
  series: number[]
  /** How many repetitions the analysis counted. */
  counted: number
  target?: number
  limit?: number | null
  checks: MovementCheck[]
  /** What a movement check is called, by its code. */
  checkName: (check: string) => string
}) {
  const reps = useMemo(() => findReps(series, counted, target ?? null) ?? [], [series, counted, target])
  const flagged = useMemo(() => flaggedReps(checks), [checks])
  const { at, playing, seek, toggle } = useReplay(series.length)

  const bands = useMemo(
    () => reps.map((rep, n) => ({ from: rep.start, to: rep.last, label: String(n + 1), flagged: flagged.has(n + 1) })),
    [reps, flagged],
  )
  // What a screen reader hears with the angle as the marker moves.
  const detail = useCallback(
    (i: number) => {
      const n = repAt(reps, i)
      if (n < 0) return 'between repetitions'
      return `repetition ${n + 1}${flagged.has(n + 1) ? ', needs attention' : ''}`
    },
    [reps, flagged],
  )

  const now = repAt(reps, at)
  const seen = now < 0 ? [] : (flagged.get(now + 1) ?? []).map(checkName)

  return (
    <div>
      <div className="mb-3 flex items-center gap-4">
        <div className="w-24 shrink-0 rounded-2xl bg-neutral-50 p-1 ring-1 ring-line">
          <ExerciseFigure exercise={exercise} angle={series[at]} className="h-auto w-full" />
        </div>
        {/* What the marker on the curve is on. Not a live region: it changes many times a second while playing. */}
        <div className="min-w-0">
          <p className="font-ui text-3xl font-semibold leading-none tabular-nums text-ink">{series[at].toFixed(0)}°</p>
          <p className="mt-1.5 font-ui text-sm text-neutral-600">
            {now < 0 ? 'Between repetitions' : `Repetition ${now + 1} of ${reps.length} · top ${series[reps[now].peak].toFixed(0)}°`}
          </p>
          {seen.length > 0 && (
            <p className="mt-0.5 text-[0.95rem] leading-snug text-amber-800">
              <span className="font-semibold">Needs attention:</span> {seen.join(', ')}
            </p>
          )}
        </div>
      </div>

      <AngleTrace series={series} target={target} limit={limit} bands={bands} detail={detail} at={at} onAt={seek} />

      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
        <Button variant="secondary" onClick={toggle}>
          <Icon name={playing ? 'pause' : 'play'} size={16} />
          {playing ? 'Pause' : 'Play'}
        </Button>
        {reps.length > 0 && (
          <ol aria-label="Go to a repetition" className="flex flex-wrap items-center gap-1.5">
            {reps.map((rep, n) => {
              const marked = flagged.has(n + 1)
              const tone = marked
                ? n === now
                  ? 'bg-amber-500 text-white ring-amber-500'
                  : 'bg-amber-50 text-amber-800 ring-amber-300 hover:bg-amber-100'
                : n === now
                  ? 'bg-brand text-white ring-brand'
                  : 'bg-white text-neutral-700 ring-line hover:bg-neutral-50'
              return (
                <li key={n}>
                  <button
                    type="button"
                    aria-label={`Repetition ${n + 1}${marked ? ', needs attention' : ''}`}
                    aria-current={n === now ? 'true' : undefined}
                    // The top of the repetition: where it shows most.
                    onClick={() => seek(rep.peak)}
                    className={`size-8 rounded-full text-sm font-semibold tabular-nums ring-1 ring-inset transition-colors ${tone}`}
                  >
                    {n + 1}
                  </button>
                </li>
              )
            })}
          </ol>
        )}
      </div>

      <p className="mt-3 font-ui text-[0.75rem] leading-relaxed text-neutral-500">
        Drag along the curve, or press Play, and the figure follows.
        {reps.length > 0 && ' The shaded stretches are the repetitions'}
        {reps.length > 0 && (flagged.size > 0 ? '; an amber one has a movement check that needs attention.' : '.')}
      </p>
    </div>
  )
}

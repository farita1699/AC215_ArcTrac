import type { ProgressPoint } from '../api/types'
import { LOCALE } from './format'
import LineChart from './LineChart'

/** Single-series line: recovery score per session for one exercise.
 *  One series -> no legend; the card title names it. */
export default function ProgressChart({ points }: { points: ProgressPoint[] }) {
  // A session without a score has nothing to plot.
  const scored = points.flatMap((p) =>
    p.recovery_score === null
      ? []
      : [
          {
            value: p.recovery_score,
            label: new Date(p.recorded_at).toLocaleDateString(LOCALE, { month: 'short', day: 'numeric' }),
            text: `Recovery score ${p.recovery_score.toFixed(0)}`,
            detail: `Top angle ${p.peak_angle_deg.toFixed(0)}°`,
          },
        ],
  )
  if (scored.length === 0) {
    return <p className="text-sm text-neutral-500">No analysed sessions yet. Record one to see progress.</p>
  }
  return <LineChart label="Recovery score, session by session" points={scored} max={100} ticks={[0, 25, 50, 75, 100]} height={220} smooth dots />
}

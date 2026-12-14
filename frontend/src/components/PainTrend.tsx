import type { HealthUpdate } from '../api/types'
import { LOCALE } from './format'
import LineChart from './LineChart'

/** Pain score per check-in, oldest to newest. One series: the card title names it. */
export default function PainTrend({ updates }: { updates: HealthUpdate[] }) {
  if (updates.length < 2) return null
  const points = [...updates]
    .sort((a, b) => a.recorded_at.localeCompare(b.recorded_at))
    .map((u) => ({
      value: u.pain_score,
      label: new Date(u.recorded_at).toLocaleDateString(LOCALE, { month: 'short', day: 'numeric' }),
      text: `Pain ${u.pain_score} / 10`,
    }))
  return <LineChart label="Pain score at each check-in" points={points} max={10} ticks={[0, 2, 4, 6, 8, 10]} height={180} dots />
}

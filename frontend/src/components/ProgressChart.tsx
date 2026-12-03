import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { ProgressPoint } from '../api/types'
import { LOCALE } from './format'

/** Single-series line: recovery score per session for one exercise.
 *  One series -> no legend; the card title names it. */
export default function ProgressChart({ points }: { points: ProgressPoint[] }) {
  const data = points.map((p) => ({
    date: new Date(p.recorded_at).toLocaleDateString(LOCALE, { month: 'short', day: 'numeric' }),
    score: p.recovery_score,
    peak: p.peak_angle_deg,
  }))
  if (data.length === 0) {
    return <p className="text-sm text-neutral-500">No analysed sessions yet. Record one to see progress.</p>
  }
  return (
    <ResponsiveContainer width="100%" height={220}>
      <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
        <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
        <XAxis dataKey="date" tick={{ fontSize: 12, fill: 'var(--chart-ink)' }} axisLine={false} tickLine={false} />
        <YAxis domain={[0, 100]} tick={{ fontSize: 12, fill: 'var(--chart-ink)' }} axisLine={false} tickLine={false} />
        <Tooltip
          formatter={(v, name) => [typeof v === 'number' ? v.toFixed(0) : String(v), name === 'score' ? 'Recovery score' : 'Peak ROM (°)']}
          contentStyle={{ fontSize: 12, borderRadius: 8, border: '1px solid var(--chart-grid)', boxShadow: '0 4px 14px rgb(15 35 65 / 0.08)' }}
        />
        <Line
          type="monotone"
          dataKey="score"
          stroke="var(--series-1)"
          strokeWidth={2}
          dot={{ r: 4, fill: 'var(--series-1)', strokeWidth: 0 }}
          activeDot={{ r: 6 }}
          isAnimationActive={false}
        />
      </LineChart>
    </ResponsiveContainer>
  )
}

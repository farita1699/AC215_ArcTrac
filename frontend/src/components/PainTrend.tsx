import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { HealthUpdate } from '../api/types'
import { LOCALE } from './format'

const INK = 'var(--chart-ink)'

/** Pain score per check-in, oldest to newest. One series: the card title names it. */
export default function PainTrend({ updates }: { updates: HealthUpdate[] }) {
  const data = [...updates]
    .sort((a, b) => a.recorded_at.localeCompare(b.recorded_at))
    .map((u) => ({
      date: new Date(u.recorded_at).toLocaleDateString(LOCALE, { month: 'short', day: 'numeric' }),
      pain: u.pain_score,
    }))
  if (data.length < 2) return null
  return (
    <ResponsiveContainer width="100%" height={180}>
      <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -24 }}>
        <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
        <XAxis dataKey="date" tick={{ fontSize: 12, fill: INK }} axisLine={false} tickLine={false} minTickGap={24} />
        <YAxis domain={[0, 10]} ticks={[0, 2, 4, 6, 8, 10]} tick={{ fontSize: 12, fill: INK }} axisLine={false} tickLine={false} />
        <Tooltip formatter={(v) => [`${String(v)} / 10`, 'Pain']} contentStyle={{ fontSize: 12, borderRadius: 8, border: '1px solid var(--chart-grid)', boxShadow: '0 4px 14px rgb(15 35 65 / 0.08)' }} />
        <Line type="linear" dataKey="pain" stroke="var(--series-1)" strokeWidth={2}
          dot={{ r: 4, fill: 'var(--series-1)', strokeWidth: 0 }} activeDot={{ r: 6 }} isAnimationActive={false} />
      </LineChart>
    </ResponsiveContainer>
  )
}

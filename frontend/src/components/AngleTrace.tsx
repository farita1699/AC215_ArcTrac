import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'

const INK = 'var(--chart-ink)'

/** Shoulder angle through one recording: one line, with the plan's target and
 *  limit drawn as labelled reference lines (so no legend is needed). Samples are
 *  evenly spaced in time but not at a fixed rate, so the x axis has no unit. */
export default function AngleTrace({ series, target, limit }: { series: number[]; target?: number; limit?: number | null }) {
  if (series.length < 2) return null
  const data = series.map((angle, i) => ({ i, angle }))
  const top = Math.max(...series, target ?? 0, limit ?? 0)
  const yMax = Math.ceil((top + 10) / 30) * 30

  return (
    <ResponsiveContainer width="100%" height={200}>
      <LineChart data={data} margin={{ top: 8, right: 84, bottom: 0, left: -16 }}>
        <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
        <XAxis dataKey="i" type="number" domain={[0, series.length - 1]} tick={false} axisLine={false} tickLine={false}
          label={{ value: 'start of recording → end', position: 'insideBottomRight', fontSize: 11, fill: INK, offset: 0 }} />
        <YAxis domain={[0, yMax]} tick={{ fontSize: 12, fill: INK }} axisLine={false} tickLine={false} unit="°" />
        <Tooltip
          formatter={(v) => [`${typeof v === 'number' ? v.toFixed(0) : String(v)}°`, 'Shoulder angle']}
          labelFormatter={() => ''}
          contentStyle={{ fontSize: 12, borderRadius: 8, border: '1px solid var(--chart-grid)', boxShadow: '0 4px 14px rgb(15 35 65 / 0.08)' }}
        />
        {target != null && (
          <ReferenceLine y={target} stroke="#7b8798" strokeDasharray="4 4"
            label={{ value: `Target ${target}°`, position: 'right', fontSize: 11, fill: INK }} />
        )}
        {limit != null && (
          <ReferenceLine y={limit} stroke="var(--critical)" strokeDasharray="2 3"
            label={{ value: `Limit ${limit}°`, position: 'right', fontSize: 11, fill: INK }} />
        )}
        <Line type="monotone" dataKey="angle" stroke="var(--series-1)" strokeWidth={2} dot={false}
          activeDot={{ r: 5 }} isAnimationActive={false} />
      </LineChart>
    </ResponsiveContainer>
  )
}

import { useMemo } from 'react'
import LineChart, { type ChartBand, type ChartMark } from './LineChart'

const SHOULDER_ANGLE = () => 'Shoulder angle'

/** Shoulder angle through one recording: one line, with the plan's target and
 *  limit drawn across it and named at their right end (so no legend is needed).
 *  Samples are evenly spaced in time but not at a fixed rate, so the x axis has
 *  no unit.
 *
 *  For a replay (SessionReplay) it is a scrubber: `at` is the sample looked at,
 *  `onAt` asks to move there, `bands` shade the repetitions and `detail` says
 *  what a sample belongs to. `detail` has to be the same function from one
 *  render to the next, or the chart works out all its points again. */
export default function AngleTrace({
  series,
  target,
  limit,
  bands,
  detail = SHOULDER_ANGLE,
  at,
  onAt,
}: {
  series: number[]
  target?: number
  limit?: number | null
  bands?: ChartBand[]
  detail?: (i: number) => string
  at?: number
  onAt?: (i: number) => void
}) {
  const points = useMemo(() => series.map((angle, i) => ({ value: angle, text: `${angle.toFixed(0)}°`, detail: detail(i) })), [series, detail])
  if (series.length < 2) return null
  const top = Math.max(...series, target ?? 0, limit ?? 0)
  // Room above the highest value. A tall scale is labelled in wider steps, so
  // the labels keep their distance; its top may then lie above the last label.
  const max = Math.ceil((top + 10) / 30) * 30
  const step = max > 150 ? 60 : 30
  const marks: ChartMark[] = []
  if (target != null) marks.push({ value: target, label: `Target ${target}°` })
  if (limit != null) marks.push({ value: limit, label: `Limit ${limit}°`, tone: 'critical' })

  return (
    <LineChart
      label="Shoulder angle through the recording"
      points={points}
      max={max}
      ticks={Array.from({ length: Math.floor(max / step) + 1 }, (_, i) => i * step)}
      unit="°"
      height={200}
      marks={marks}
      bands={bands}
      caption="start of recording → end"
      at={at}
      onAt={onAt}
    />
  )
}

import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { Exercise, ProgressPoint } from '../api/types'
import { angleRange, easePath } from './chart'
import { exerciseLabel, fmtShortDay, plural } from './format'

/** The width the chart is drawn at until its box has been measured (and where nothing can be measured). */
const WIDTH = 760
/** A line closer than this to the target's or the limit's is left out, and so is its label. */
const CLEAR = 16

const f = (v: number) => Math.round(v * 10) / 10

/** The width of the box the chart is in, in pixels. The chart is drawn at that
 *  size, one unit to a pixel, so its labels are the size they say at every width. */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(WIDTH)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => {
      if (el.clientWidth > 0) setWidth(el.clientWidth)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    return () => watch.disconnect()
  }, [])
  return [ref, width] as const
}

/** The peak angle of one exercise, recording by recording, on the patient
 *  dashboard: a line from the first recording to the newest, with the plan's
 *  target and limit drawn across it. The line is uncovered from the left as the
 *  card scrolls in and the newest point appears last (first-light.css). */
export default function PeakChart({
  exercise,
  points,
  target,
  limit,
}: {
  exercise: Exercise
  points: ProgressPoint[]
  target?: number | null
  limit?: number | null
}) {
  const [ref, width] = useWidth()
  const id = useId()
  // Nothing to plot: the box stays, so that it is measured once there is.
  if (points.length === 0) return <div ref={ref} className="fl-chart-box" />

  const narrow = width < 480
  const height = Math.round(Math.min(330, Math.max(250, width * 0.434)))
  const left = 64
  const right = width - (narrow ? 18 : 40)
  const top = 30
  const bottom = height - 44

  const values = points.map((p) => p.peak_angle_deg)
  const { low, high } = angleRange([...values, ...(target != null ? [target] : []), ...(limit != null ? [limit] : [])])
  const y = (deg: number) => f(bottom - ((deg - low) / (high - low)) * (bottom - top))
  const x = (i: number) => f(points.length === 1 ? (left + right) / 2 : left + (i / (points.length - 1)) * (right - left))
  const xy = points.map((p, i) => [x(i), y(p.peak_angle_deg)] as const)
  const line = easePath(xy)
  const last = points.length - 1

  const targetY = target != null ? y(target) : null
  const limitY = limit != null ? y(limit) : null
  const marked = [targetY, limitY].filter((v): v is number => v !== null)
  const ticks: number[] = []
  for (let deg = low; deg <= high; deg += 30) if (marked.every((at) => Math.abs(at - y(deg)) >= CLEAR)) ticks.push(deg)
  // The target's words go under its line when the limit's line is just above it.
  const targetBelow = targetY !== null && limitY !== null && Math.abs(targetY - limitY) < 26

  // Dates under the plot: the first, the newest, and one between them where there is room.
  const dated = [...new Set(points.length > 2 && !narrow ? [0, Math.floor(last / 2), last] : [0, last])]
  const day = (i: number) => fmtShortDay(points[i].recorded_at)
  const said = (i: number) => `${values[i].toFixed(0)} degrees on ${day(i)}`
  const name =
    `Peak ${exerciseLabel(exercise).toLowerCase()} angle in ${plural(points.length, 'recording')}` +
    (points.length === 1 ? `: ${said(0)}.` : `, from ${said(0)} to ${said(last)}.`) +
    (target != null ? ` Target ${target} degrees.` : '') +
    (limit != null ? ` Do not go past ${limit} degrees.` : '')

  return (
    <div ref={ref} className="fl-chart-box">
      <svg className="fl-chart" width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={name}>
        <defs>
          <linearGradient id={`${id}f`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#5B3DF5" stopOpacity="0.3" />
            <stop offset="1" stopColor="#5B3DF5" stopOpacity="0" />
          </linearGradient>
          <linearGradient id={`${id}l`} gradientUnits="userSpaceOnUse" x1={left} y1="0" x2={right} y2="0">
            <stop offset="0" stopColor="#5B3DF5" />
            <stop offset="0.7" stopColor="#FF6B4A" />
            <stop offset="1" stopColor="#FFB020" />
          </linearGradient>
        </defs>

        {ticks.map((deg) => (
          <g key={deg}>
            <line x1={left} y1={y(deg)} x2={right} y2={y(deg)} stroke="#E7E1F8" strokeWidth="2" />
            <text x={left - 12} y={y(deg) + 5} textAnchor="end" fill="#54487A" fontSize="14" fontWeight="600">
              {deg}°
            </text>
          </g>
        ))}
        {limitY !== null && (
          <g data-mark="limit">
            <line x1={left} y1={limitY} x2={right} y2={limitY} stroke="#E11D48" strokeWidth="2" />
            <text x={left} y={limitY - 9} fill="#BE123C" fontSize="15" fontWeight="700">
              Do not go past {limit}°
            </text>
          </g>
        )}
        {targetY !== null && (
          <g data-mark="target">
            <line x1={left} y1={targetY} x2={right} y2={targetY} stroke="#B45309" strokeWidth="2.5" strokeDasharray="2 9" strokeLinecap="round" />
            <text x={left - 12} y={targetY + 5} textAnchor="end" fill="#8A4B00" fontSize="14" fontWeight="700">
              {target}°
            </text>
            <text x={left} y={targetBelow ? targetY + 20 : targetY - 9} fill="#8A4B00" fontSize="15" fontWeight="700">
              Target {target}°
            </text>
          </g>
        )}

        <g className="fl-mv-plot">
          {points.length > 1 && (
            <>
              <path d={`${line}L${f(right)} ${bottom}L${left} ${bottom}Z`} fill={`url(#${id}f)`} />
              <path d={line} fill="none" stroke={`url(#${id}l)`} strokeWidth="6" strokeLinecap="round" />
            </>
          )}
          {xy.slice(0, last).map(([cx, cy], i) => (
            <circle key={points[i].session_id} cx={cx} cy={cy} r="5" fill="#FFFFFF" stroke="#5B3DF5" strokeWidth="2.5">
              <title>{`${day(i)}: ${values[i].toFixed(0)}°`}</title>
            </circle>
          ))}
        </g>
        <g className="fl-mv-dot">
          <circle cx={xy[last][0]} cy={xy[last][1]} r="18" fill="#FFB020" fillOpacity="0.3" />
          <circle cx={xy[last][0]} cy={xy[last][1]} r="9" fill="#FFFFFF" stroke="#1B1240" strokeWidth="4">
            <title>{`${day(last)}: ${values[last].toFixed(0)}°`}</title>
          </circle>
        </g>

        {dated.map((i) => (
          <text
            key={i}
            x={x(i)}
            y={height - 12}
            textAnchor={points.length === 1 || (i > 0 && i < last) ? 'middle' : i === 0 ? 'start' : 'end'}
            fill="#54487A"
            fontSize="15"
            fontWeight="600"
          >
            {day(i)}
          </text>
        ))}
      </svg>
    </div>
  )
}

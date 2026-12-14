import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { across, linePath, nearest, pickLabels, smoothPath, spread } from './chart'
import { keyMove } from './dial'

export interface ChartPoint {
  value: number
  /** What the point is, under the plot and at the head of its readout: a date, say. */
  label?: string
  /** Its value in words, for the readout: "7 / 10". */
  text: string
  /** A second line of the readout. */
  detail?: string
}

/** A level drawn across the plot and named at its right end: a target, a limit. */
export interface ChartMark {
  value: number
  label: string
  tone?: 'muted' | 'critical'
}

/** A stretch of the points, shaded behind the line and named above it: a repetition. */
export interface ChartBand {
  /** The first and the last point of the stretch. */
  from: number
  to: number
  label: string
  /** Drawn in the colour for something that needs attention. */
  flagged?: boolean
}

const MARK = {
  muted: { color: 'var(--color-neutral-400)', line: 'border-dashed' },
  critical: { color: 'var(--critical)', line: 'border-dotted' },
} as const

/** Room above the top of the scale, so the top label and a line at the top are not cut. */
const HEADROOM = 8
/** The height of the row of labels under the plot. */
const FOOT = 22
/** Labels at the right end closer than this would print over each other. */
const MARK_GAP = 14
/** From this many points on, a curve is no smoother to the eye than straight pieces. */
const DENSE = 80

const say = (p: ChartPoint) => `${p.label ? `${p.label}: ` : ''}${p.text}${p.detail ? `, ${p.detail}` : ''}`

/** One line over evenly spaced points, drawn by the app itself: a scale on the
 *  left, optional levels across it, and a readout of the point under the
 *  pointer. The plot is as wide as its container without being measured: the
 *  line is an SVG stretched sideways (its strokes keep their width) and every
 *  label is ordinary text placed in percent.
 *
 *  The plot is also a slider, so the keyboard and a screen reader can go
 *  through the points: the arrow keys move the readout, and each point is read
 *  out as its `label`, `text` and `detail`.
 *
 *  By itself the readout follows the pointer and goes when it leaves. With
 *  `onAt` the chart is a scrubber instead: a marker stays on point `at`, and
 *  dragging along the plot or the keys ask to move it. A scrubber shows no
 *  words on the plot, where they would sit on the line for good: whoever moves
 *  it shows the point elsewhere. */
export default function LineChart({
  label,
  points,
  max,
  ticks,
  unit = '',
  height,
  smooth = false,
  dots = false,
  marks = [],
  bands = [],
  caption,
  at,
  onAt,
}: {
  /** What the chart shows; the accessible name of the plot. */
  label: string
  points: ChartPoint[]
  /** The top of the scale, which starts at 0. */
  max: number
  /** The values named on the scale. */
  ticks: number[]
  /** Written after each value of the scale. */
  unit?: string
  /** The height of the whole chart in pixels. */
  height: number
  smooth?: boolean
  /** A dot on every point, for a chart of a few readings. */
  dots?: boolean
  marks?: ChartMark[]
  bands?: ChartBand[]
  /** Words under the plot in place of the labels of the points. */
  caption?: string
  /** The point the readout is on, for a chart that is a scrubber (with `onAt`). */
  at?: number
  /** Asked to move the readout to a point. */
  onAt?: (i: number) => void
}) {
  const [pointed, setPointed] = useState<number | null>(null)
  /** A pointer is down on the scrubber. */
  const held = useRef(false)
  const scrub = onAt !== undefined
  const active = scrub ? (at ?? null) : pointed
  const setActive = (i: number | null) => {
    if (!scrub) setPointed(i)
    else if (i !== null) onAt(i)
  }
  const count = points.length
  const labelled = points.some((p) => p.label)
  const foot = caption || labelled ? FOOT : 0
  const plot = height - foot
  /** How far above the foot of the plot a value is, in pixels. */
  const rise = (value: number) => (Math.min(Math.max(value, 0), max) / max) * (plot - HEADROOM)

  // A scrubber draws again for every step of the readout; the line is the same each time.
  const d = useMemo(() => {
    const xy = points.map((p, i) => [across(i, count), plot - (Math.min(Math.max(p.value, 0), max) / max) * (plot - HEADROOM)] as const)
    return smooth && count < DENSE ? smoothPath(xy) : linePath(xy)
  }, [points, count, plot, max, smooth])
  const markAt = spread(marks.map((m) => rise(m.value)), MARK_GAP)
  const wide = pickLabels(count, 7)
  const narrow = new Set(pickLabels(count, 4))
  const gutter = `${Math.max(...ticks.map((t) => `${t}${unit}`.length)) + 1}ch`

  const point = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    setActive(nearest(e.clientX, box.left, box.width, count))
  }
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') return setActive(null) // a scrubber keeps its place
    const to = keyMove(e.key, active ?? count - 1, 0, count - 1)
    if (to === null) return
    e.preventDefault() // the page does not scroll as well
    setActive(to)
  }

  const read = points[active ?? count - 1]
  const x = active === null ? 0 : across(active, count)
  const y = active === null ? 0 : rise(points[active].value)
  // The readout stays inside the plot: beside the edges it opens inward, and
  // under a point that is near the top.
  const sideways = x < 20 ? '0' : x > 80 ? '-100%' : '-50%'
  const below = y > plot * 0.6

  return (
    <div className={`@container font-ui text-xs tabular-nums ${bands.length ? 'pt-3.5' : ''}`} style={{ color: 'var(--chart-ink)' }}>
      <div className="grid" style={{ gridTemplateColumns: `${gutter} minmax(0, 1fr) ${marks.length ? '5.25rem' : '0.5rem'}` }}>
        <div aria-hidden="true" className="relative" style={{ height: plot }}>
          {ticks.map((t) => (
            <span key={t} className="absolute right-2 translate-y-1/2 leading-none" style={{ bottom: rise(t) }}>
              {t}{unit}
            </span>
          ))}
        </div>

        <div
          role="slider"
          tabIndex={0}
          aria-label={label}
          aria-orientation="horizontal"
          aria-valuemin={1}
          aria-valuemax={count}
          aria-valuenow={(active ?? count - 1) + 1}
          aria-valuetext={say(read)}
          className={`relative touch-pan-y rounded-sm ${scrub ? 'cursor-ew-resize' : 'cursor-crosshair'}`}
          style={{ height: plot }}
          onPointerDown={(e) => {
            if (scrub) {
              held.current = true
              // The drag goes on when the pointer slips off the plot.
              e.currentTarget.setPointerCapture?.(e.pointerId)
            }
            point(e)
          }}
          // A scrubber is moved by dragging; passing over it changes nothing.
          onPointerMove={(e) => (!scrub || held.current) && point(e)}
          onPointerUp={() => (held.current = false)}
          onPointerCancel={() => (held.current = false)}
          // A finger that lifts leaves the readout up; it goes when something else is tapped.
          onPointerLeave={(e) => e.pointerType === 'mouse' && setActive(null)}
          onKeyDown={onKeyDown}
          onBlur={() => setActive(null)}
        >
          {bands.map((b) => {
            const here = active !== null && active >= b.from && active <= b.to
            const tint = b.flagged ? (here ? 'bg-amber-400/40' : 'bg-amber-400/20') : here ? 'bg-brand/20' : 'bg-brand/[0.07]'
            return (
              <span
                key={b.label}
                aria-hidden="true"
                data-band={b.label}
                data-flagged={b.flagged || undefined}
                className={`absolute inset-y-0 rounded-sm ${tint}`}
                style={{ left: `${across(b.from, count)}%`, width: `${across(b.to, count) - across(b.from, count)}%` }}
              >
                <span className={`absolute inset-x-0 -top-3.5 text-center text-[0.68rem] font-semibold leading-none ${b.flagged ? 'text-amber-700' : 'text-neutral-500'}`}>
                  {b.label}
                </span>
              </span>
            )
          })}
          {ticks.map((t) => (
            <span key={t} aria-hidden="true" className="absolute inset-x-0 border-t" style={{ bottom: rise(t), borderColor: 'var(--chart-grid)' }} />
          ))}
          {marks.map((m) => {
            const tone = MARK[m.tone ?? 'muted']
            return <span key={m.label} aria-hidden="true" data-mark={m.label} className={`absolute inset-x-0 border-t ${tone.line}`} style={{ bottom: rise(m.value), borderColor: tone.color }} />
          })}

          {/* The line comes in from the left, once, when the chart appears. */}
          <div aria-hidden="true" className="absolute inset-0 animate-reveal">
            <svg viewBox={`0 0 100 ${plot}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible" fill="none">
              <path d={d} stroke="var(--series-1)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
            </svg>
            {dots &&
              points.map((p, i) => (
                <span
                  key={i}
                  data-dot
                  className="absolute size-2 -translate-x-1/2 translate-y-1/2 rounded-full"
                  style={{ left: `${across(i, count)}%`, bottom: rise(p.value), background: 'var(--series-1)' }}
                />
              ))}
          </div>

          {active !== null && (
            <div aria-hidden="true" data-readout className="pointer-events-none absolute inset-0">
              <span className="absolute inset-y-0 border-l" style={{ left: `${x}%`, borderColor: 'var(--color-neutral-400)' }} />
              <span
                className="absolute size-3 -translate-x-1/2 translate-y-1/2 rounded-full ring-2 ring-white"
                style={{ left: `${x}%`, bottom: y, background: 'var(--series-1)' }}
              />
              {!scrub && (
                <div
                  className="absolute z-10 whitespace-nowrap rounded-lg border border-line bg-white px-2.5 py-1.5 text-neutral-900 shadow-card"
                  style={{ left: `${x}%`, bottom: below ? y - 12 : y + 12, transform: `translate(${sideways}, ${below ? '100%' : '0'})` }}
                >
                  {read.label && <p className="text-[0.68rem] text-neutral-500">{read.label}</p>}
                  <p className="font-semibold">{read.text}</p>
                  {read.detail && <p className="text-[0.68rem] text-neutral-600">{read.detail}</p>}
                </div>
              )}
            </div>
          )}
        </div>

        <div aria-hidden="true" className="relative" style={{ height: plot }}>
          {marks.map((m, i) => (
            <span key={m.label} className="absolute left-1.5 translate-y-1/2 whitespace-nowrap text-[0.68rem] leading-none" style={{ bottom: markAt[i] }}>
              {m.label}
            </span>
          ))}
        </div>

        {foot > 0 && (
          <div aria-hidden="true" className="relative col-start-2" style={{ height: foot }}>
            {caption ? (
              <span className="absolute bottom-0 right-0 text-[0.68rem] leading-none">{caption}</span>
            ) : (
              wide.map((i) => (
                <span
                  key={i}
                  className={`absolute bottom-0 whitespace-nowrap leading-none ${narrow.has(i) ? '' : 'hidden @md:block'}`}
                  style={{
                    left: `${across(i, count)}%`,
                    // The labels at the ends stay inside the plot.
                    transform: `translateX(${count === 1 || (i > 0 && i < count - 1) ? '-50%' : i === 0 ? '0' : '-100%'})`,
                  }}
                >
                  {points[i].label}
                </span>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  )
}

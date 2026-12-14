import { useId, useState, type ReactNode, type RefObject } from 'react'
import type { Faults } from '../live/form'
import { FORM_ORDER, FORM_TITLES } from '../live/messages'
import { COLORS } from '../live/overlay'
import Icon from './Icon'
import RepBars from './RepBars'
import type { Drag } from './useDrag'

/** What the panel shows of a set that is under way. */
export interface LiveData {
  /** The angle of the arm now, in whole degrees; null while it is not in view. */
  angle: number | null
  reps: number
  /** The top of every finished repetition, in order. */
  peaks: number[]
  targetHits: number
  faults: Faults
  /** Whole seconds since the set began. */
  seconds: number
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`

function Tile({ label, children, className = '' }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={`rounded-lg bg-white/8 px-3 py-2.5 ${className}`}>
      <div className="text-[0.66rem] font-semibold uppercase tracking-[0.08em] text-white/65">{label}</div>
      {children}
    </div>
  )
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[0.66rem] font-semibold uppercase tracking-[0.08em] text-white/65">{label}</dt>
      <dd className="mt-0.5 text-lg font-semibold leading-none tabular-nums">{value}</dd>
    </div>
  )
}

/** A small screen has no room for the whole panel over the picture: it starts as its title bar. */
const startsFolded = () =>
  typeof window !== 'undefined' && !!window.matchMedia?.('(max-width: 640px), (max-height: 560px)').matches

/** Live data beside the camera picture: the angle against the target and the
 *  limit, the count, the top of each repetition, the angle over the last
 *  seconds, and the coaching points so far. The curve is drawn onto `trace` by
 *  the frame loop (live/trace.ts); everything else changes only when a number
 *  on it does. `titles` are the exercise guide's names for the coaching points.
 *
 *  With `float` (see useDrag) it is the panel that lies over the full-screen
 *  picture: see-through, moved by its title bar, and folded down to that bar
 *  when it is in the way. */
export default function LivePanel({
  data,
  targetDeg,
  targetReps,
  limitDeg,
  titles,
  trace,
  float,
}: {
  data: LiveData
  targetDeg: number
  targetReps: number
  limitDeg: number | null
  titles?: Partial<Record<string, string>>
  trace: RefObject<HTMLCanvasElement | null>
  float?: Pick<Drag, 'grip' | 'onKeyDown' | 'dragging'>
}) {
  const [folded, setFolded] = useState(() => !!float && startsFolded())
  const body = useId()
  const { angle, reps, peaks, targetHits, faults, seconds } = data
  // One scale for the gauge and the bars: a little above the target and the limit.
  const top = Math.ceil((Math.max(targetDeg, limitDeg ?? 0) + 10) / 30) * 30
  const share = (deg: number) => `${Math.min(100, Math.max(0, (deg / top) * 100)).toFixed(1)}%`
  const tone = angle === null ? '' : limitDeg !== null && angle >= limitDeg ? 'bg-live-limit' : angle >= targetDeg ? 'bg-live-target' : 'bg-live'
  const best = peaks.length ? Math.round(Math.max(...peaks)) : null
  const last = peaks.length ? Math.round(peaks[peaks.length - 1]) : null
  const points = FORM_ORDER.filter((check) => faults[check])

  return (
    <aside
      aria-label="Live data"
      className={`@container/panel rounded-lg p-2.5 font-ui text-white ${
        float ? 'max-h-[calc(100cqh-7.5rem)] overflow-y-auto bg-frame/65 shadow-2xl ring-1 ring-white/15 backdrop-blur-md' : 'bg-frame'
      }`}
    >
      {float ? (
        // The title bar is the handle: drag it, or use the arrow keys on its first button.
        <div
          {...float.grip}
          data-drag-handle=""
          className={`flex touch-none select-none items-center gap-1.5 ${folded ? '' : 'pb-2'} ${float.dragging ? 'cursor-grabbing' : 'cursor-grab'}`}
        >
          <button
            type="button"
            aria-label="Move the live data panel"
            title="Drag to move, or use the arrow keys"
            onKeyDown={float.onKeyDown}
            className="rounded p-0.5 text-white/70 hover:text-white"
          >
            <Icon name="grip" size={16} />
          </button>
          <h3 className="font-ui text-[0.8rem] font-semibold text-white">Live data</h3>
          {folded && (
            <span className="ml-1 text-[0.8rem] tabular-nums text-white/85">
              {angle === null ? '–' : `${angle}°`} · {reps}/{targetReps}
            </span>
          )}
          <button
            type="button"
            data-no-drag=""
            aria-expanded={!folded}
            aria-controls={body}
            aria-label={folded ? 'Show live data' : 'Hide live data'}
            onClick={() => setFolded(!folded)}
            className="ml-auto rounded p-0.5 text-white/70 hover:text-white"
          >
            <Icon name={folded ? 'sortDown' : 'sortUp'} size={16} />
          </button>
        </div>
      ) : (
        <div className="flex items-baseline justify-between gap-2 px-1 pb-2">
          <h3 className="font-ui text-[0.8rem] font-semibold text-white">Live data</h3>
          <span className="text-[0.7rem] text-white/65">estimates, on this device</span>
        </div>
      )}
      <div id={body} hidden={folded} className={folded ? '' : 'grid gap-2 @md/panel:grid-cols-2 @3xl/panel:grid-cols-4'}>
        <Tile label="Angle now">
          <div className="mt-1 text-4xl font-semibold leading-none tabular-nums">{angle === null ? '–' : `${angle}°`}</div>
          <div
            role="meter"
            aria-label="Angle of the arm against the target"
            aria-valuemin={0}
            aria-valuemax={top}
            aria-valuenow={angle ?? undefined}
            aria-valuetext={angle === null ? 'Arm not in view' : `${angle} degrees`}
            className="relative mt-2.5 h-2.5 rounded-full bg-white/15"
          >
            {/* Tracking gives fifteen angles a second; the bar glides from one to the next. */}
            <div className={`h-full rounded-full transition-[width] duration-100 ease-linear ${tone}`} style={{ width: share(angle ?? 0) }} />
            <span aria-hidden="true" className="absolute -top-1 h-4.5 w-0.5 rounded-full" style={{ left: share(targetDeg), background: COLORS.target }} />
            {limitDeg !== null && (
              <span aria-hidden="true" className="absolute -top-1 h-4.5 w-0.5 rounded-full" style={{ left: share(limitDeg), background: COLORS.limit }} />
            )}
          </div>
          <div className="mt-1.5 flex justify-between gap-2 text-[0.7rem] text-white/75">
            <span>Target {targetDeg}°</span>
            {limitDeg !== null && <span>Limit {limitDeg}°</span>}
          </div>
        </Tile>

        <Tile label="This set">
          <dl className="mt-1.5 grid grid-cols-3 gap-x-2 gap-y-2.5">
            <Figure label="Reps" value={`${reps}/${targetReps}`} />
            <Figure label="On target" value={String(targetHits)} />
            <Figure label="Time" value={clock(seconds)} />
            <Figure label="Last" value={last === null ? '–' : `${last}°`} />
            <Figure label="Best" value={best === null ? '–' : `${best}°`} />
          </dl>
        </Tile>

        <Tile label="Top of each repetition">
          {peaks.length === 0 ? (
            <p className="mt-1.5 text-[0.78rem] leading-snug text-white/70">A bar appears here for each repetition you finish.</p>
          ) : (
            <RepBars peaks={peaks} targetDeg={targetDeg} limitDeg={limitDeg} tone="dark" className="h-12" />
          )}
        </Tile>

        <Tile label="Last 12 seconds">
          <canvas ref={trace} aria-hidden="true" className="mt-1.5 block h-14 w-full" />
        </Tile>

        <Tile label="Coaching points" className="@md/panel:col-span-2 @3xl/panel:col-span-4">
          {points.length === 0 ? (
            <p className="mt-1 text-[0.78rem] text-white/70">None so far.</p>
          ) : (
            <ul className="mt-1 space-y-0.5 text-[0.8rem] leading-snug">
              {points.map((check) => (
                <li key={check}>
                  {titles?.[check] ?? FORM_TITLES[check]}{' '}
                  <span className="text-white/65">
                    (rep {faults[check]!.join(', ')})
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Tile>
      </div>
    </aside>
  )
}

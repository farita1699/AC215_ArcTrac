import { useRef, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import type { Exercise } from '../api/types'
import { keyMove, pointerAngle, settle } from './dial'

// The app's own artwork: a line figure doing one of the four exercises, with the
// arc the arm travels drawn around the joint, as a physical therapist's
// goniometer would measure it. Same drawing language as the logo.

// The colours of the theme (index.css), so the figure changes with it.
const INK = 'var(--color-neutral-800)'
const BLUE = 'var(--color-brand)'
const TEAL = 'var(--color-teal)'
const GHOST = 'var(--color-neutral-300)'
const RED = 'var(--critical)'

type Point = [number, number]

interface View {
  viewBox: string
  /** The joint the angle is measured at (shoulder, or the elbow for rotation). */
  joint: Point
  /** The far end of the scale, in degrees. */
  max: number
  /** Where the arm rests, in degrees; `null` when the resting arm is hidden by the body. */
  rest: number | null
  labels: number[]
  tickEvery: number
  body: ReactNode
  view: string
  motion: string
}

const front = (motion: string): View => ({
  viewBox: '15 0 150 160',
  joint: [74, 70],
  max: 180,
  rest: 8,
  labels: [0, 90, 180],
  tickEvery: 30,
  view: 'front view',
  motion,
  body: (
    <>
      <circle cx="58" cy="50" r="9" />
      <path d="M42 70H74M42 70l5 44h22l5-44" />
      <path d="M51 114l-2 40M65 114l2 40" />
      <path d="M42 70l-7 38" />
    </>
  ),
})

const VIEWS: Record<Exercise, View> = {
  flexion: {
    viewBox: '11 0 150 160',
    joint: [56, 70],
    max: 180,
    rest: null, // seen from the side, the resting arm lies along the trunk
    labels: [90, 180],
    tickEvery: 30,
    view: 'side view',
    motion: 'the arm raised forward',
    body: (
      <>
        <circle cx="56" cy="50" r="9" />
        <path d="M64.5 48l3 2.5-3 1" />
        <path d="M56 59v55" />
        <path d="M56 114l-5 40M56 114l6 40" />
      </>
    ),
  },
  abduction: front('the arm raised out to the side'),
  scaption: front('the arm raised between the front and the side'),
  external_rotation: {
    viewBox: '16 2 150 160',
    joint: [86, 62],
    max: 90,
    rest: 0,
    labels: [0, 45, 90],
    tickEvery: 15,
    view: 'seen from above',
    motion: 'the forearm turned outward with the elbow at the side',
    body: (
      <>
        <ellipse cx="58" cy="54" rx="32" ry="12" fill="#fff" />
        <circle cx="58" cy="54" r="11" fill="#fff" />
        <path d="M55 64.5l3 4 3-4" />
        <path d="M30 62v34" />
      </>
    ),
  },
}

/** A point `r` from `c` at `deg`, measured from straight down (or straight ahead
 *  when seen from above) toward the raised side. */
const at = (c: Point, r: number, deg: number): Point => {
  const a = (deg * Math.PI) / 180
  return [c[0] + r * Math.sin(a), c[1] + r * Math.cos(a)]
}
const n = (v: number) => v.toFixed(1)
const arc = (c: Point, r: number, from: number, to: number) => {
  const [x0, y0] = at(c, r, from)
  const [x1, y1] = at(c, r, to)
  return `M${n(x0)} ${n(y0)}A${r} ${r} 0 ${to - from > 180 ? 1 : 0} 0 ${n(x1)} ${n(y1)}`
}
const spoke = (c: Point, r0: number, r1: number, deg: number) => {
  const [x0, y0] = at(c, r0, deg)
  const [x1, y1] = at(c, r1, deg)
  return `M${n(x0)} ${n(y0)}L${n(x1)} ${n(y1)}`
}

const DEFAULT_ANGLE: Record<Exercise, number> = { flexion: 140, abduction: 135, scaption: 125, external_rotation: 45 }
const ARM = 40
const SCALE = 50
/** The smallest target a plan may have (backend schemas.py). */
const MIN_TARGET = 5

type Mark = 'target' | 'limit'

/** A mark on the scale that can be dragged, or moved with the keys once it has
 *  the focus: a slider to a screen reader. Its children are the mark itself. */
function Handle({
  label,
  value,
  min,
  max,
  at: [x, y],
  onGrab,
  onChange,
  children,
}: {
  label: string
  value: number
  min: number
  max: number
  at: Point
  onGrab: (e: PointerEvent) => void
  onChange: (deg: number) => void
  children: ReactNode
}) {
  const onKeyDown = (e: KeyboardEvent) => {
    const next = keyMove(e.key, value, min, max)
    if (next === null) return
    e.preventDefault() // the arrow keys would scroll the page
    onChange(next)
  }
  return (
    <g
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={`${value} degrees`}
      onPointerDown={onGrab}
      onKeyDown={onKeyDown}
      className="group cursor-grab outline-none active:cursor-grabbing"
    >
      {/* room for a fingertip, and a halo that shows the mark has the focus or is under the pointer */}
      <circle cx={n(x)} cy={n(y)} r="11" fill={BLUE} className="opacity-0 transition-opacity group-hover:opacity-15 group-focus-visible:opacity-25" />
      {children}
    </g>
  )
}

/** `scale` adds the goniometer: a degree scale around the joint with the reached
 *  angle filled in, a ring at the target and a red mark at the limit. Without it
 *  the figure only shows the movement, with an arrow.
 *
 *  With `onTarget` the scale is also where the target is set: the ring can be
 *  dragged along it (or the scale clicked to place it), and so can the limit
 *  mark when `onLimit` is given and a limit is set. Both are sliders for the
 *  keyboard and for screen readers. The target stays at or under the limit.
 *
 *  `travel` draws the arm part of the way from rest (0) to its angle (1), for
 *  showing the movement (MovingFigure). */
export default function ExerciseFigure({
  exercise,
  angle,
  target,
  limit,
  scale = false,
  className = '',
  onTarget,
  onLimit,
  travel = 1,
}: {
  exercise: Exercise
  angle?: number | null
  target?: number | null
  limit?: number | null
  scale?: boolean
  className?: string
  onTarget?: (deg: number) => void
  onLimit?: (deg: number) => void
  travel?: number
}) {
  const v = VIEWS[exercise]
  const svg = useRef<SVGSVGElement>(null)
  const dragging = useRef<Mark | null>(null)
  const pose = Math.max(0, Math.min(angle ?? DEFAULT_ANGLE[exercise], v.max))
  const rest = v.rest ?? 0
  const shown = rest + (pose - rest) * Math.max(0, Math.min(travel, 1))
  const hand = at(v.joint, ARM, shown)
  const elbow = at(v.joint, ARM / 2, shown)
  const isRotation = exercise === 'external_rotation'
  const inScale = (deg?: number | null): deg is number => deg != null && deg >= 0 && deg <= v.max

  // Arrowhead at the end of the movement arc, pointing the way the arm travels.
  const tipAt = at(v.joint, 27, shown)
  const a = (shown * Math.PI) / 180
  const along: Point = [Math.cos(a), -Math.sin(a)]
  const across: Point = [Math.sin(a), Math.cos(a)]
  const head = [
    [tipAt[0] + along[0] * 5, tipAt[1] + along[1] * 5],
    [tipAt[0] - across[0] * 3.2, tipAt[1] - across[1] * 3.2],
    [tipAt[0] + across[0] * 3.2, tipAt[1] + across[1] * 3.2],
  ]
    .map(([x, y]) => `${n(x)} ${n(y)}`)
    .join(' ')

  // Setting the marks by hand (below). The arm is then only posed at the target, so nothing was "reached".
  const editable = scale && !!onTarget
  const label = scale
    ? `${v.motion}, ${v.view}${angle != null && !editable ? `: reached ${Math.round(angle)}°` : ''}${target != null ? `, target ${target}°` : ''}${limit != null ? `, limit ${limit}°` : ''}`
    : `${v.motion}, ${v.view}`

  // The target may go up to the limit, the limit down to the target.
  // A drag lands on the nearest step; the keys move by single degrees (Handle).
  const targetMax = inScale(limit) ? limit : v.max
  const limitMin = inScale(target) ? target : MIN_TARGET
  const move = (mark: Mark, deg: number) => {
    if (mark === 'target') onTarget?.(settle(deg, MIN_TARGET, targetMax))
    else onLimit?.(settle(deg, limitMin, v.max))
  }
  const follow = (e: PointerEvent) => {
    if (!dragging.current || !svg.current) return
    move(dragging.current, pointerAngle(svg.current.getBoundingClientRect(), v.viewBox, v.joint, e.clientX, e.clientY))
  }
  const grab = (mark: Mark) => (e: PointerEvent) => {
    dragging.current = mark
    // The drawing keeps the pointer while it is down, so the drag carries on outside it.
    if (svg.current && 'setPointerCapture' in svg.current) svg.current.setPointerCapture(e.pointerId)
    follow(e)
  }
  const letGo = () => {
    dragging.current = null
  }

  return (
    <svg
      ref={svg}
      viewBox={v.viewBox}
      role={editable ? 'group' : 'img'}
      aria-label={editable ? `Set the target on the scale: ${label}` : label[0].toUpperCase() + label.slice(1)}
      className={`${className} ${editable ? 'touch-none select-none' : ''}`}
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
      onPointerMove={editable ? follow : undefined}
      onPointerUp={editable ? letGo : undefined}
      onPointerCancel={editable ? letGo : undefined}
    >
      {scale && (
        <g>
          <path d={arc(v.joint, SCALE, 0, v.max)} stroke={GHOST} strokeWidth="2" />
          {Array.from({ length: v.max / v.tickEvery + 1 }, (_, i) => i * v.tickEvery).map((deg) => (
            <path key={deg} d={spoke(v.joint, SCALE, SCALE + (v.labels.includes(deg) ? 6 : 3.5), deg)} stroke="var(--color-neutral-400)" strokeWidth="1.4" />
          ))}
          {v.labels.map((deg) => {
            const [x, y] = at(v.joint, SCALE + 15, deg)
            return (
              <text key={deg} x={n(x)} y={n(y)} textAnchor="middle" dominantBaseline="central" fontSize="9" fill="var(--color-neutral-600)" style={{ fontFamily: 'var(--font-ui)' }}>
                {deg}°
              </text>
            )
          })}
        </g>
      )}

      {/* the body, and the arm at rest */}
      <g stroke={INK} strokeWidth="2.4">{v.body}</g>
      {v.rest != null && <path d={spoke(v.joint, 0, ARM, v.rest)} stroke={GHOST} strokeWidth="2.4" strokeDasharray="1 5" />}

      {scale ? (
        <>
          {angle != null && shown > 0 && <path d={arc(v.joint, SCALE, 0, shown)} stroke={BLUE} strokeWidth="4.5" />}
          {/* a click or a touch anywhere on the scale puts the target there */}
          {editable && (
            <path data-scale-track d={arc(v.joint, SCALE, 0, v.max)} stroke="transparent" strokeWidth="18" className="cursor-pointer" onPointerDown={grab('target')} />
          )}
          {editable && onLimit && inScale(limit) ? (
            <Handle label="Limit on the scale" value={limit} min={limitMin} max={v.max} at={at(v.joint, SCALE, limit)} onGrab={grab('limit')} onChange={onLimit}>
              <path d={spoke(v.joint, SCALE - 8, SCALE + 9, limit)} stroke={RED} strokeWidth="3.2" />
            </Handle>
          ) : (
            inScale(limit) && <path d={spoke(v.joint, SCALE - 7, SCALE + 8, limit)} stroke={RED} strokeWidth="2.6" />
          )}
          {editable && inScale(target) ? (
            <Handle label="Target on the scale" value={target} min={MIN_TARGET} max={targetMax} at={at(v.joint, SCALE, target)} onGrab={grab('target')} onChange={onTarget}>
              <circle cx={n(at(v.joint, SCALE, target)[0])} cy={n(at(v.joint, SCALE, target)[1])} r="5.4" fill="#fff" stroke={INK} strokeWidth="2.2" />
            </Handle>
          ) : (
            inScale(target) && (
              <circle cx={n(at(v.joint, SCALE, target)[0])} cy={n(at(v.joint, SCALE, target)[1])} r="4.2" fill="#fff" stroke={INK} strokeWidth="2" />
            )
          )}
        </>
      ) : (
        <>
          <path d={arc(v.joint, 27, v.rest ?? 0, shown)} stroke={TEAL} strokeWidth="2" strokeDasharray="4 4" />
          <polygon points={head} fill={TEAL} />
        </>
      )}

      {/* the moving arm, with the joints marked as the pose model sees them */}
      <path d={spoke(v.joint, 0, ARM, shown)} stroke={BLUE} strokeWidth="3" />
      <g fill={BLUE}>
        <circle cx={v.joint[0]} cy={v.joint[1]} r="3.4" />
        {!isRotation && <circle cx={n(elbow[0])} cy={n(elbow[1])} r="2.8" />}
        <circle cx={n(hand[0])} cy={n(hand[1])} r="3.1" />
      </g>
      {isRotation && <circle cx="30" cy="62" r="2.6" fill={INK} />}
    </svg>
  )
}

/** The words for what the marks on the scale mean, to sit under a figure drawn with `scale`. */
export function ScaleKey({ reached, target, limit }: { reached?: number | null; target?: number | null; limit?: number | null }) {
  const row = 'flex items-center gap-2'
  return (
    <ul className="space-y-1 font-ui text-[0.78rem] text-neutral-600">
      {reached != null && (
        <li className={row}>
          <span className="h-1.5 w-5 rounded-full bg-brand" aria-hidden="true" />
          Reached <strong className="font-semibold text-ink">{Math.round(reached)}°</strong>
        </li>
      )}
      {target != null && (
        <li className={row}>
          <span className="flex w-5 justify-center" aria-hidden="true">
            <span className="h-2.5 w-2.5 rounded-full border-2 border-neutral-800 bg-white" />
          </span>
          Target <strong className="font-semibold text-ink">{target}°</strong>
        </li>
      )}
      {limit != null && (
        <li className={row}>
          <span className="flex w-5 justify-center" aria-hidden="true">
            <span className="h-3 w-[3px] rounded-full bg-(--critical)" />
          </span>
          Do not go past <strong className="font-semibold text-ink">{limit}°</strong>
        </li>
      )}
    </ul>
  )
}

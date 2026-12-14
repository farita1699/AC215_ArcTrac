/** Decoration: a line drawing in the composition of Leonardo's study of human
 *  proportions. A figure stands in a square and a circle, with its arms and legs
 *  in two positions, which is also what ArcTrac measures: how far a limb moves.
 *  Drawn here from the proportions (height = arm span, navel at the centre of
 *  the circle), so it is a few kilobytes of markup and no image is downloaded.
 *  Purely ornamental, so it is hidden from screen readers. The lines take the
 *  text colour; `paper` is the colour behind the drawing, which the nearer limbs
 *  are filled with so that they cover the ones behind them. */

type P = readonly [number, number]

// The frame: a square as tall as the figure, and a circle around the navel that touches the ground.
const TOP = 110
const GROUND = 550
const HEIGHT = GROUND - TOP
const MID = 300
const LEFT = MID - HEIGHT / 2
const NAVEL: P = [MID, GROUND - 0.604 * HEIGHT]
const RADIUS = GROUND - NAVEL[1]

const n = (v: number) => v.toFixed(1)
const at = ([x, y]: P) => `${n(x)} ${n(y)}`
const mirror = ([x, y]: P): P => [2 * MID - x, y]
const mix = (a: P, b: P, t: number): P => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]

/** A smooth open curve through the points (Catmull-Rom as cubic Béziers), without its starting "M". */
function through(points: P[]): string {
  let d = ''
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(i - 1, 0)]
    const p1 = points[i]
    const p2 = points[i + 1]
    const p3 = points[Math.min(i + 2, points.length - 1)]
    const c1: P = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6]
    const c2: P = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6]
    d += `C${at(c1)} ${at(c2)} ${at(p2)}`
  }
  return d
}

/** The outline of a limb: a path along its joints that is `widths[i]` wide to each side at joint i, rounded at both ends. */
function limb(joints: P[], widths: number[]): string {
  const near: P[] = []
  const far: P[] = []
  joints.forEach((p, i) => {
    const a = joints[Math.max(i - 1, 0)]
    const b = joints[Math.min(i + 1, joints.length - 1)]
    const length = Math.hypot(b[0] - a[0], b[1] - a[1])
    const nx = (-(b[1] - a[1]) / length) * widths[i]
    const ny = ((b[0] - a[0]) / length) * widths[i]
    near.push([p[0] + nx, p[1] + ny])
    far.push([p[0] - nx, p[1] - ny])
  })
  const first = widths[0]
  const last = widths[widths.length - 1]
  far.reverse()
  return `M${at(near[0])}${through(near)}A${n(last)} ${n(last)} 0 0 0 ${at(far[0])}${through(far)}A${n(first)} ${n(first)} 0 0 0 ${at(near[0])}Z`
}

// Where along a limb its joints sit, and how wide it is there.
const ARM = { at: [0, 0.18, 0.37, 0.54, 0.75, 0.88, 0.985], wide: [12, 10.5, 8.5, 8.8, 5.4, 6.4, 3] }
const LEG = { at: [0, 0.24, 0.5, 0.66, 0.9, 0.985], wide: [20, 17.5, 12, 13.5, 6.6, 7.5] }

const stretch = (from: P, to: P, shape: { at: number[]; wide: number[] }) =>
  limb(shape.at.map((t) => mix(from, to, t)), shape.wide)

/** The point on the circle this far (in degrees) round from its lowest point, to the left. */
const onCircle = (deg: number): P => {
  const a = (deg * Math.PI) / 180
  return [NAVEL[0] - RADIUS * Math.sin(a), NAVEL[1] + RADIUS * Math.cos(a)]
}

const SHOULDER: P = [256, 196]
const HIP: P = [279, 316]
const HAND_OUT: P = [LEFT, 195] // the arm span equals the height: the fingertips reach the square
// Raised, the fingertips touch the circle at the height of the top of the head.
const HAND_UP: P = [MID - Math.sqrt(RADIUS ** 2 - (TOP - NAVEL[1]) ** 2), TOP]
const FOOT_DOWN: P = [284, GROUND - 6]
const FOOT_OUT = mix(NAVEL, onCircle(31), 0.975)

const both = (d: (side: (p: P) => P) => string) => [d((p) => p), d(mirror)]

const ARMS_UP = both((s) => stretch(s(SHOULDER), s(HAND_UP), ARM))
const ARMS_OUT = both((s) => stretch(s(SHOULDER), s(HAND_OUT), ARM))
const LEGS_OUT = both((s) => stretch(s(HIP), s(FOOT_OUT), LEG))
const LEGS_DOWN = both((s) => stretch(s(HIP), s(FOOT_DOWN), LEG))

const TORSO_SIDE: P[] = [
  [291, 163], [289, 177], [270, 184], [252, 191], [255, 212], [259, 238], [266, 282], [257, 316], [277, 331], [300, 338],
]
const TORSO = `M${at(TORSO_SIDE[0])}${through(TORSO_SIDE)}${through([...TORSO_SIDE].reverse().map(mirror))}Z`

// The arc one arm sweeps between its two positions, with a mark every ten degrees.
const SWEEP_RADIUS = 118
const SWEEP_TO = (Math.atan2(SHOULDER[1] - HAND_UP[1], SHOULDER[0] - HAND_UP[0]) * 180) / Math.PI
const sweepPoint = (deg: number, r = SWEEP_RADIUS): P => {
  const a = (deg * Math.PI) / 180
  return mirror([SHOULDER[0] - r * Math.cos(a), SHOULDER[1] - r * Math.sin(a)])
}
const SWEEP = `M${at(sweepPoint(0))}A${SWEEP_RADIUS} ${SWEEP_RADIUS} 0 0 0 ${at(sweepPoint(SWEEP_TO))}`
const SWEEP_MARKS = [0, 10, 20].map((deg) => `M${at(sweepPoint(deg))}L${at(sweepPoint(deg, SWEEP_RADIUS + 7))}`).join('')

// The scale under the drawing: the height divided into quarters, the first quarter into sixths.
const RULE_Y = GROUND + 16
const RULE = [0, 1, 2, 3, 4]
  .map((q) => `M${n(LEFT + (q * HEIGHT) / 4)} ${RULE_Y - 5}v10`)
  .concat([1, 2, 3, 4, 5].map((s) => `M${n(LEFT + (s * HEIGHT) / 24)} ${RULE_Y - 3}v6`))
  .join('')

export default function VitruvianFigure({ className = '', paper = 'var(--color-page)' }: { className?: string; paper?: string }) {
  return (
    <svg
      viewBox="20 6 560 566"
      aria-hidden="true"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {/* the frame, and the lines the proportions are read from */}
      <circle cx={NAVEL[0]} cy={n(NAVEL[1])} r={n(RADIUS)} />
      <rect x={LEFT} y={TOP} width={HEIGHT} height={HEIGHT} />
      <g strokeWidth="0.8" strokeDasharray="1 5">
        <path d={`M${MID} ${TOP}V${GROUND}`} />
        {[0.25, 0.5, 0.75].map((part) => (
          <path key={part} d={`M${LEFT} ${n(TOP + part * HEIGHT)}h${HEIGHT}`} />
        ))}
      </g>
      <path d={`M${LEFT} ${RULE_Y}h${HEIGHT}${RULE}`} strokeWidth="0.9" />

      {/* the second position: arms raised, legs apart */}
      <g fill={paper}>
        {[...ARMS_UP, ...LEGS_OUT].map((d) => (
          <path key={d} d={d} />
        ))}
      </g>

      {/* the first position, in front of it */}
      <g fill={paper}>
        {LEGS_DOWN.map((d) => (
          <path key={d} d={d} />
        ))}
        {/* feet: one seen from the front, one turned out */}
        <ellipse cx="284" cy="544" rx="9" ry="6.5" />
        <path d="M309 537C309 531 322 531 326 536C334 541 349 541 351 546C352 550 344 550 336 550H313C308 550 308 543 309 537Z" />
        <path d={TORSO} />
        {ARMS_OUT.map((d) => (
          <path key={d} d={d} />
        ))}
        {/* neck and head, with hair to the shoulders */}
        <path d="M279 124C268 136 270 160 277 178M321 124C332 136 330 160 323 178" />
        <ellipse cx={MID} cy="138" rx="18.5" ry="26" />
      </g>

      {/* what a drawing of this kind marks on the body */}
      <g strokeWidth="0.9">
        <path d="M282 122C290 113 310 113 318 122" />
        <path d="M285 137h30M300 118v40M294 150h12" strokeDasharray="1 4" />
        <path d="M262 190C276 186 290 187 300 191C310 187 324 186 338 190" />
        <path d="M268 226C278 236 292 236 299 229M332 226C322 236 308 236 301 229" />
        <path d="M300 196V272M284 258C290 262 310 262 316 258" strokeDasharray="1 4" />
        <path d="M276 438C280 444 287 444 291 438M309 438C313 444 320 444 324 438" />
        <circle cx={NAVEL[0]} cy={n(NAVEL[1])} r="2" />
      </g>

      {/* the arc of movement, in the colour of the logo */}
      <g stroke="var(--color-brand)" strokeWidth="2">
        <path d={SWEEP} />
        <path d={SWEEP_MARKS} strokeWidth="1.2" />
      </g>
    </svg>
  )
}

import { describe, expect, it } from 'vitest'
import { FRAME, makePose } from '../test/pose'
import { JOINTS } from './geometry'
import { COLORS, drawOverlay, type OverlayView } from './overlay'
import type { LiveState } from './tracker'

interface Call {
  op: string
  args: unknown[]
  strokeStyle: string
  fillStyle: string
  textAlign: string
  dash: number[]
}

/** A canvas context that writes down what was drawn, with the pen it was drawn with. */
function fakeCanvas() {
  const calls: Call[] = []
  const pen = { strokeStyle: '', fillStyle: '', lineWidth: 0, lineCap: '', lineJoin: '', font: '', textAlign: '', textBaseline: '' }
  let dash: number[] = []
  const record =
    (op: string) =>
    (...args: unknown[]) => {
      calls.push({ op, args, strokeStyle: pen.strokeStyle, fillStyle: pen.fillStyle, textAlign: pen.textAlign, dash: [...dash] })
    }
  const ctx = Object.assign(pen, {
    clearRect: record('clearRect'),
    beginPath: record('beginPath'),
    moveTo: record('moveTo'),
    lineTo: record('lineTo'),
    arc: record('arc'),
    stroke: record('stroke'),
    fill: record('fill'),
    strokeText: record('strokeText'),
    fillText: record('fillText'),
    setLineDash: (next: number[]) => {
      dash = next
    },
  })
  const of = (op: string) => calls.filter((c) => c.op === op)
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls, of, labels: () => of('fillText').map((c) => c.args[0]) }
}

const liveState = (over: Partial<LiveState> = {}): LiveState => ({
  phase: 'active',
  ended: null,
  checks: { person: true, framed: true, joints: true, view: true, resting: false, hold: 1 },
  view: 'front',
  side: 'right',
  wrongArm: false,
  angle: 70,
  turn: 1,
  reps: 0,
  shownReps: null,
  raised: true,
  lastPeak: null,
  bestPeak: null,
  peaks: [],
  targetHits: 0,
  faults: {},
  targetReached: false,
  zone: 'ok',
  cue: 'keep_going',
  ...over,
})

function draw(over: Partial<OverlayView> = {}, state: Partial<LiveState> = {}) {
  const canvas = fakeCanvas()
  drawOverlay(canvas.ctx, FRAME.width, FRAME.height, {
    pose: makePose({ right: 70 }),
    state: liveState(state),
    targetDeg: 90,
    limitDeg: 120,
    mirrored: false,
    ...over,
  })
  return canvas
}

const RAD = Math.PI / 180
/** The arcs centred on the shoulder (the small ones are joint dots). */
const shoulderArcs = (canvas: ReturnType<typeof fakeCanvas>) => canvas.of('arc').filter((c) => (c.args[2] as number) > 50)

describe('the guide lines over the camera picture', () => {
  it('wipes the canvas and draws nothing when nobody is in the picture', () => {
    const { calls } = draw({ pose: null })
    expect(calls).toEqual([expect.objectContaining({ op: 'clearRect', args: [0, 0, 1280, 720] })])
  })

  it('labels the target and the limit from the plan', () => {
    expect(draw().labels()).toEqual(['Target 90°', 'Limit 120°'])
    expect(draw({ targetDeg: 150, limitDeg: 160 }).labels()).toEqual(['Target 150°', 'Limit 160°'])
  })

  it('leaves the limit out when the plan has none', () => {
    const canvas = draw({ limitDeg: null })
    expect(canvas.labels()).toEqual(['Target 90°'])
    expect(canvas.calls.some((c) => c.strokeStyle === COLORS.limit)).toBe(false)
  })

  it('draws the angle as an arc at the shoulder, from the trunk line to the arm', () => {
    const pose = makePose({ right: 70 })
    const canvas = draw({ pose })
    const shoulder = pose[JOINTS.right.shoulder]
    const hip = pose[JOINTS.right.hip]
    const trunk = Math.atan2(hip.y - shoulder.y, hip.x - shoulder.x)
    const [scale, angle] = shoulderArcs(canvas)

    // First the dashed scale as far as the limit, then the angle itself.
    expect(scale.args.slice(0, 2)).toEqual([shoulder.x, shoulder.y])
    expect(scale.args[3]).toBeCloseTo(trunk)
    expect(scale.args[4]).toBeCloseTo(trunk + 120 * RAD)
    expect(scale.dash.length).toBe(2)
    expect(angle.args[4]).toBeCloseTo(trunk + 70 * RAD)
    expect(angle.args[5]).toBe(false) // turn +1: clockwise on screen
    expect(angle.dash).toEqual([])
  })

  it('stretches the scale to the arm when it is past the limit', () => {
    const canvas = draw({ pose: makePose({ right: 150 }) }, { angle: 150, zone: 'over' })
    const [scale] = shoulderArcs(canvas)
    expect((scale.args[4] as number) - (scale.args[3] as number)).toBeCloseTo(150 * RAD)
  })

  it('opens the other way for the other arm', () => {
    const canvas = draw({ pose: makePose({ left: 70 }) }, { side: 'left', turn: -1 })
    const [scale, angle] = shoulderArcs(canvas)
    expect((scale.args[4] as number) - (scale.args[3] as number)).toBeCloseTo(-120 * RAD)
    expect(angle.args[5]).toBe(true)
  })

  it('points the target line where the arm has to go', () => {
    // Right arm of a person facing the camera: it goes out to the left of an unmirrored picture.
    const pose = makePose({ right: 90 })
    const canvas = draw({ pose }, { angle: 90 })
    const shoulder = pose[JOINTS.right.shoulder]
    const elbow = pose[JOINTS.right.elbow]
    const targetLine = canvas.of('lineTo').find((c) => c.strokeStyle === COLORS.target)!
    const [x, y] = targetLine.args as [number, number]
    // Same direction from the shoulder as the upper arm that is at 90°.
    expect(Math.atan2(y - shoulder.y, x - shoulder.x)).toBeCloseTo(Math.atan2(elbow.y - shoulder.y, elbow.x - shoulder.x), 3)
  })
})

describe('a mirrored picture (front camera)', () => {
  it('flips the points left to right, not the labels', () => {
    const pose = makePose({ right: 70 })
    const plain = draw({ pose })
    const mirrored = draw({ pose, mirrored: true })
    const shoulder = pose[JOINTS.right.shoulder]
    expect(shoulderArcs(plain)[0].args[0]).toBe(shoulder.x)
    expect(shoulderArcs(mirrored)[0].args[0]).toBe(1280 - shoulder.x)
    expect(mirrored.labels()).toEqual(['Target 90°', 'Limit 120°'])
  })

  it('opens the arc the other way and grows the labels away from the shoulder', () => {
    const plain = draw()
    const mirrored = draw({ mirrored: true })
    expect(shoulderArcs(plain)[1].args[5]).toBe(false)
    expect(shoulderArcs(mirrored)[1].args[5]).toBe(true)
    // The right arm points left in the camera frame and right in the mirror.
    expect(plain.of('fillText')[0].textAlign).toBe('right')
    expect(mirrored.of('fillText')[0].textAlign).toBe('left')
  })
})

describe('the colour of the measured arm', () => {
  const armColor = (state: Partial<LiveState>) => shoulderArcs(draw({}, state))[1].strokeStyle

  it('is gold while all is well', () => {
    expect(armColor({})).toBe(COLORS.arm)
    expect(armColor({ targetReached: true, raised: false })).toBe(COLORS.arm) // back down after reaching it
  })

  it('turns to the target colour once the target is reached in this repetition', () => {
    expect(armColor({ targetReached: true, raised: true })).toBe(COLORS.target)
  })

  it('turns amber near the limit and red past it, whatever else is true', () => {
    expect(armColor({ zone: 'near', targetReached: true })).toBe(COLORS.near)
    expect(armColor({ zone: 'over', targetReached: true })).toBe(COLORS.limit)
  })
})

describe('arms that are not measured', () => {
  it('are drawn faintly, without angle or lines, when no arm is measured', () => {
    const canvas = draw({}, { side: null, angle: null })
    expect(canvas.labels()).toEqual([])
    expect(shoulderArcs(canvas)).toEqual([])
    const strokes = canvas.of('stroke')
    expect(strokes).toHaveLength(2)
    expect(strokes.every((c) => c.strokeStyle === COLORS.idle)).toBe(true)
  })

  it('shows the other arm faintly next to the measured one', () => {
    const canvas = draw()
    expect(canvas.of('stroke').filter((c) => c.strokeStyle === COLORS.idle)).toHaveLength(1)
    expect(canvas.of('stroke').filter((c) => c.strokeStyle === COLORS.arm)).toHaveLength(2) // the arc and the limb
  })

  it('draws an arm as far as it is visible: without a hidden wrist, not at all without the elbow', () => {
    const noWrist = makePose().map((p, i) => (i === JOINTS.left.wrist ? { ...p, visibility: 0.1 } : p))
    const lines = (pose: ReturnType<typeof makePose>) => {
      const canvas = fakeCanvas()
      drawOverlay(canvas.ctx, 1280, 720, { pose, state: liveState({ side: null, angle: null }), targetDeg: 90, limitDeg: null, mirrored: false })
      return canvas.of('lineTo').length
    }
    expect(lines(makePose())).toBe(6) // two arms of four joints
    expect(lines(noWrist)).toBe(5)
    expect(lines(makePose({ hidden: ['left'] }))).toBe(3)
  })

  it('skips the angle for a pose whose shoulder and hip coincide', () => {
    const pose = makePose({ right: 70 })
    pose[JOINTS.right.hip] = { ...pose[JOINTS.right.shoulder] }
    const canvas = draw({ pose })
    expect(canvas.labels()).toEqual([])
    expect(shoulderArcs(canvas)).toEqual([])
  })
})

describe('the size of the lines and labels', () => {
  /** The label size in canvas pixels. */
  const labelSize = (over: Partial<OverlayView> = {}) => Number(/(\d+)px/.exec(draw(over).ctx.font)![1])

  it('follows the camera resolution when the picture is shown at its own size', () => {
    expect(labelSize()).toBe(22) // a 1280-wide picture
    expect(labelSize({ scale: 1 })).toBe(22)
  })

  it('grows when the picture is shown smaller, so the labels still read on a phone', () => {
    // Four canvas pixels to one on the screen: 48 here is 12 on the screen.
    expect(labelSize({ scale: 4 })).toBe(48)
  })
})

describe('a target and a limit that are close together', () => {
  const labelHeights = (targetDeg: number, limitDeg: number) =>
    draw({ targetDeg, limitDeg }).of('fillText').map((c) => c.args[2] as number)

  it('keeps their labels a line apart instead of writing one over the other', () => {
    const [target, limit] = labelHeights(60, 63)
    expect(target - limit).toBeCloseTo(22 * 1.2) // the limit is the higher line, so its label goes above
  })

  it('moves the label of the limit down when its line is the lower one', () => {
    const [target, limit] = labelHeights(120, 117)
    expect(limit - target).toBeCloseTo(22 * 1.2)
  })

  it('leaves the labels where the lines end when there is room', () => {
    const [target, limit] = labelHeights(60, 120)
    expect(Math.abs(limit - target)).toBeGreaterThan(100)
  })
})

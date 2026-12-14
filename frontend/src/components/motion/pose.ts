// How the figure moves for each exercise: turns of the arm at the shoulder and
// the elbow, the way a physical therapist describes the movement. Skin near a
// joint follows part of the turn, so the shoulder stretches rather than hinges.
import type { Exercise } from '../../api/types'
import { A_POSE, armAxis, armBone, BONE_COUNT, elbow, LEVELS, shoulder, type SideSign, type Vec3 } from './body'

/** A 3 x 3 rotation, row by row. */
export type Mat3 = [number, number, number, number, number, number, number, number, number]

/** Where a bone is: a point p of it, as modelled, is now at `to + R (p - from)`. */
export interface BonePose {
  R: Mat3
  from: Vec3
  to: Vec3
}

export interface MotionInfo {
  name: string
  /** For the description read out in place of the picture. */
  motion: string
  plane: string
  /** The far end of the scale, in degrees. */
  max: number
  /** The angle shown when no target is set. */
  target: number
  /** What the angle is measured at. */
  measured: string
}

export const MOTION: Record<Exercise, MotionInfo> = {
  flexion: { name: 'Flexion', motion: 'the arm raised forward', plane: 'Sagittal plane', max: 180, target: 150, measured: 'Shoulder angle' },
  abduction: { name: 'Abduction', motion: 'the arm raised out to the side', plane: 'Frontal plane', max: 180, target: 150, measured: 'Shoulder angle' },
  scaption: { name: 'Scaption', motion: 'the arm raised between the front and the side', plane: 'Scapular plane', max: 180, target: 140, measured: 'Shoulder angle' },
  external_rotation: {
    name: 'External rotation',
    motion: 'the forearm turned outward with the elbow at the side',
    plane: 'Transverse plane',
    max: 90,
    target: 60,
    measured: 'Rotation',
  },
}

const DOWN: Vec3 = [0, -1, 0]
const UP: Vec3 = [0, 1, 0]
const FORWARD: Vec3 = [0, 0, 1]
const SCAPULAR_PLANE = (35 * Math.PI) / 180 // forward of the frontal plane
const REST_ABDUCTION = 6 // degrees: a hanging arm clears the hip
export const rad = (deg: number) => (deg * Math.PI) / 180

export const IDENTITY: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1]

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
export const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k]
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const unit = (a: Vec3): Vec3 => scale(a, 1 / (Math.hypot(a[0], a[1], a[2]) || 1))

export const apply = (R: Mat3, v: Vec3): Vec3 => [
  R[0] * v[0] + R[1] * v[1] + R[2] * v[2],
  R[3] * v[0] + R[4] * v[1] + R[5] * v[2],
  R[6] * v[0] + R[7] * v[1] + R[8] * v[2],
]

export function multiply(A: Mat3, B: Mat3): Mat3 {
  const out = new Array(9).fill(0) as Mat3
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) out[r * 3 + c] = A[r * 3] * B[c] + A[r * 3 + 1] * B[3 + c] + A[r * 3 + 2] * B[6 + c]
  return out
}

/** Rotation by `angle` round the unit axis k (Rodrigues). */
export function rotation(k: Vec3, angle: number): Mat3 {
  const [x, y, z] = k
  const c = Math.cos(angle)
  const s = Math.sin(angle)
  const t = 1 - c
  return [t * x * x + c, t * x * y - s * z, t * x * z + s * y, t * x * y + s * z, t * y * y + c, t * y * z - s * x, t * x * z - s * y, t * y * z + s * x, t * z * z + c]
}

/** One turn round an axis. A joint's movement is a few of them, one after another. */
interface Turn {
  axis: Vec3
  angle: number
}
/** Swings a hanging arm up by `angle` toward the level direction d. */
const raise = (d: Vec3, angle: number): Turn => ({ axis: unit(cross(DOWN, d)), angle })
/** The turns one after another, each taken `share` of the way (0 to 1). */
const compose = (turns: Turn[], share = 1) => turns.reduce((R, t) => multiply(rotation(t.axis, t.angle * share), R), IDENTITY)

/** The level direction the arm rises toward. */
export function raiseDirection(exercise: Exercise, side: SideSign): Vec3 {
  if (exercise === 'flexion') return FORWARD
  if (exercise === 'abduction') return [side, 0, 0]
  return [side * Math.cos(SCAPULAR_PLANE), 0, Math.sin(SCAPULAR_PLANE)]
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2)

/** Seconds for one repetition: rest, raise, hold at the top, lower. */
export const REPETITION = 5.6

/** The angle `seconds` into the exercise, going up to `target` and back. */
export function repetitionAngle(seconds: number, target: number): number {
  const p = (((seconds % REPETITION) + REPETITION) % REPETITION) / REPETITION
  if (p < 0.08) return 0
  if (p < 0.44) return target * easeInOut((p - 0.08) / 0.36)
  if (p < 0.58) return target
  if (p < 0.92) return target * (1 - easeInOut((p - 0.58) / 0.34))
  return 0
}

interface ArmMotion {
  shoulder: Turn[]
  /** Turns of the forearm, after the shoulder's. */
  elbow: Turn[]
  /** How far the shoulder rises (the shoulder blade turning up late in a raise). */
  lift: number
}

function armMotion(exercise: Exercise | null, degrees: number, side: SideSign, seconds: number): ArmMotion {
  const hang = raise([side, 0, 0], -rad(A_POSE)) // from the modelled pose to straight down
  if (!exercise) return { shoulder: [hang, raise([side, 0, 0], rad(REST_ABDUCTION + 1.2 * Math.sin(seconds * 0.8)))], elbow: [], lift: 0 }
  if (exercise === 'external_rotation') {
    // Elbow bent to a right angle at the side (a little away from the trunk, as
    // with a towel roll), then the forearm turns outward round the upper arm.
    const at = [hang, raise([side, 0, 0], rad(9))]
    const humerus = apply(compose(at), UP)
    return { shoulder: at, elbow: [raise(FORWARD, Math.PI / 2), { axis: humerus, angle: side * rad(degrees) }], lift: 0 }
  }
  const lift = 0.024 * smooth(60, 170, degrees)
  if (exercise === 'flexion') {
    // The small resting abduction fades as the arm comes forward.
    const resting = REST_ABDUCTION * (1 - smooth(0, 40, degrees))
    return { shoulder: [hang, raise([side, 0, 0], rad(resting)), raise(FORWARD, rad(degrees))], elbow: [], lift }
  }
  return { shoulder: [hang, raise(raiseDirection(exercise, side), rad(Math.max(degrees, REST_ABDUCTION)))], elbow: [], lift }
}

/** Index of a bone's pose in what `posture` returns, for a point that follows it `level` of the way. */
export const poseIndex = (bone: number, level: number) => bone * (LEVELS + 1) + level

/** Where every bone is, for every level of following it (see `poseIndex`): the arm
 *  on `side` at `degrees` of the exercise, the other hanging and swaying a little. */
export function posture(exercise: Exercise, degrees: number, side: SideSign, seconds = 0): BonePose[] {
  const still: BonePose = { R: IDENTITY, from: [0, 0, 0], to: [0, 0, 0] }
  const poses: BonePose[] = new Array(BONE_COUNT * (LEVELS + 1)).fill(still)
  for (const s of [-1, 1] as SideSign[]) {
    const m = armMotion(s === side ? exercise : null, degrees, s, seconds)
    const sh = shoulder(s)
    const el = elbow(s)
    const first = armBone(s)
    const upper = compose(m.shoulder)
    const shNow: Vec3 = [sh[0], sh[1] + m.lift, sh[2]]
    const elNow = add(shNow, apply(upper, sub(el, sh)))
    for (let level = 0; level <= LEVELS; level++) {
      const share = level / LEVELS
      poses[poseIndex(first, level)] = { R: compose(m.shoulder, share), from: sh, to: [sh[0], sh[1] + m.lift * share, sh[2]] }
      poses[poseIndex(first + 1, level)] = { R: multiply(compose(m.elbow, share), upper), from: el, to: elNow }
    }
    const hand = poses[poseIndex(first + 1, LEVELS)] // the hand goes with the forearm
    for (let level = 0; level <= LEVELS; level++) poses[poseIndex(first + 2, level)] = hand
  }
  return poses
}

/** The protractor drawn round the moving joint: its centre, and the directions of
 *  0° and 90° of the movement, so a point of the scale at `a` degrees is
 *  `centre + radius (zero cos a + quarter sin a)`. */
export interface Scale {
  centre: Vec3
  zero: Vec3
  quarter: Vec3
  radius: number
}

export function scaleFor(exercise: Exercise, degrees: number, side: SideSign): Scale {
  const m = armMotion(exercise, degrees, side, 0)
  const sh = shoulder(side)
  const shNow: Vec3 = [sh[0], sh[1] + m.lift, sh[2]]
  if (exercise === 'external_rotation') {
    const upper = compose(m.shoulder)
    const elNow = add(shNow, apply(upper, sub(elbow(side), sh)))
    const hanging = apply(upper, armAxis(side)) // the forearm's direction before the elbow bends
    const zero = apply(rotation(m.elbow[0].axis, m.elbow[0].angle), hanging)
    const humerus = m.elbow[1].axis
    return { centre: elNow, zero, quarter: apply(rotation(humerus, (side * Math.PI) / 2), zero), radius: 0.36 }
  }
  return { centre: shNow, zero: DOWN, quarter: raiseDirection(exercise, side), radius: 0.78 }
}

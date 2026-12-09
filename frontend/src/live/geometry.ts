// Shoulder geometry from pose landmarks, for the live view. It is the same
// arithmetic as the CV service (services/cv-pipeline/app/angles.py and
// movement.py), so the angle on screen and the angle in the report agree.

import type { Side } from '../api/types'

/** One pose landmark in pixels of the video frame, with MediaPipe's visibility (0 to 1). */
export interface Landmark {
  x: number
  y: number
  visibility: number
}

/** The 33 MediaPipe Pose landmarks of one person. */
export type Pose = Landmark[]
export type Vec = [number, number]
export type CameraView = 'front' | 'side' | 'oblique' | 'unknown'

export const NOSE = 0
export const JOINTS: Record<Side, { shoulder: number; elbow: number; wrist: number; hip: number }> = {
  left: { shoulder: 11, elbow: 13, wrist: 15, hip: 23 },
  right: { shoulder: 12, elbow: 14, wrist: 16, hip: 24 },
}
export const EARS: Record<Side, number> = { left: 7, right: 8 }
export const SIDES: Side[] = ['left', 'right']
export const otherSide = (side: Side): Side => (side === 'left' ? 'right' : 'left')

/** Below this a joint counts as hidden (analysis.py MIN_VISIBILITY). */
export const MIN_VISIBILITY = 0.5
// Shoulder width over torso height: about 0.75 facing the camera, near 0 side-on (movement.py).
const FRONT_MIN_RATIO = 0.5
const SIDE_MAX_RATIO = 0.25

export const between = (from: Landmark, to: Landmark): Vec => [to.x - from.x, to.y - from.y]
export const cross = (a: Vec, b: Vec) => a[0] * b[1] - a[1] * b[0]

/** Angle in degrees between two vectors, or null when either has no length. */
export function angleBetween(a: Vec, b: Vec): number | null {
  const n = Math.hypot(a[0], a[1]) * Math.hypot(b[0], b[1])
  if (n === 0) return null
  const cos = (a[0] * b[0] + a[1] * b[1]) / n
  return (Math.acos(Math.min(1, Math.max(-1, cos))) * 180) / Math.PI
}

/** `v` turned by `deg` degrees (clockwise on screen, where y points down). */
export function rotate(v: Vec, deg: number): Vec {
  const r = (deg * Math.PI) / 180
  return [v[0] * Math.cos(r) - v[1] * Math.sin(r), v[0] * Math.sin(r) + v[1] * Math.cos(r)]
}

export const isVisible = (pose: Pose, joints: number[]) => joints.every((j) => pose[j].visibility >= MIN_VISIBILITY)

/** Arm elevation: the angle at the shoulder between the trunk (to the hip) and
 *  the upper arm (to the elbow). 0° with the arm at the side, 180° overhead.
 *  Null when the shoulder, elbow or hip is hidden. */
export function elevation(pose: Pose, side: Side): number | null {
  const { shoulder, elbow, hip } = JOINTS[side]
  if (!isVisible(pose, [shoulder, elbow, hip])) return null
  return angleBetween(between(pose[shoulder], pose[hip]), between(pose[shoulder], pose[elbow]))
}

/** Shoulder width over torso height in the picture, or null for a degenerate pose.
 *  Hidden joints are used too: side-on, MediaPipe puts the far shoulder next to
 *  the near one, which is exactly the signal. */
export function shoulderRatio(pose: Pose): number | null {
  const [ls, rs, lh, rh] = [JOINTS.left.shoulder, JOINTS.right.shoulder, JOINTS.left.hip, JOINTS.right.hip].map((j) => pose[j])
  const torso = Math.abs((lh.y + rh.y) / 2 - (ls.y + rs.y) / 2)
  return torso > 0 ? Math.abs(ls.x - rs.x) / torso : null
}

export function viewOf(ratio: number | null): CameraView {
  if (ratio === null) return 'unknown'
  return ratio >= FRONT_MIN_RATIO ? 'front' : ratio <= SIDE_MAX_RATIO ? 'side' : 'oblique'
}

/** Which way the arm is turned away from the trunk on screen: 1 or -1, the sign
 *  to give `rotate` so that the trunk line lands on the arm. 0 when the arm lies
 *  along the trunk and the picture cannot tell. */
export function turnOf(pose: Pose, side: Side): 1 | -1 | 0 {
  const { shoulder, elbow, hip } = JOINTS[side]
  const trunk = between(pose[shoulder], pose[hip])
  const arm = between(pose[shoulder], pose[elbow])
  const c = cross(trunk, arm)
  // Relative to the lengths, so rounding in a perfectly straight line is not read as a turn.
  if (Math.abs(c) <= 1e-6 * Math.hypot(trunk[0], trunk[1]) * Math.hypot(arm[0], arm[1])) return 0
  return c > 0 ? 1 : -1
}

/** The way the arm will turn once it is raised, for drawing the target before
 *  it moves: away from the other shoulder when the person faces the camera,
 *  toward the nose (forward) when they stand side-on. */
export function expectedTurn(pose: Pose, side: Side, view: CameraView): 1 | -1 {
  const { shoulder, hip } = JOINTS[side]
  const trunk = between(pose[shoulder], pose[hip])
  const outward = view === 'side' ? between(pose[shoulder], pose[NOSE]) : between(pose[JOINTS[otherSide(side)].shoulder], pose[shoulder])
  return cross(trunk, outward) >= 0 ? 1 : -1
}

// ---- how the movement is done (movement.py) ------------------------------------

/** Tilt of the trunk line (hip to shoulder) from upright in the picture, in
 *  degrees: positive when the shoulder is to the right of the hip. Null when
 *  either is hidden. */
export function trunkTilt(pose: Pose, side: Side): number | null {
  const { shoulder, hip } = JOINTS[side]
  if (!isVisible(pose, [shoulder, hip])) return null
  const [dx, dy] = between(pose[hip], pose[shoulder])
  return (Math.atan2(dx, -dy) * 180) / Math.PI
}

/** How far the shoulder is below the ear in the picture, in pixels. It shrinks
 *  when the shoulder is shrugged. Null when either is hidden. */
export function earGap(pose: Pose, side: Side): number | null {
  const { shoulder } = JOINTS[side]
  if (!isVisible(pose, [EARS[side], shoulder])) return null
  return pose[shoulder].y - pose[EARS[side]].y
}

/** Bend of the elbow in degrees: 0 for a straight arm. Null when the shoulder,
 *  elbow or wrist is hidden. */
export function elbowBend(pose: Pose, side: Side): number | null {
  const { shoulder, elbow, wrist } = JOINTS[side]
  if (!isVisible(pose, [shoulder, elbow, wrist])) return null
  const inner = angleBetween(between(pose[elbow], pose[shoulder]), between(pose[elbow], pose[wrist]))
  return inner === null ? null : 180 - inner
}

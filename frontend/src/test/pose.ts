// Made-up poses for the live coaching tests: a standing figure in a 1280 x 720
// frame whose arms are at exactly the elevation angles asked for.

import type { Side } from '../api/types'
import { type Landmark, type Pose, type Vec, EARS, JOINTS, NOSE, rotate } from '../live/geometry'

export const FRAME = { width: 1280, height: 720 }

export interface PoseSpec {
  /** Facing the camera, or side-on (facing the right edge of the picture). */
  view?: 'front' | 'side'
  /** Elevation of each arm in degrees. */
  left?: number
  right?: number
  /** Arms whose elbow the tracker could not see. */
  hidden?: Side[]
  /** Moves the whole figure down, for example out of the bottom of the picture. */
  dy?: number
  /** Shoulder width as a share of the facing-camera width (1 = front, about 0.5 = oblique). */
  turn?: number
  /** Leans the trunk: the shoulders and the head move this many pixels to the right over the hips
   *  (the trunk is 200 px tall, so 70 is about 19°). */
  lean?: number
  /** Shrugs a shoulder: the share of its 70 px gap to the ear that is closed. */
  shrug?: Partial<Record<Side, number>>
  /** Bends an elbow by this many degrees (0 = straight arm). */
  bend?: Partial<Record<Side, number>>
  /** Ears the tracker could not see. */
  noEars?: boolean
}

const at = (x: number, y: number, visibility = 0.95): Landmark => ({ x, y, visibility })

export function makePose({ view = 'front', left = 10, right = 10, hidden = [], dy = 0, turn = 1, lean = 0, shrug = {}, bend = {}, noEars = false }: PoseSpec = {}): Pose {
  const cx = 640
  const half = view === 'front' ? 70 * turn : 3
  const pose: Pose = Array.from({ length: 33 }, () => at(cx + lean, 250 + dy))
  pose[NOSE] = at((view === 'front' ? cx : cx + 40) + lean, 170 + dy)
  // An unmirrored camera frame: the person's left is on the right of the picture.
  const sign: Record<Side, number> = { left: 1, right: -1 }
  for (const side of ['left', 'right'] as const) {
    const j = JOINTS[side]
    const shoulder = at(cx + lean + sign[side] * half, 250 + dy - 70 * (shrug[side] ?? 0))
    const hip = at(cx + sign[side] * half * 0.7, 450 + dy)
    pose[EARS[side]] = at(cx + lean + (view === 'front' ? sign[side] * 25 : 10), 180 + dy, noEars ? 0.1 : 0.95)
    const trunk: Vec = [hip.x - shoulder.x, hip.y - shoulder.y]
    const length = Math.hypot(trunk[0], trunk[1])
    // Facing the camera each arm goes out to its own side; side-on both go forward (to the right).
    const outward = view === 'front' ? -sign[side] : -1
    const [ux, uy] = rotate([trunk[0] / length, trunk[1] / length], outward * (side === 'left' ? left : right))
    const visibility = hidden.includes(side) ? 0.1 : 0.95
    pose[j.shoulder] = shoulder
    pose[j.hip] = hip
    const elbow = at(shoulder.x + 110 * ux, shoulder.y + 110 * uy, visibility)
    const [fx, fy] = rotate([ux, uy], outward * (bend[side] ?? 0))
    pose[j.elbow] = elbow
    pose[j.wrist] = at(elbow.x + 100 * fx, elbow.y + 100 * fy, visibility)
  }
  return pose
}

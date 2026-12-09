// The guide lines drawn over the live camera picture: the arm and trunk that
// are measured, the angle between them as an arc at the shoulder, and two lines
// from the shoulder for the plan's target and its do-not-exceed limit.
//
// The canvas has the video's own pixel size, so a landmark is drawn at its
// coordinates. A front camera is shown mirrored (like a mirror, which is what
// people expect): the points are flipped here, not the canvas, so the labels
// still read left to right. Lines and labels are sized for the screen, not for
// the camera: a 1080p picture shown small on a phone still has readable labels.

import type { Side } from '../api/types'
import { type Pose, type Vec, JOINTS, SIDES, isVisible, rotate } from './geometry'
import type { LiveState } from './tracker'

export interface OverlayView {
  pose: Pose | null
  state: LiveState
  targetDeg: number
  limitDeg: number | null
  /** The picture is shown flipped left to right (front camera). */
  mirrored: boolean
  /** Canvas pixels per pixel on the screen: above 1 when the picture is shown smaller than the camera's size. */
  scale?: number
}

/** The thinnest line that still reads on the screen, in screen pixels. */
const MIN_LINE_PX = 2.2
/** The height of the label text, in line widths. */
const LABEL_SIZE = 5.5

export const COLORS = {
  idle: '#e8eef6', // an arm that is in view but not measured
  arm: '#5aa9ff', // the measured arm: the app's blue, lightened for a camera picture
  target: '#34d3b4',
  near: '#f8b84a',
  limit: '#ff6b66',
  track: 'rgb(255 255 255 / 0.55)',
  outline: 'rgb(0 0 0 / 0.65)',
} as const

type Ctx = CanvasRenderingContext2D
const RAD = Math.PI / 180

export function drawOverlay(ctx: Ctx, width: number, height: number, view: OverlayView): void {
  ctx.clearRect(0, 0, width, height)
  const { pose, state, mirrored } = view
  if (!pose) return

  // A line width that reads at any camera resolution and at any size on the screen.
  const unit = Math.max(2, width / 320, MIN_LINE_PX * (view.scale ?? 1))
  const at = (j: number): Vec => [mirrored ? width - pose[j].x : pose[j].x, pose[j].y]
  const measured = state.side !== null && state.angle !== null ? state.side : null
  const armColor = state.zone === 'over' ? COLORS.limit : state.zone === 'near' ? COLORS.near : state.targetReached && state.raised ? COLORS.target : COLORS.arm

  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.setLineDash([])

  // The other arm, when it can be seen, is drawn faintly so the person sees they are tracked.
  for (const side of SIDES) {
    if (side !== measured) drawLimb(ctx, pose, side, at, COLORS.idle, unit * 0.75)
  }
  if (measured === null) return

  const j = JOINTS[measured]
  const shoulder = at(j.shoulder)
  const hip = at(j.hip)
  const trunk: Vec = [hip[0] - shoulder[0], hip[1] - shoulder[1]]
  const torso = Math.hypot(trunk[0], trunk[1])
  if (torso === 0) return
  const down: Vec = [trunk[0] / torso, trunk[1] / torso]
  // Mirroring flips which way a turn goes on screen.
  const turn = mirrored ? -state.turn : state.turn
  const angle = state.angle!
  const radius = torso * 0.42
  const reach = torso * 0.95
  const from = Math.atan2(down[1], down[0])
  const sweepTo = (deg: number) => from + turn * deg * RAD
  const arc = (deg: number) => {
    ctx.beginPath()
    ctx.arc(shoulder[0], shoulder[1], radius, from, sweepTo(deg), turn < 0)
    ctx.stroke()
  }

  // The scale: a thin arc from the trunk as far as the movement may go.
  ctx.strokeStyle = COLORS.track
  ctx.lineWidth = unit * 0.6
  ctx.setLineDash([unit * 1.5, unit * 2.5])
  arc(Math.max(view.limitDeg ?? 0, view.targetDeg, angle))
  ctx.setLineDash([])

  // The two lines from the shoulder: where to get to, and where not to go.
  const ray = (deg: number, color: string, text: string) => {
    const [dx, dy] = rotate(down, turn * deg)
    const end: Vec = [shoulder[0] + dx * reach, shoulder[1] + dy * reach]
    ctx.strokeStyle = color
    ctx.lineWidth = unit
    ctx.setLineDash([unit * 3, unit * 2.5])
    ctx.beginPath()
    ctx.moveTo(shoulder[0], shoulder[1])
    ctx.lineTo(end[0], end[1])
    ctx.stroke()
    ctx.setLineDash([])
    return { text, x: end[0] + dx * unit * 3, y: end[1] + dy * unit * 3, dx, color }
  }
  const labels = [ray(view.targetDeg, COLORS.target, `Target ${view.targetDeg}°`)]
  if (view.limitDeg !== null) labels.push(ray(view.limitDeg, COLORS.limit, `Limit ${view.limitDeg}°`))
  // A target and a limit a few degrees apart, or a small figure, would put one
  // label on top of the other: the limit's moves a line away from the target's.
  const [target, limit] = labels
  const lineHeight = unit * LABEL_SIZE * 1.2
  if (limit && Math.abs(limit.y - target.y) < lineHeight) limit.y = target.y + (limit.y > target.y ? lineHeight : -lineHeight)
  for (const l of labels) drawLabel(ctx, l.text, [l.x, l.y], l.dx, l.color, unit)

  // The measured arm and its angle, on top.
  ctx.strokeStyle = armColor
  ctx.lineWidth = unit * 2
  arc(angle)
  drawLimb(ctx, pose, measured, at, armColor, unit * 1.5)
}

/** Hip to shoulder to elbow to wrist of one side, as far as the joints are visible. */
function drawLimb(ctx: Ctx, pose: Pose, side: Side, at: (j: number) => Vec, color: string, lineWidth: number) {
  const j = JOINTS[side]
  const chain = [j.hip, j.shoulder, j.elbow, j.wrist]
  // The wrist is not needed for the angle, so an arm without it is still drawn.
  const joints = isVisible(pose, chain) ? chain : isVisible(pose, chain.slice(0, 3)) ? chain.slice(0, 3) : []
  if (joints.length === 0) return
  ctx.strokeStyle = color
  ctx.fillStyle = color
  ctx.lineWidth = lineWidth
  ctx.beginPath()
  joints.forEach((joint, i) => {
    const [x, y] = at(joint)
    if (i === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  })
  ctx.stroke()
  for (const joint of joints) {
    const [x, y] = at(joint)
    ctx.beginPath()
    ctx.arc(x, y, lineWidth * 1.1, 0, 2 * Math.PI)
    ctx.fill()
  }
}

/** A short label with a dark edge, so it reads on any background. It grows away
 *  from the shoulder: to the right of a line that points right, to the left otherwise. */
function drawLabel(ctx: Ctx, text: string, [x, y]: Vec, dx: number, color: string, unit: number) {
  ctx.font = `600 ${Math.round(unit * LABEL_SIZE)}px system-ui, sans-serif`
  ctx.textAlign = dx >= 0 ? 'left' : 'right'
  ctx.textBaseline = 'middle'
  ctx.lineWidth = unit
  ctx.strokeStyle = COLORS.outline
  ctx.strokeText(text, x, y)
  ctx.fillStyle = color
  ctx.fillText(text, x, y)
}

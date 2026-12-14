// The arithmetic of setting an angle by pointing at the exercise figure's scale.

type Point = readonly [number, number]

/** The angle, in degrees, that a point of the screen stands for on a figure's
 *  scale: measured at `joint` from straight down toward the raised side, as the
 *  figure draws it. `box` is where the drawing is on screen and `viewBox` the
 *  part of its own coordinates shown there (fitted and centred, as an SVG is by
 *  default). A point on the far side of the body counts as the nearer end of the
 *  scale, so the pointer can overshoot either end without the angle jumping. */
export function pointerAngle(
  box: { left: number; top: number; width: number; height: number },
  viewBox: string,
  joint: Point,
  clientX: number,
  clientY: number,
): number {
  const [vx, vy, vw, vh] = viewBox.split(' ').map(Number)
  const k = Math.min(box.width / vw, box.height / vh) || 1 // a drawing that is not laid out yet has no size
  const x = vx + (clientX - box.left - (box.width - vw * k) / 2) / k
  const y = vy + (clientY - box.top - (box.height - vh * k) / 2) / k
  const deg = (Math.atan2(x - joint[0], y - joint[1]) * 180) / Math.PI
  if (deg >= 0) return deg
  return deg > -90 ? 0 : 180
}

/** Dragging moves in steps of this many degrees, the steps targets are prescribed in; the keys move by one. */
export const DRAG_STEP = 5

/** A dragged angle: on the nearest step, and inside what is allowed. */
export const settle = (deg: number, min: number, max: number, step = DRAG_STEP) =>
  Math.min(max, Math.max(min, Math.round(deg / step) * step))

/** Where a key moves a value on the scale to; null for a key that does not move it. */
export function keyMove(key: string, value: number, min: number, max: number): number | null {
  const by: Record<string, number> = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 10, PageDown: -10 }
  if (key === 'Home') return min
  if (key === 'End') return max
  if (!(key in by)) return null
  return Math.min(max, Math.max(min, value + by[key]))
}

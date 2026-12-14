import { COLORS } from './overlay'

/** One tracked frame: when it was, and the angle of the arm (null while it was not in view). */
export interface TracePoint {
  t: number
  angle: number | null
}

/** How much of the movement the live curve shows. */
export const TRACE_WINDOW_MS = 12_000

/** Add a frame to the curve's history and forget what has scrolled out of it. */
export function pushTrace(history: TracePoint[], point: TracePoint): void {
  history.push(point)
  const oldest = point.t - TRACE_WINDOW_MS
  let drop = 0
  while (drop < history.length && history[drop].t < oldest) drop++
  if (drop > 0) history.splice(0, drop)
}

export interface TraceView {
  /** The time at the right-hand edge. */
  now: number
  targetDeg: number
  limitDeg: number | null
  /** Device pixels to a CSS pixel, so lines are as thick on every screen. */
  scale?: number
}

/** The top of the scale: above the target, the limit and anything the arm reached. */
export function traceTop(history: TracePoint[], view: Pick<TraceView, 'targetDeg' | 'limitDeg'>): number {
  let top = Math.max(view.targetDeg, view.limitDeg ?? 0)
  for (const p of history) if (p.angle !== null && p.angle > top) top = p.angle
  return Math.ceil((top + 10) / 30) * 30
}

/** The angle of the arm over the last seconds, newest at the right, with a line
 *  for the target and one for the limit. It is drawn straight onto a canvas on
 *  every tracked frame, so a moving curve costs no rendering of the page. */
export function drawTrace(ctx: CanvasRenderingContext2D, width: number, height: number, history: TracePoint[], view: TraceView): void {
  const k = view.scale ?? 1
  const top = traceTop(history, view)
  const x = (t: number) => width - ((view.now - t) / TRACE_WINDOW_MS) * width
  const y = (deg: number) => height - (Math.max(0, deg) / top) * (height - 2 * k) - k

  ctx.clearRect(0, 0, width, height)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  const level = (deg: number, color: string) => {
    ctx.strokeStyle = color
    ctx.lineWidth = 1.5 * k
    ctx.setLineDash([4 * k, 5 * k])
    ctx.beginPath()
    ctx.moveTo(0, y(deg))
    ctx.lineTo(width, y(deg))
    ctx.stroke()
  }
  level(view.targetDeg, COLORS.target)
  if (view.limitDeg !== null) level(view.limitDeg, COLORS.limit)

  ctx.setLineDash([])
  ctx.strokeStyle = COLORS.arm
  ctx.lineWidth = 2.5 * k
  ctx.beginPath()
  let drawing = false
  for (const p of history) {
    if (p.angle === null) {
      drawing = false // the arm was out of view: the curve breaks there
      continue
    }
    if (drawing) ctx.lineTo(x(p.t), y(p.angle))
    else ctx.moveTo(x(p.t), y(p.angle))
    drawing = true
  }
  ctx.stroke()

  // where the arm is now
  const last = history[history.length - 1]
  if (last && last.angle !== null) {
    ctx.fillStyle = COLORS.arm
    ctx.beginPath()
    ctx.arc(x(last.t), y(last.angle), 3.5 * k, 0, 2 * Math.PI)
    ctx.fill()
  }
}

/** Draw the curve on a canvas of the page, at the sharpness of the screen. A canvas that is not laid out yet is left alone. */
export function paintTrace(canvas: HTMLCanvasElement, history: TracePoint[], view: TraceView): void {
  const scale = view.scale ?? (window.devicePixelRatio || 1)
  const width = Math.round(canvas.clientWidth * scale)
  const height = Math.round(canvas.clientHeight * scale)
  if (width === 0 || height === 0) return
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width
    canvas.height = height
  }
  const ctx = canvas.getContext('2d')
  if (ctx) drawTrace(ctx, width, height, history, { ...view, scale })
}

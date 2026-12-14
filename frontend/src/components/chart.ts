// The arithmetic of the line charts (LineChart.tsx), apart from the drawing.

type XY = readonly [number, number]

/** A coordinate as it is written in a path: two decimals are finer than a pixel. */
const n = (v: number) => String(Math.round(v * 100) / 100)

/** A straight line from point to point. */
export const linePath = (pts: readonly XY[]) => pts.map(([x, y], i) => `${i ? 'L' : 'M'}${n(x)} ${n(y)}`).join('')

/** A smooth line through the points, left to right, that never swings past a
 *  point on its way to the next one (a monotone cubic curve): a score that only
 *  went up is never drawn dipping. Two points make a straight line. */
export function smoothPath(pts: readonly XY[]): string {
  if (pts.length < 3) return linePath(pts)
  const slope = pts.slice(1).map(([x, y], i) => (y - pts[i][1]) / (x - pts[i][0]))
  // The direction of the curve at each point: flat at a peak or a dip, and
  // otherwise between the slopes on either side, nearer the gentler one.
  const lean = pts.map((_, i) => {
    if (i === 0) return slope[0]
    if (i === pts.length - 1) return slope[i - 1]
    const [before, after] = [slope[i - 1], slope[i]]
    return before * after <= 0 ? 0 : (2 * before * after) / (before + after)
  })
  let d = `M${n(pts[0][0])} ${n(pts[0][1])}`
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1]
    const [x1, y1] = pts[i]
    const third = (x1 - x0) / 3
    d += `C${n(x0 + third)} ${n(y0 + lean[i - 1] * third)} ${n(x1 - third)} ${n(y1 - lean[i] * third)} ${n(x1)} ${n(y1)}`
  }
  return d
}

/** A line through the points that leaves and reaches every point level, like a
 *  step with its corners eased: between two points the curve is steepest half-way.
 *  For a chart of a few readings, where each reading is a place the line rests. */
export function easePath(pts: readonly XY[]): string {
  if (pts.length === 0) return ''
  let d = `M${n(pts[0][0])} ${n(pts[0][1])}`
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1]
    const [x1, y1] = pts[i]
    const half = (x0 + x1) / 2
    d += `C${n(half)} ${n(y0)} ${n(half)} ${n(y1)} ${n(x1)} ${n(y1)}`
  }
  return d
}

/** The range of a scale of angles that holds every value given: from the
 *  multiple of `step` at or under the lowest to the one at or over the highest,
 *  never under 0 and never empty. */
export function angleRange(values: readonly number[], step = 30): { low: number; high: number } {
  const low = Math.max(0, Math.floor(Math.min(...values) / step) * step)
  const high = Math.ceil(Math.max(...values) / step) * step
  return { low, high: Math.max(high, low + step) }
}

/** Which of `count` points get a label when there is room for `most`: spread
 *  evenly, always with the first and the last. Asking for 4 gives a subset of
 *  asking for 7, so a narrow chart shows some of the labels of a wide one. */
export function pickLabels(count: number, most: number): number[] {
  if (count <= most) return Array.from({ length: count }, (_, i) => i)
  return Array.from({ length: most }, (_, k) => Math.round((k * (count - 1)) / (most - 1)))
}

/** How far across the plot, in percent, point `i` of `count` is: from edge to edge, and one point alone in the middle. */
export const across = (i: number, count: number) => (count === 1 ? 50 : (i / (count - 1)) * 100)

/** The point of `count` nearest to a position on screen, for a plot that runs from `left` over `width` pixels. */
export function nearest(clientX: number, left: number, width: number, count: number): number {
  if (width <= 0) return 0 // a plot that is not laid out yet
  const share = Math.min(1, Math.max(0, (clientX - left) / width))
  return Math.round(share * (count - 1))
}

/** Moves labels that would print over each other apart: `at` are their heights
 *  in pixels, and each ends up at least `gap` from the next, the pair shifted
 *  evenly up and down. The order of the input is kept. */
export function spread(at: readonly number[], gap: number): number[] {
  const order = at.map((y, i) => ({ y, i })).sort((a, b) => a.y - b.y)
  for (let k = 1; k < order.length; k++) {
    const short = gap - (order[k].y - order[k - 1].y)
    if (short > 0) {
      order[k - 1].y -= short / 2
      order[k].y += short / 2
    }
  }
  const out = [...at]
  order.forEach(({ y, i }) => (out[i] = y))
  return out
}

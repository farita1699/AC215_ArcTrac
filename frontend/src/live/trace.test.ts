import { afterEach, describe, expect, it, vi } from 'vitest'
import { COLORS } from './overlay'
import { TRACE_WINDOW_MS, drawTrace, paintTrace, pushTrace, traceTop, type TracePoint } from './trace'

interface Call {
  op: string
  args: number[]
  strokeStyle: string
  fillStyle: string
  dash: number[]
}

/** A canvas context that writes down what was drawn, with the pen it was drawn with. */
function fakeContext() {
  const calls: Call[] = []
  const pen = { strokeStyle: '', fillStyle: '', lineWidth: 0, lineCap: '', lineJoin: '' }
  let dash: number[] = []
  const record =
    (op: string) =>
    (...args: number[]) => {
      calls.push({ op, args, strokeStyle: pen.strokeStyle, fillStyle: pen.fillStyle, dash: [...dash] })
    }
  const ctx = Object.assign(pen, {
    clearRect: record('clearRect'),
    beginPath: record('beginPath'),
    moveTo: record('moveTo'),
    lineTo: record('lineTo'),
    arc: record('arc'),
    stroke: record('stroke'),
    fill: record('fill'),
    setLineDash: (next: number[]) => {
      dash = next
    },
  })
  return { ctx: ctx as unknown as CanvasRenderingContext2D, of: (op: string) => calls.filter((c) => c.op === op) }
}

const view = { now: 12_000, targetDeg: 90, limitDeg: 120 }

describe('the history of the curve', () => {
  it('keeps the last twelve seconds', () => {
    const history: TracePoint[] = []
    for (let t = 0; t <= 20_000; t += 1000) pushTrace(history, { t, angle: 10 })
    expect(history[0].t).toBe(20_000 - TRACE_WINDOW_MS)
    expect(history).toHaveLength(13)
    expect(history[history.length - 1].t).toBe(20_000)
  })

  it('keeps everything while the set is younger than that', () => {
    const history: TracePoint[] = []
    pushTrace(history, { t: 0, angle: null })
    pushTrace(history, { t: 500, angle: 40 })
    expect(history).toEqual([{ t: 0, angle: null }, { t: 500, angle: 40 }])
  })
})

describe('the scale of the curve', () => {
  it('ends above the limit', () => {
    expect(traceTop([], view)).toBe(150)
  })

  it('ends above the target when there is no limit', () => {
    expect(traceTop([], { targetDeg: 90, limitDeg: null })).toBe(120)
  })

  it('grows with an arm that went higher than either', () => {
    expect(traceTop([{ t: 0, angle: null }, { t: 1, angle: 172 }], view)).toBe(210)
  })
})

describe('drawing the curve', () => {
  it('clears the canvas, then draws a dashed line for the target and one for the limit', () => {
    const { ctx, of } = fakeContext()
    drawTrace(ctx, 240, 100, [], view)
    expect(of('clearRect')[0].args).toEqual([0, 0, 240, 100])
    const levels = of('stroke').filter((c) => c.dash.length > 0)
    expect(levels.map((c) => c.strokeStyle)).toEqual([COLORS.target, COLORS.limit])
    // 90° of 150° on a canvas 100 high: two fifths of the way down, edge to edge.
    expect(of('moveTo')[0].args[0]).toBe(0)
    expect(of('moveTo')[0].args[1]).toBeCloseTo(100 - 0.6 * 98 - 1)
    expect(of('lineTo')[0].args[0]).toBe(240)
  })

  it('draws no limit line for a plan without one', () => {
    const { ctx, of } = fakeContext()
    drawTrace(ctx, 240, 100, [], { ...view, limitDeg: null })
    expect(of('stroke').filter((c) => c.dash.length > 0).map((c) => c.strokeStyle)).toEqual([COLORS.target])
  })

  it('puts the newest frame at the right-hand edge and older ones to its left', () => {
    const { ctx, of } = fakeContext()
    const history = [
      { t: 6000, angle: 0 },
      { t: 12_000, angle: 75 },
    ]
    drawTrace(ctx, 240, 100, history, view)
    const curve = [...of('moveTo'), ...of('lineTo')].filter((c) => c.dash.length === 0)
    expect(curve[0].args[0]).toBeCloseTo(120)
    expect(curve[0].args[1]).toBeCloseTo(99) // 0° sits on the bottom line
    expect(curve[1].args[0]).toBeCloseTo(240)
    expect(curve[1].args[1]).toBeCloseTo(50) // half of the scale, half-way up
    expect(curve[1].strokeStyle).toBe(COLORS.arm)
  })

  it('breaks the curve where the arm was out of view', () => {
    const { ctx, of } = fakeContext()
    const history = [
      { t: 9000, angle: 20 },
      { t: 10_000, angle: null },
      { t: 11_000, angle: 30 },
      { t: 12_000, angle: 40 },
    ]
    drawTrace(ctx, 240, 100, history, view)
    const solid = (op: string) => of(op).filter((c) => c.dash.length === 0)
    expect(solid('moveTo')).toHaveLength(2) // one start before the gap, one after
    expect(solid('lineTo')).toHaveLength(1)
  })

  it('marks where the arm is now', () => {
    const { ctx, of } = fakeContext()
    drawTrace(ctx, 240, 100, [{ t: 12_000, angle: 75 }], view)
    expect(of('arc')).toHaveLength(1)
    expect(of('arc')[0].args[0]).toBeCloseTo(240)
    expect(of('fill')[0].fillStyle).toBe(COLORS.arm)
  })

  it('marks nothing while the arm is out of view', () => {
    const { ctx, of } = fakeContext()
    drawTrace(ctx, 240, 100, [{ t: 12_000, angle: null }], view)
    expect(of('arc')).toHaveLength(0)
  })

  it('draws thicker lines on a sharper screen', () => {
    const plain = fakeContext()
    const sharp = fakeContext()
    drawTrace(plain.ctx, 240, 100, [], view)
    drawTrace(sharp.ctx, 480, 200, [], { ...view, scale: 2 })
    expect(sharp.ctx.lineWidth).toBe(2 * plain.ctx.lineWidth)
  })
})

describe('painting the curve on a canvas of the page', () => {
  afterEach(() => vi.unstubAllGlobals())

  /** A canvas laid out at this size (jsdom lays nothing out). */
  function canvasOf(width: number, height: number, ctx: CanvasRenderingContext2D | null) {
    const canvas = document.createElement('canvas')
    Object.defineProperty(canvas, 'clientWidth', { value: width })
    Object.defineProperty(canvas, 'clientHeight', { value: height })
    const getContext = vi.spyOn(canvas, 'getContext').mockReturnValue(ctx as never)
    return { canvas, getContext }
  }

  it('sizes the canvas to the screen and draws on it', () => {
    vi.stubGlobal('devicePixelRatio', 2)
    const { ctx, of } = fakeContext()
    const { canvas } = canvasOf(240, 60, ctx)
    paintTrace(canvas, [{ t: 12_000, angle: 50 }], view)
    expect([canvas.width, canvas.height]).toEqual([480, 120])
    expect(of('clearRect')[0].args).toEqual([0, 0, 480, 120])
    expect(of('arc')).toHaveLength(1)

    // The next frame draws again without resizing (which would clear the canvas twice).
    const setWidth = vi.spyOn(canvas, 'width', 'set')
    paintTrace(canvas, [{ t: 12_000, angle: 50 }], view)
    expect(setWidth).not.toHaveBeenCalled()
    expect(of('clearRect')).toHaveLength(2)
  })

  it('takes the screen as plain when the browser does not say how sharp it is', () => {
    vi.stubGlobal('devicePixelRatio', undefined)
    const { ctx } = fakeContext()
    const { canvas } = canvasOf(240, 60, ctx)
    paintTrace(canvas, [], view)
    expect([canvas.width, canvas.height]).toEqual([240, 60])
  })

  it('leaves a canvas alone that is not laid out yet', () => {
    const { ctx, of } = fakeContext()
    const { canvas, getContext } = canvasOf(0, 0, ctx)
    paintTrace(canvas, [], view)
    expect(getContext).not.toHaveBeenCalled()
    expect(of('clearRect')).toHaveLength(0)
  })

  it('does nothing in a browser that cannot draw', () => {
    const { canvas } = canvasOf(240, 60, null)
    expect(() => paintTrace(canvas, [], view)).not.toThrow()
  })
})

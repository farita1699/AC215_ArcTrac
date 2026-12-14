import { describe, expect, it } from 'vitest'
import { across, angleRange, easePath, linePath, nearest, pickLabels, smoothPath, spread } from './chart'

describe('linePath', () => {
  it('goes straight from point to point', () => {
    expect(linePath([[0, 10], [50, 0], [100, 5]])).toBe('M0 10L50 0L100 5')
  })

  it('writes no more decimals than a screen can show', () => {
    expect(linePath([[33.33333, 12.005], [66.66666, 7]])).toBe('M33.33 12.01L66.67 7')
  })

  it('is empty for no points', () => {
    expect(linePath([])).toBe('')
  })
})

describe('smoothPath', () => {
  /** The y values of the curve's control points and ends, in order. */
  const heights = (d: string) => d.slice(1).split('C').flatMap((piece) => piece.split(' ').filter((_, i) => i % 2 === 1).map(Number))

  it('is a straight line for two points', () => {
    expect(smoothPath([[0, 10], [100, 0]])).toBe('M0 10L100 0')
  })

  it('passes through every point', () => {
    const d = smoothPath([[0, 40], [50, 20], [100, 30]])
    expect(d.startsWith('M0 40C')).toBe(true)
    expect(d).toContain(' 50 20C')
    expect(d.endsWith(' 100 30')).toBe(true)
  })

  /** The height of the curve at many places along it, left to right. */
  const sampled = (d: string) => {
    const ys = heights(d)
    const out: number[] = []
    for (let piece = 0; piece + 3 < ys.length; piece += 3) {
      const [a, b, c, e] = ys.slice(piece, piece + 4)
      for (let step = 0; step <= 20; step++) {
        const t = step / 20
        out.push(a * (1 - t) ** 3 + 3 * b * t * (1 - t) ** 2 + 3 * c * t ** 2 * (1 - t) + e * t ** 3)
      }
    }
    return out
  }

  it('never dips on the way up: a score that only rose is drawn only rising', () => {
    // On screen a higher score is a smaller y. A big step next to a small one is where a plain curve would swing.
    const ys = sampled(smoothPath([[0, 100], [25, 90], [50, 30], [75, 28], [100, 0]]))
    expect(ys).toHaveLength(84) // four pieces, each looked at in 21 places
    ys.slice(1).forEach((y, i) => expect(y).toBeLessThanOrEqual(ys[i] + 1e-9))
  })

  it('is flat at a peak and at a dip, so it does not swing past them', () => {
    const ys = heights(smoothPath([[0, 50], [50, 10], [100, 50]]))
    expect(Math.min(...ys)).toBe(10)
    expect(Math.max(...ys)).toBe(50)
  })

  it('stays level between two equal readings', () => {
    const ys = heights(smoothPath([[0, 20], [50, 20], [100, 60]]))
    expect(ys.slice(0, 4)).toEqual([20, 20, 20, 20])
  })
})

describe('pickLabels', () => {
  it('labels every point when there is room', () => {
    expect(pickLabels(3, 4)).toEqual([0, 1, 2])
    expect(pickLabels(7, 7)).toEqual([0, 1, 2, 3, 4, 5, 6])
    expect(pickLabels(0, 4)).toEqual([])
  })

  it('spreads the labels evenly, with the first and the last point', () => {
    expect(pickLabels(10, 4)).toEqual([0, 3, 6, 9])
    expect(pickLabels(31, 7)).toEqual([0, 5, 10, 15, 20, 25, 30])
  })

  it('gives a narrow chart some of the labels of a wide one', () => {
    for (const count of [5, 8, 12, 23, 40, 365]) {
      const wide = pickLabels(count, 7)
      expect(pickLabels(count, 4).every((i) => wide.includes(i))).toBe(true)
    }
  })
})

describe('across', () => {
  it('runs from one edge of the plot to the other', () => {
    expect([0, 1, 2, 3, 4].map((i) => across(i, 5))).toEqual([0, 25, 50, 75, 100])
  })

  it('puts one point alone in the middle', () => {
    expect(across(0, 1)).toBe(50)
  })
})

describe('nearest', () => {
  it('is the point closest to the pointer', () => {
    // Five points over 400 pixels from 100: one every 100 pixels.
    expect(nearest(100, 100, 400, 5)).toBe(0)
    expect(nearest(249, 100, 400, 5)).toBe(1)
    expect(nearest(251, 100, 400, 5)).toBe(2)
    expect(nearest(500, 100, 400, 5)).toBe(4)
  })

  it('is the first or the last point for a pointer beyond the plot', () => {
    expect(nearest(20, 100, 400, 5)).toBe(0)
    expect(nearest(900, 100, 400, 5)).toBe(4)
  })

  it('is the first point while the plot has no size yet', () => {
    expect(nearest(250, 0, 0, 5)).toBe(0)
  })
})

describe('spread', () => {
  it('leaves labels alone that have room', () => {
    expect(spread([40, 100], 14)).toEqual([40, 100])
    expect(spread([], 14)).toEqual([])
    expect(spread([40], 14)).toEqual([40])
  })

  it('moves two labels that would overlap apart, evenly', () => {
    expect(spread([100, 106], 14)).toEqual([96, 110])
  })

  it('keeps the order they were given in', () => {
    expect(spread([106, 100], 14)).toEqual([110, 96])
  })

  it('moves labels at the same height apart too', () => {
    expect(spread([50, 50], 10)).toEqual([45, 55])
  })
})

describe('easePath', () => {
  it('leaves and reaches every point level, turning half-way between them', () => {
    expect(easePath([[0, 40], [100, 20], [300, 30]])).toBe('M0 40C50 40 50 20 100 20C200 20 200 30 300 30')
  })

  it('is one move for a single point', () => {
    expect(easePath([[12, 34.567]])).toBe('M12 34.57')
  })

  it('is empty for no points', () => {
    expect(easePath([])).toBe('')
  })
})

describe('angleRange', () => {
  it('runs from the step at or under the lowest value to the one at or over the highest', () => {
    expect(angleRange([84, 112, 140])).toEqual({ low: 60, high: 150 })
    expect(angleRange([60, 150])).toEqual({ low: 60, high: 150 })
  })

  it('is never empty', () => {
    expect(angleRange([90])).toEqual({ low: 90, high: 120 })
    expect(angleRange([95, 100])).toEqual({ low: 90, high: 120 })
  })

  it('does not go under zero', () => {
    expect(angleRange([-12, 20])).toEqual({ low: 0, high: 30 })
  })

  it('takes another step', () => {
    expect(angleRange([84, 112], 20)).toEqual({ low: 80, high: 120 })
  })
})

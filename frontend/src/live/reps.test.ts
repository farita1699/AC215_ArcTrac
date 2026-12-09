import { describe, expect, it } from 'vitest'
import { segmentReps, swingFor } from './reps'

/** Up to `peak` and back down to 10, one sample per 10 degrees. */
const rep = (peak: number): number[] => {
  const up = Array.from({ length: (peak - 10) / 10 }, (_, i) => 20 + 10 * i)
  return [...up, ...up.slice(0, -1).reverse(), 10]
}

describe('how far the arm must travel', () => {
  it('is 30% of the plan target, between 20° and 40°', () => {
    expect(swingFor(null)).toBe(30)
    expect(swingFor(90)).toBeCloseTo(27)
    expect(swingFor(40)).toBe(20)
    expect(swingFor(170)).toBe(40)
  })
})

describe('the repetitions in a series of angles', () => {
  it('has none without samples, or without movement', () => {
    expect(segmentReps([])).toEqual([])
    expect(segmentReps([12, 12, 12])).toEqual([])
    expect(segmentReps([10, 25, 35, 25, 10])).toEqual([]) // 25° up is under the 30° swing
  })

  it('marks each part of a repetition against its own low and high lines', () => {
    const series = [10, ...rep(100), 10, ...rep(100)]
    const reps = segmentReps(series)
    expect(reps).toHaveLength(2)
    // 35% of the way from 10 to 100 is 41.5 and 65% is 68.5.
    expect(reps[0]).toEqual({ start: 3, rise: 6, peak: 9, fall: 12, end: 15, last: 15, open: false })
    expect([3, 6, 9, 12, 15].map((i) => series[i])).toEqual([40, 70, 100, 70, 40])
    expect(reps[1]).toEqual({ start: 22, rise: 25, peak: 28, fall: 31, end: 34, last: 34, open: false })
  })

  it('counts a repetition whatever comes before or after it', () => {
    expect(segmentReps([10, ...rep(70)])).toHaveLength(1)
    expect(segmentReps([10, ...rep(70), ...rep(140), ...rep(140)])).toHaveLength(3)
    expect(segmentReps([10, ...rep(140), ...rep(70), ...rep(140)])).toHaveLength(3)
    expect(segmentReps([10, ...rep(140), ...rep(140), ...rep(70)])).toHaveLength(3)
  })

  it('counts a swing of at least the given size', () => {
    const series = [10, 20, 35, 20, 10, 30, 60, 30, 10] // 25° and 50° above the low point
    expect(segmentReps(series, 20)).toHaveLength(2)
    expect(segmentReps(series, 30)).toHaveLength(1)
    expect(segmentReps(series, 60)).toEqual([])
  })

  it('takes a dip at the top that is smaller than the swing as part of one repetition', () => {
    const series = [10, 50, 80, 100, 80, 100, 50, 10]
    expect(segmentReps(series, 30)).toHaveLength(1)
    expect(segmentReps(series, 20)).toHaveLength(2)
  })

  it('counts an arm that is not lowered all the way, each repetition from where it started', () => {
    const series = [10, 30, 50, 70, 90, 110, 120, 110, 90, 70, 90, 110, 120, 110, 90, 70, 70]
    const reps = segmentReps(series, 30)
    // The first one never came back below its low line (48.5°): its frames stop at the low point.
    expect(reps[0]).toEqual({ start: 1, rise: 4, peak: 6, fall: 8, end: null, last: 9, open: false })
    // The second one started at 70° and came back to it.
    expect(reps[1]).toEqual({ start: 9, rise: 11, peak: 12, fall: 13, end: 15, last: 15, open: false })
  })

  it('counts a repetition the series ended in, marked as open', () => {
    const reps = segmentReps([10, ...rep(100), 10, 50, 90, 100])
    expect(reps).toHaveLength(2)
    expect(reps[0].open).toBe(false)
    expect(reps[1]).toEqual({ start: 19, rise: 21, peak: 22, fall: 22, end: null, last: 22, open: true })
  })

  it('counts a small repetition once the arm is below its low line, without waiting for a full swing down', () => {
    // Up 35°, to 45°. The low line is 22.25°; 25° is neither below it nor 30° under the top.
    expect(segmentReps([10, 20, 30, 45, 30, 25, 25])[0].open).toBe(true)
    expect(segmentReps([10, 20, 30, 45, 30, 25, 20])[0]).toMatchObject({ open: false, end: 6 })
  })

  it('needs the arm to have been down first', () => {
    // It starts with the arm up: that is not the start of a repetition.
    expect(segmentReps([100, 90, 50, 10, ...rep(100)])).toHaveLength(1)
  })
})

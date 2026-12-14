import { describe, expect, it } from 'vitest'
import type { MovementCheck } from '../api/types'
import { findReps, flaggedReps, repAt } from './repMarks'

// Three raises from 10°, to 100°, 95° and 120°.
const series = [10, 10, 50, 100, 50, 10, 10, 50, 95, 50, 10, 10, 50, 120, 50, 10, 10]

describe('findReps', () => {
  it('finds the repetitions the analysis counted, where they are on the curve', () => {
    const reps = findReps(series, 3, 90)
    expect(reps?.map((rep) => [rep.start, rep.peak, rep.last])).toEqual([
      [1, 3, 5],
      [6, 8, 10],
      [11, 13, 15],
    ])
  })

  it('finds them without a plan too', () => {
    expect(findReps(series, 3, null)).toHaveLength(3)
  })

  it('tries the rule without a plan when the plan of today gives another count', () => {
    // A raise of 35°: too small for a target of 150° (a swing of 40°), counted when
    // the recording was analysed without a plan (a swing of 30°).
    const small = [10, 10, 45, 10, 10]
    expect(findReps(small, 1, 150)?.map((rep) => rep.peak)).toEqual([2])
    expect(findReps(small, 0, 150)).toEqual([])
  })

  it('marks none when it cannot find as many as were counted', () => {
    expect(findReps(series, 5, 90)).toBeNull()
    expect(findReps([], 2, 90)).toBeNull()
  })

  it('has none to find in a recording without repetitions', () => {
    expect(findReps([10, 12, 11, 10], 0, 90)).toEqual([])
  })
})

describe('repAt', () => {
  const reps = findReps(series, 3, 90)!

  it('says which repetition a sample belongs to, from its first to its last sample', () => {
    expect([1, 3, 5].map((i) => repAt(reps, i))).toEqual([0, 0, 0])
    expect([6, 10].map((i) => repAt(reps, i))).toEqual([1, 1])
    expect(repAt(reps, 13)).toBe(2)
  })

  it('is -1 before, after and without repetitions', () => {
    expect(repAt(reps, 0)).toBe(-1)
    expect(repAt(reps, 16)).toBe(-1)
    expect(repAt([], 3)).toBe(-1)
  })
})

describe('flaggedReps', () => {
  const check = (over: Partial<MovementCheck>): MovementCheck => ({ check: 'trunk_lean', status: 'flagged', ...over })

  it('lists for each repetition the checks that need attention, in the order given', () => {
    const flagged = flaggedReps([
      check({ check: 'trunk_lean', reps: [2] }),
      check({ check: 'bent_elbow', status: 'ok', reps: [1] }),
      check({ check: 'fast_lowering', reps: [2, 3] }),
    ])
    expect([...flagged]).toEqual([
      [2, ['trunk_lean', 'fast_lowering']],
      [3, ['fast_lowering']],
    ])
  })

  it('has nothing for checks that passed, were not assessed, or name no repetition', () => {
    expect(flaggedReps([check({ status: 'ok' }), check({ status: 'not_assessed' }), check({})]).size).toBe(0)
  })
})

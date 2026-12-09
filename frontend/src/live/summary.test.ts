import { describe, expect, it } from 'vitest'
import { makePose } from '../test/pose'
import { bestPeak, liveSummary } from './summary'
import { DONE_REST_MS, HOLD_MS, LiveTracker } from './tracker'

const STEP = 1000 / 15

/** A set of two repetitions (to 100° and to 70°) that ends by itself. */
function finishedSet() {
  const tracker = new LiveTracker({ exercise: 'abduction', targetDeg: 90, targetReps: 2, limitDeg: 120, preferredSide: 'right' })
  let t = 0
  const see = (right: number) => tracker.push({ t: (t += STEP), pose: makePose({ right }), width: 1280, height: 720 })
  const hold = (right: number, ms: number) => {
    for (let elapsed = 0; elapsed < ms; elapsed += STEP) see(right)
  }
  hold(10, HOLD_MS + 2 * STEP)
  for (const peak of [100, 70]) {
    for (let a = 10; a <= peak; a += 5) see(a)
    hold(peak, 400)
    for (let a = peak; a >= 10; a -= 5) see(a)
    hold(10, 400)
  }
  hold(10, DONE_REST_MS)
  return tracker
}

describe('the summary that travels with a live recording', () => {
  it('says what was counted, against what was prescribed', () => {
    const summary = liveSummary(finishedSet().state, { target_reps: 2, target_rom_deg: 90 })
    expect(summary).toEqual({
      version: 'live-3',
      ended: 'target',
      reps: 2,
      target_reps: 2,
      target_rom_deg: 90,
      peaks_deg: [100, 70],
      target_hits: 1,
      side: 'right',
      camera_view: 'front',
      faults: {},
    })
  })

  it('rounds the peaks to a hundredth of a degree and keeps the coaching points', () => {
    const tracker = finishedSet()
    const state = { ...tracker.state, peaks: [99.996, 70.123], faults: { trunk_lean: [2] } }
    const summary = liveSummary(state, { target_reps: 2, target_rom_deg: 90 })
    expect(summary.peaks_deg).toEqual([100, 70.12])
    expect(summary.faults).toEqual({ trunk_lean: [2] })
  })

  it('counts a set that was cut short as ended by hand', () => {
    const tracker = new LiveTracker({ exercise: 'abduction', targetDeg: 90, targetReps: 2, limitDeg: null })
    expect(liveSummary(tracker.state, { target_reps: 2, target_rom_deg: 90 })).toMatchObject({ ended: 'manual', reps: 0, peaks_deg: [], side: null, camera_view: 'unknown' })
    expect(liveSummary(tracker.stop('pain'), { target_reps: 2, target_rom_deg: 90 }).ended).toBe('pain')
  })
})

describe('the best angle of a set', () => {
  it('is the highest repetition in whole degrees', () => {
    expect(bestPeak([148.2, 151.49, 150.4])).toBe(151)
    expect(bestPeak([99.5])).toBe(100)
  })

  it('is missing for a set without a repetition', () => {
    expect(bestPeak([])).toBeNull()
  })

  it('reads the same from the stored summary as from the set itself', () => {
    // 172.47 stored to one decimal would be 172.5, and then 173 on the session page.
    const tracker = new LiveTracker({ exercise: 'abduction', targetDeg: 90, targetReps: 2, limitDeg: null })
    const state = { ...tracker.state, peaks: [160.2, 172.47], bestPeak: 172.47 }
    const stored = liveSummary(state, { target_reps: 2, target_rom_deg: 90 })
    expect(bestPeak(stored.peaks_deg)).toBe(Math.round(state.bestPeak))
    expect(bestPeak(stored.peaks_deg)).toBe(172)
  })
})

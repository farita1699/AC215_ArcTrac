import { describe, expect, it } from 'vitest'
import { makePose, type PoseSpec } from '../test/pose'
import { FormWatch, THRESHOLDS, faultNow, median, repForm, setFaults, type Measures, type RepForm, type Sample } from './form'
import type { Rep } from './reps'

// The tracker's tests (tracker.test.ts) run these checks through whole
// repetitions. Here: the corners that are easier to reach directly.

const STEP = 1000 / 15

/** A watch that has seen the resting posture, and what it makes of a posture held for some frames. */
function watching(rest: PoseSpec | null = {}) {
  const watch = new FormWatch()
  if (rest) {
    for (let i = 0; i < 10; i++) watch.rest(makePose(rest))
    watch.settle()
  }
  let t = 0
  const hold = (spec: PoseSpec, frames = 8): Measures => {
    let out = watch.measure((t += STEP), makePose(spec)).right
    for (let i = 1; i < frames; i++) out = watch.measure((t += STEP), makePose(spec)).right
    return out
  }
  return { watch, hold }
}

/** Samples 100 ms apart with the given angles and nothing wrong. */
const samples = (angles: number[], over: (i: number) => Partial<Sample> = () => ({})): Sample[] =>
  angles.map((v, i) => ({ t: 100 * i, v, lean: 0, shrink: 0, bend: 0, ...over(i) }))

// 10 → 100 → 10 in steps of 30, three frames at the top: the low line is 41.5° and the high line 68.5°.
const ANGLES = [10, 40, 70, 100, 100, 100, 70, 40, 10]
const REP: Rep = { start: 1, rise: 2, peak: 3, fall: 6, end: 7, last: 7, open: false }
const FINE: RepForm = { lean: 0, hike: 0, bend: 0, tempo: 100 }

describe('median', () => {
  it('is the middle value, or the mean of the two middle ones', () => {
    expect(median([3, 1, 2])).toBe(2)
    expect(median([4, 1, 3, 2])).toBe(2.5)
    expect(median([7])).toBe(7)
  })
})

describe('the thresholds', () => {
  it('are those of the CV service (movement.py, checks-0.2)', () => {
    expect(THRESHOLDS).toEqual({ trunk_lean: 12, shoulder_hiking: 30, bent_elbow: 49, uneven_reps: 25, fast_lowering: 50 })
  })
})

describe('what one frame shows', () => {
  it('is measured against the resting posture', () => {
    const fine = watching().hold({ right: 80 })
    expect(fine.lean!).toBeLessThan(2)
    expect(fine.shrink!).toBeLessThan(5)
    expect(fine.bend!).toBeLessThan(10)
    const off = watching().hold({ right: 80, lean: 70, shrug: { right: 0.4 }, bend: { right: 60 } })
    expect(off.lean!).toBeGreaterThan(THRESHOLDS.trunk_lean)
    expect(off.shrink!).toBeGreaterThan(THRESHOLDS.shoulder_hiking)
    expect(off.bend!).toBeGreaterThan(THRESHOLDS.bent_elbow)
  })

  it('has a value for each arm', () => {
    const { watch } = watching()
    const both = watch.measure(STEP, makePose({ left: 80, bend: { left: 60 } }))
    expect(both.left.bend!).toBeGreaterThan(THRESHOLDS.bent_elbow)
    expect(both.right.bend!).toBeLessThan(10)
  })

  it('has no lean or shrug without the resting posture, and still has the elbow', () => {
    const seen = watching(null).hold({ right: 80, lean: 70, shrug: { right: 0.4 }, bend: { right: 60 } })
    expect(seen).toMatchObject({ lean: null, shrink: null })
    expect(seen.bend!).toBeGreaterThan(THRESHOLDS.bent_elbow)
  })

  it('has no shrug when the resting ear was level with the shoulder', () => {
    const { hold } = watching({ shrug: { right: 1 } }) // a gap of zero at rest
    expect(hold({ right: 80, shrug: { right: 1.2 } }).shrink).toBeNull()
  })

  it('has nothing for joints that are out of sight', () => {
    const { watch } = watching()
    const pose = makePose({ right: 80, noEars: true })
    pose[16] = { ...pose[16], visibility: 0.1 } // the right wrist
    expect(watch.measure(STEP, pose).right).toMatchObject({ shrink: null, bend: null })
  })

  it('drops a broken hold', () => {
    const watch = new FormWatch()
    for (let i = 0; i < 5; i++) watch.rest(makePose({ lean: 70 }))
    watch.clearRest()
    for (let i = 0; i < 5; i++) watch.rest(makePose())
    watch.settle()
    // Against the upright posture, 70 px is a lean; against the dropped one it would not be.
    let seen = watch.measure(STEP, makePose({ right: 80, lean: 70 })).right
    for (let i = 2; i <= 8; i++) seen = watch.measure(i * STEP, makePose({ right: 80, lean: 70 })).right
    expect(seen.lean!).toBeGreaterThan(THRESHOLDS.trunk_lean)
  })
})

describe('what one repetition showed', () => {
  it('takes the largest lean of its frames, from where it started to where it ended', () => {
    const leans = [40, 3, 5, 14.4, 6, 2, 1, 0, 40] // the first and the last frame are outside it
    expect(repForm(samples(ANGLES, (i) => ({ lean: leans[i] })), REP, 'front').lean).toBe(14)
  })

  it('takes the largest shrug with the arm at or below shoulder height', () => {
    const shrinks = [0, 10, 31.6, 80, 80, 80, 12, -5, 0] // 80% is with the arm at 100°
    expect(repForm(samples(ANGLES, (i) => ({ shrink: shrinks[i] })), REP, 'front').hike).toBe(32)
    expect(repForm(samples(ANGLES, (i) => ({ shrink: shrinks[i] })), REP, 'oblique').hike).toBe(32)
    // A gap that only grew is no shrug at all.
    expect(repForm(samples(ANGLES, () => ({ shrink: -8 })), REP, 'front').hike).toBe(0)
  })

  it('does not judge the shoulder side-on', () => {
    expect(repForm(samples(ANGLES, () => ({ shrink: 60 })), REP, 'side').hike).toBeNull()
  })

  it('takes the elbow as the median of the frames above the high line', () => {
    const bends = [90, 90, 20, 55, 60, 50, 30, 90, 90] // frames 2 to 6 are above it
    expect(repForm(samples(ANGLES, (i) => ({ bend: bends[i] })), REP, 'front').bend).toBe(50)
  })

  it('compares the time to lower through the middle with the time to raise through it', () => {
    const at = [0, 100, 500, 600, 700, 800, 900, 1000, 1100] // up in 400 ms, down in 100 ms
    expect(repForm(samples(ANGLES, (i) => ({ t: at[i] })), REP, 'front').tempo).toBe(25)
    expect(repForm(samples(ANGLES), REP, 'front').tempo).toBe(100)
  })

  it('does not time a repetition that never came back down, or whose way up took no time', () => {
    expect(repForm(samples(ANGLES), { ...REP, end: null, last: 8 }, 'front').tempo).toBeNull()
    expect(repForm(samples(ANGLES, (i) => ({ t: i === 1 ? 200 : 100 * i })), REP, 'front').tempo).toBeNull()
  })

  it('has no value for what could not be seen', () => {
    const blind = samples(ANGLES, () => ({ lean: null, shrink: null, bend: null }))
    expect(repForm(blind, REP, 'front')).toEqual({ lean: null, hike: null, bend: null, tempo: 100 })
  })
})

describe('what a set showed', () => {
  it('lists the repetitions at or past each threshold', () => {
    const forms: RepForm[] = [
      { ...FINE, lean: 12 },
      { ...FINE, lean: 11, hike: 29, bend: 48 },
      { ...FINE, hike: 30, bend: 49 },
      { lean: null, hike: null, bend: null, tempo: null },
    ]
    expect(setFaults(forms, [])).toEqual({ trunk_lean: [1], shoulder_hiking: [3], bent_elbow: [3] })
    expect(setFaults([FINE, FINE], [])).toEqual({})
  })

  it('calls the lowering fast only as a habit: when the median of the timed repetitions is', () => {
    const timed = (...tempos: (number | null)[]) => setFaults(tempos.map((tempo) => ({ ...FINE, tempo })), [])
    expect(timed(30)).toEqual({}) // one timed repetition is not enough
    expect(timed(30, null)).toEqual({})
    expect(timed(30, 90)).toEqual({}) // median 60%
    expect(timed(30, 90, 40)).toEqual({ fast_lowering: [1, 3] }) // median 40%
    expect(timed(30, 90, 40, 100)).toEqual({}) // median 65%
    expect(timed(30, 90, 40, 100, 50, 20, null)).toEqual({ fast_lowering: [1, 3, 5, 6] }) // median 45%; exactly half counts
  })

  it('needs three repetitions to compare their height', () => {
    expect(setFaults([], [110, 60])).toEqual({})
  })

  it('lists the ones 25° or more under the best', () => {
    expect(setFaults([], [110, 84.6, 86, 70])).toEqual({ uneven_reps: [2, 4] }) // 84.6 rounds to 85
    expect(setFaults([], [100, 95, 90])).toEqual({})
  })
})

describe('the fault that shows right now', () => {
  // The arm on its way up, or at the top, of a repetition that is still open.
  const rising = (count: number, over: Partial<Sample>) => {
    const s = samples(ANGLES.slice(0, count), () => over)
    return faultNow(s, { start: 1, rise: 2, peak: count - 1, fall: count - 1, end: null, last: count - 1, open: true }, 'front')
  }

  it('is the lean before the shoulder before the elbow', () => {
    expect(rising(3, {})).toBeNull()
    expect(rising(3, { shrink: 40 })).toBe('shoulder_hiking')
    expect(rising(3, { shrink: 40, lean: 15 })).toBe('trunk_lean')
    const top = samples([10, 40, 70, 80, 85, 88, 90], () => ({ bend: 60, shrink: 40, lean: 15 }))
    const rep: Rep = { start: 1, rise: 2, peak: 6, fall: 6, end: null, last: 6, open: true }
    expect(faultNow(top, rep, 'front')).toBe('trunk_lean')
    expect(faultNow(top.map((s) => ({ ...s, lean: 3 })), rep, 'front')).toBe('shoulder_hiking')
    expect(faultNow(top.map((s) => ({ ...s, lean: 3, shrink: 5 })), rep, 'front')).toBe('bent_elbow')
  })

  it('waits for a few frames above the high line before judging the elbow', () => {
    expect(rising(6, { bend: 60 })).toBeNull() // frames 2 to 5: four of them
    const longer = samples([...ANGLES.slice(0, 6), 100], () => ({ bend: 60 }))
    expect(faultNow(longer, { start: 1, rise: 2, peak: 3, fall: 6, end: null, last: 6, open: true }, 'front')).toBe('bent_elbow')
  })

  it('does not judge the shoulder above 90°, or side-on', () => {
    expect(rising(4, { shrink: 40 })).toBeNull() // the arm is at 100°
    const s = samples(ANGLES.slice(0, 3), () => ({ shrink: 40 }))
    expect(faultNow(s, { start: 1, rise: 2, peak: 2, fall: 2, end: null, last: 2, open: true }, 'side')).toBeNull()
  })

  it('has nothing to say about what cannot be seen', () => {
    expect(rising(3, { lean: null, shrink: null, bend: null })).toBeNull()
  })
})

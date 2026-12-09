import { describe, expect, it } from 'vitest'
import { FRAME, makePose, type PoseSpec } from '../test/pose'
import { type Recording, replay } from './replay'
import { PAUSE_END_MS } from './tracker'

const JOINTS = [0, 7, 8, 11, 12, 13, 14, 15, 16, 23, 24]
const STEP = 1000 / 15

/** Builds a recording: each call adds frames of one pose, or of nobody. */
function recorder() {
  const frames: number[][] = []
  let t = 0
  const add = (spec: PoseSpec | null, ms: number) => {
    for (const end = t + ms; t < end; t += STEP) {
      if (spec === null) frames.push([Math.round(t)])
      else {
        const pose = makePose(spec)
        frames.push([Math.round(t), ...JOINTS.flatMap((j) => [pose[j].x, pose[j].y, pose[j].visibility])])
      }
    }
  }
  const rep = (peak: number, spec: PoseSpec = {}) => {
    for (const angle of [40, 70, peak, peak, peak, 70, 40]) add({ ...spec, right: angle }, 200)
    add({ ...spec, right: 10 }, 600)
  }
  const recording = (): Recording => ({ exercise: 'abduction', ...FRAME, joints: JOINTS, frames })
  return { add, rep, recording, now: () => Math.round(t) }
}

describe('replaying a recording through the live tracker', () => {
  it('counts the repetitions of a set with their tops and when each ended', () => {
    const r = recorder()
    r.add({}, 2000)
    r.rep(100)
    r.rep(110)
    r.rep(105)
    const out = replay(r.recording())
    expect(out.version).toBe('live-3')
    expect(out.target_deg).toBe(150)
    expect(out.started_ms).toBeGreaterThanOrEqual(1500)
    expect(out.started_ms).toBeLessThan(1700)
    expect(out.sets).toHaveLength(1)
    const [set] = out.sets
    expect(set).toMatchObject({ start_ms: out.started_ms, ended: 'manual', side: 'right', view: 'front', faults: {} })
    expect(set.end_ms).toBe(r.recording().frames.at(-1)![0])
    expect(set.peaks_deg).toHaveLength(3)
    expect(set.peaks_deg[1]).toBeCloseTo(110, 0)
    expect(set.rep_end_ms).toHaveLength(3)
    expect(set.rep_end_ms[0]).toBeGreaterThan(set.start_ms)
    expect(set.rep_end_ms).toEqual([...set.rep_end_ms].sort((a, b) => a - b))
    expect(out.setup_frames.hold_still).toBeGreaterThan(15)
  })

  it('says why counting never started', () => {
    const r = recorder()
    r.add(null, 1000)
    r.add({ view: 'side' }, 3000)
    for (let i = 0; i < 3; i++) r.rep(100, { view: 'side' })
    const out = replay(r.recording())
    expect(out).toMatchObject({ started_ms: null, sets: [] })
    expect(out.setup_frames.no_person).toBeGreaterThanOrEqual(15)
    expect(out.setup_frames.no_person).toBeLessThanOrEqual(16)
    expect(out.setup_frames.face_camera).toBeGreaterThan(40)
  })

  it('goes on into another set after a long pause, each with its own numbers', () => {
    const r = recorder()
    r.add({}, 2000)
    for (const peak of [100, 100, 100]) r.rep(peak, { lean: 70 })
    const paused = r.now()
    r.add({}, PAUSE_END_MS + 2000)
    for (const peak of [100, 100, 72]) r.rep(peak)
    const out = replay(r.recording())
    expect(out.sets.map((s) => [s.ended, s.peaks_deg.length])).toEqual([
      ['pause', 3],
      ['manual', 3],
    ])
    const [first, second] = out.sets
    expect(first.faults).toEqual({ trunk_lean: [1, 2, 3] })
    // The first set ended once nothing had happened for a long while, and the second began after it.
    expect(first.end_ms).toBeGreaterThanOrEqual(paused + PAUSE_END_MS - 1500)
    expect(second.start_ms).toBeGreaterThan(first.end_ms + 1400)
    expect(second.faults).toEqual({ uneven_reps: [3] })
    expect(out.started_ms).toBe(first.start_ms)
  })

  it('ends a set by its plan when one is given, and makes no set of what follows without a repetition', () => {
    const r = recorder()
    r.add({}, 2000)
    for (let i = 0; i < 2; i++) r.rep(100)
    r.add({}, 8000)
    const out = replay(r.recording(), { targetDeg: 90, targetReps: 2, limitDeg: null })
    expect(out.sets).toHaveLength(1)
    expect(out.sets[0]).toMatchObject({ ended: 'target' })
    expect(out.sets[0].peaks_deg).toHaveLength(2)
  })

  it('makes nothing of an empty recording', () => {
    expect(replay({ exercise: 'abduction', ...FRAME, joints: JOINTS, frames: [] })).toMatchObject({ started_ms: null, sets: [] })
  })
})

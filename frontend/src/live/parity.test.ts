// Live coaching against the CV service, on the same landmarks.
//
// src/test/live-parity.json is written by the service's own code
// (services/cv-pipeline/tests/live_parity.py): synthetic recordings frame by
// frame, and what the service makes of them. Its tests keep the file current;
// these tests feed the same frames to the live tracker and compare. A threshold
// or a definition that changes on one side fails here until the other follows.
//
// What must agree, and what cannot:
//   - the elevation angle of a frame, the camera view, the arm: exactly
//   - the repetitions and the top of each one: exactly (one rule on both sides,
//     reps.ts and angles.py; both average five samples, the service around a
//     frame and the tracker behind it, so the same windows exist on both sides)
//   - the count on screen while moving: the same number
//   - lean, shrug, elbow, uneven repetitions, lowering too fast: the same
//     repetitions flagged

import { describe, expect, it } from 'vitest'
import type { Exercise, Side } from '../api/types'
// As text: typed as JSON, the compiler would work out a type for every frame.
import stored from '../test/live-parity.json?raw'
import type { FormCheck } from './form'
import { type Pose, elevation } from './geometry'
import { type LiveState, LiveTracker } from './tracker'

interface ServerCheck {
  status: 'ok' | 'flagged' | 'not_assessed'
  value?: number
  reps?: number[]
}
interface Scenario {
  exercise: Exercise
  hidden: number[]
  frames: (number[] | null)[]
  raw_angles_deg: Record<Side, (number | null)[]>
  server: {
    side: Side
    camera_view: 'front' | 'side' | 'oblique' | 'unknown'
    rep_count: number
    peak_angle_deg: number
    rep_peaks_deg: number[]
    quality_issues: string[]
    checks: Record<FormCheck, ServerCheck>
  }
}
interface Fixture {
  checks_version: string
  fps: number
  width: number
  height: number
  joints: number[]
  visibility: { seen: number; hidden: number }
  angle_every: number
  /** The plan's target in every scenario: it sets the swing that counts as a repetition. */
  target_deg: number
  scenarios: Record<string, Scenario>
}

const fixture: Fixture = JSON.parse(stored)
const names = Object.keys(fixture.scenarios)

/** A stored frame as the 33 landmarks the tracker takes. Landmarks that are
 *  not stored sit at the origin, unseen, as on the service's side. */
function poseOf(frame: number[] | null, hidden: number[]): Pose | null {
  if (frame === null) return null
  const pose: Pose = Array.from({ length: 33 }, () => ({ x: 0, y: 0, visibility: 0 }))
  fixture.joints.forEach((joint, i) => {
    const visibility = hidden.includes(joint) ? fixture.visibility.hidden : fixture.visibility.seen
    pose[joint] = { x: frame[2 * i], y: frame[2 * i + 1], visibility }
  })
  return pose
}

/** The whole recording through the tracker, then the Finish button. */
function live(s: Scenario): LiveState {
  const tracker = new LiveTracker({ exercise: s.exercise, targetDeg: fixture.target_deg, targetReps: 99, limitDeg: null })
  s.frames.forEach((frame, n) => {
    tracker.push({ t: Math.trunc((n * 1000) / fixture.fps), pose: poseOf(frame, s.hidden), width: fixture.width, height: fixture.height })
  })
  return tracker.stop('manual')
}

const flaggedReps = (s: Scenario, check: FormCheck) => (s.server.checks[check].status === 'flagged' ? s.server.checks[check].reps! : [])

describe('the fixture', () => {
  it('is for the thresholds this code mirrors', () => {
    // form.ts copies movement.py RULES of this version; a new version means reading them again.
    expect(fixture.checks_version).toBe('checks-0.2')
    expect(names.length).toBeGreaterThanOrEqual(12)
    expect(fixture.target_deg).toBe(90)
  })
})

describe.each(names)('%s', (name) => {
  const s = fixture.scenarios[name]

  it('measures the same arm angle on a frame', () => {
    let compared = 0
    for (const side of ['left', 'right'] as const) {
      s.raw_angles_deg[side].forEach((expected, i) => {
        const pose = poseOf(s.frames[i * fixture.angle_every], s.hidden)
        const got = pose ? elevation(pose, side) : null
        if (expected === null) return expect(got).toBeNull()
        expect(got).toBeCloseTo(expected, 3)
        compared += 1
      })
    }
    expect(compared).toBeGreaterThan(50)
  })

  it('follows the same arm, seen from the same side', () => {
    const state = live(s)
    expect(state.side).toBe(s.server.side)
    expect(state.view).toBe(s.server.camera_view)
  })

  it('counts the same repetitions with the same tops', () => {
    const state = live(s)
    expect(state.phase).toBe('done')
    expect(state.reps).toBe(s.server.rep_count)
    expect(state.peaks.map((p) => Math.round(p * 100) / 100)).toEqual(s.server.rep_peaks_deg)
    expect(Math.round(state.bestPeak! * 10) / 10).toBe(s.server.peak_angle_deg)
  })

  it('shows that count while moving', () => {
    expect(live(s).shownReps).toBe(s.server.rep_count)
  })

  it.each(['trunk_lean', 'shoulder_hiking', 'bent_elbow', 'uneven_reps', 'fast_lowering'] as const)('flags %s in the same repetitions', (check) => {
    expect(live(s).faults[check] ?? []).toEqual(flaggedReps(s, check))
  })
})

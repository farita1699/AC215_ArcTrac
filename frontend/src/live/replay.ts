// A recording's landmarks through the live tracker, as if the person had been
// in front of the camera: what live coaching would have counted. Used to compare
// it with the CV service on the same landmarks (scripts/live-replay.mjs,
// services/cv-pipeline/eval/live_agreement.py) and by nothing in the app.

import type { Exercise, Side } from '../api/types'
import type { Faults } from './form'
import type { CameraView, Pose } from './geometry'
import { LIVE_VERSION } from './summary'
import { type Cue, type EndReason, LiveTracker } from './tracker'

/** Landmarks of one recording. A frame is its time in milliseconds, then x, y
 *  (pixels) and visibility for each of `joints`; the time alone when nobody was found. */
export interface Recording {
  exercise: Exercise
  width: number
  height: number
  joints: number[]
  frames: number[][]
}

export interface ReplayPlan {
  targetDeg: number
  targetReps: number
  limitDeg: number | null
}

/** One set with at least one repetition: what the app would have recorded and summarised. */
export interface ReplaySet {
  /** When the set-up check passed and counting (and the recording) began. */
  start_ms: number
  /** When the set ended: the frame that ended it, or the last frame of the recording. */
  end_ms: number
  ended: EndReason
  side: Side | null
  view: CameraView
  /** The top of each repetition of the set, and when it ended. */
  peaks_deg: number[]
  rep_end_ms: number[]
  faults: Faults
}

export interface Replay {
  version: string
  /** The plan's target angle the repetitions were counted with (reps.ts swingFor). */
  target_deg: number
  /** When counting first began; null if the set-up check never passed. */
  started_ms: number | null
  /** A long pause ends a set, and the next one starts by itself once the set-up check passes again. */
  sets: ReplaySet[]
  /** Frames spent on each set-up instruction: why counting did not start, or started late. */
  setup_frames: Partial<Record<Cue, number>>
}

// No set ends because "the repetitions are done": the recording decides how many there are.
// A target of 150° asks for the largest swing (40°); the service is given the same target.
const WHOLE_RECORDING: ReplayPlan = { targetDeg: 150, targetReps: 10_000, limitDeg: null }

function poseOf(frame: number[], joints: number[]): Pose | null {
  if (frame.length === 1) return null
  const pose: Pose = Array.from({ length: 33 }, () => ({ x: 0, y: 0, visibility: 0 }))
  joints.forEach((joint, i) => {
    pose[joint] = { x: frame[1 + 3 * i], y: frame[2 + 3 * i], visibility: frame[3 + 3 * i] }
  })
  return pose
}

export function replay(rec: Recording, plan: ReplayPlan = WHOLE_RECORDING): Replay {
  const tracker = new LiveTracker({ exercise: rec.exercise, ...plan })
  const out: Replay = { version: LIVE_VERSION, target_deg: plan.targetDeg, started_ms: null, sets: [], setup_frames: {} }
  let start: number | null = null // when the set in progress began
  let t = 0

  /** The set in progress is over. One without a repetition was not a set. */
  const close = () => {
    const state = tracker.state
    if (state.reps > 0) {
      out.sets.push({
        start_ms: start!,
        end_ms: t,
        ended: state.ended!,
        side: state.side,
        view: state.view,
        peaks_deg: state.peaks.map((p) => Math.round(p * 100) / 100),
        rep_end_ms: tracker.repEnds,
        faults: state.faults,
      })
    }
    tracker.reset()
    start = null
  }

  for (const frame of rec.frames) {
    t = frame[0]
    const state = tracker.push({ t, pose: poseOf(frame, rec.joints), width: rec.width, height: rec.height })
    if (state.phase === 'setup') out.setup_frames[state.cue] = (out.setup_frames[state.cue] ?? 0) + 1
    if (state.phase === 'active') {
      start ??= t
      out.started_ms ??= t
    }
    // A long pause: the set is over, and the person carries on with another.
    if (state.phase === 'done') close()
  }
  // The recording ran out in the middle of a set.
  tracker.stop('manual')
  close()
  return out
}

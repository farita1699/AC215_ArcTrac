// The live view's state machine: one pose in per video frame, the state of the
// screen out. No browser APIs, so it is tested with made-up poses.
//
//   setup   the person is not in position yet. Each frame is checked (in the
//           picture, joints visible, the right way round, arm at rest); once all
//           checks hold for HOLD_MS the resting angle is recorded and it starts.
//   active  the arm is followed: smoothed angle, repetitions, the target, the
//           do-not-exceed limit, and how the movement is done (form.ts).
//   done    the set is over: the prescribed repetitions were done and the arm
//           rested, nothing happened for a long while, or the person stopped it.
//           Frames are ignored from here on; reset() starts another set.
//
// Repetitions are counted with the CV service's rule (reps.ts), applied on every
// frame to the frames of the set so far. The rule does not depend on what comes
// later, so the count on screen is the count the report of the recording will
// give for the same landmarks. The one difference: a repetition the arm is still
// in when the set is stopped is counted at the end, not before. The recording's
// report stays the result of record; this is a guide while moving.

import type { Exercise, Side } from '../api/types'
import { type Faults, type LiveFault, type RepForm, type Sample, FormWatch, faultNow, median, repForm, setFaults } from './form'
import { type Rep, segmentReps, swingFor } from './reps'
import { type CameraView, type Pose, JOINTS, NOSE, SIDES, elevation, expectedTurn, otherSide, shoulderRatio, turnOf, viewOf } from './geometry'

export interface LiveConfig {
  exercise: Exercise
  targetDeg: number
  targetReps: number
  /** The plan's do-not-exceed angle, when it has one. */
  limitDeg: number | null
  /** The arm to follow before either has moved (the patient's affected side), if known. */
  preferredSide?: Side | null
}

export interface Frame {
  /** Milliseconds on any steady clock. */
  t: number
  /** The person in the frame, or null when nobody was found. */
  pose: Pose | null
  width: number
  height: number
}

/** What to tell the person right now; `messages.ts` has the words. */
export type Cue =
  | 'no_person'
  | 'out_of_frame'
  | 'joints_hidden'
  | 'side_on'
  | 'face_camera'
  | 'arm_down'
  | 'hold_still'
  | 'begin'
  | 'keep_going'
  | 'target_reached'
  | 'set_done'
  | 'tracking_lost'
  | 'near_limit'
  | 'over_limit'
  | 'wrong_arm'
  | LiveFault
  | 'finished'
  | 'stopped'

/** Why a set ended: the repetitions were done, a long pause, the Finish button, or the pain button. */
export type EndReason = 'target' | 'pause' | 'manual' | 'pain'

export interface SetupChecks {
  person: boolean
  framed: boolean
  joints: boolean
  view: boolean
  resting: boolean
  /** How much of the hold is done, 0 to 1. */
  hold: number
}

export interface LiveState {
  phase: 'setup' | 'active' | 'done'
  /** Set once the phase is 'done'. */
  ended: EndReason | null
  checks: SetupChecks
  view: CameraView
  /** The arm that is followed: the one that moved, or before that the higher one. */
  side: Side | null
  /** The arm that is followed is not the operated one the profile names, which was
   *  seen resting while this one moved. Stays set until the operated arm moves. */
  wrongArm: boolean
  /** Its smoothed elevation in degrees; null while it is not visible. */
  angle: number | null
  /** Which way the angle opens on screen (see geometry.rotate). */
  turn: 1 | -1
  /** Repetitions so far. Once the set is done this includes one the arm was still in. */
  reps: number
  /** Set once the phase is 'done': the count as it stood on screen when the set ended. */
  shownReps: number | null
  /** In a repetition: the arm is up. */
  raised: boolean
  /** The top of the last finished repetition. */
  lastPeak: number | null
  bestPeak: number | null
  /** The top of every finished repetition, in order. */
  peaks: number[]
  /** How many of them reached the target. */
  targetHits: number
  /** The target was reached in the current (or just finished) repetition. */
  targetReached: boolean
  /** Coaching points so far, by repetition number (form.ts). */
  faults: Faults
  zone: 'ok' | 'near' | 'over'
  cue: Cue
}

// The same numbers as the CV service where it has one.
export const SMOOTH_WINDOW = 5 // angles.py smooth(): moving average over 5 samples
const SMOOTH_MAX_AGE_MS = 500 // older samples are from before a gap, not this movement
const REST_MAX_DEG = 35 // the arm counts as "at the side" below this
const TAKEOVER_MIN_SAMPLES = 8 // about half a second: anything shorter is a jump in the tracking, not a repetition
export const HOLD_MS = 1500
const NEAR_LIMIT_DEG = 10
const TURN_MIN_DEG = 15 // below this the arm lies along the trunk and its direction is noise
const LOST_GRACE_MS = 400 // a blink of the tracker is not worth a message
const LOST_RESET_MS = 3000 // gone this long: check the set-up again
const VIEW_WINDOW = 15
const SWITCH_DEG = 5 // before an arm has moved, the other one must be this much higher to take over
const EDGE = 0.02 // share of the frame that counts as its edge
export const DONE_REST_MS = 4000 // the set ends once the arm has rested this long after the last prescribed repetition
export const PAUSE_END_MS = 20_000 // or after this long without a repetition
export const FORM_CUE_MS = 2000 // a coaching point stays up at least this long, so it can be read

const NO_CHECKS: SetupChecks = { person: false, framed: false, joints: false, view: false, resting: false, hold: 0 }

/** The view the exercise is measured in: the arm has to move across the picture. */
function viewFits(exercise: Exercise, view: CameraView): boolean {
  if (view === 'unknown') return false
  return exercise === 'flexion' ? view !== 'front' : view !== 'side'
}

function inFrame(pose: Pose, width: number, height: number): boolean {
  const joints = [NOSE, JOINTS.left.shoulder, JOINTS.right.shoulder, JOINTS.left.hip, JOINTS.right.hip]
  return joints.every((j) => {
    const p = pose[j]
    return p.x >= EDGE * width && p.x <= (1 - EDGE) * width && p.y >= EDGE * height && p.y <= (1 - EDGE) * height
  })
}

function setupCue(checks: SetupChecks, exercise: Exercise): Cue {
  if (!checks.person) return 'no_person'
  if (!checks.framed) return 'out_of_frame'
  if (!checks.joints) return 'joints_hidden'
  if (!checks.view) return exercise === 'flexion' ? 'side_on' : 'face_camera'
  return 'arm_down'
}

/** One thing at a time, the most important first: the limit, then the arm
 *  itself, then how the movement is done, then how far it went. */
function activeCue(zone: LiveState['zone'], wrongArm: boolean, fault: LiveFault | null, raised: boolean, targetReached: boolean, reps: number, targetReps: number): Cue {
  if (zone === 'over') return 'over_limit'
  if (zone === 'near') return 'near_limit'
  if (wrongArm) return 'wrong_arm'
  if (fault) return fault
  if (raised) return targetReached ? 'target_reached' : 'keep_going'
  if (reps >= targetReps) return 'set_done'
  return reps === 0 ? 'begin' : 'keep_going'
}

export class LiveTracker {
  private readonly config: LiveConfig
  private current!: LiveState
  private samples!: Record<Side, { t: number; v: number }[]>
  private ratios!: number[]
  private holdStart!: number | null
  private readonly swing: number // how far the arm must go up and down to count (reps.ts)
  private locked!: Side | null
  private wrong!: boolean // the arm that moved is not the operated one, which was seen at rest
  private ends!: number[] // when each repetition counted so far ended
  private trace!: Record<Side, Sample[]> // each arm since counting began: its smoothed angle and what the frame showed
  private lostSince!: number | null
  private turned!: boolean
  private form!: FormWatch
  private formCue!: { cue: LiveFault; until: number } | null
  private lastActive!: number | null // when the arm was last up, or the set began
  private restedSince!: number // since when the arm has been down after the last repetition

  constructor(config: LiveConfig) {
    this.config = config
    this.swing = swingFor(config.targetDeg)
    this.reset()
  }

  get state(): LiveState {
    return this.current
  }

  /** When each repetition in `state.peaks` ended, on the clock of the frames. */
  get repEnds(): number[] {
    return this.ends
  }

  /** Back to the set-up check with nothing counted. */
  reset(): void {
    this.samples = { left: [], right: [] }
    this.ratios = []
    this.holdStart = null
    this.locked = null
    this.wrong = false
    this.ends = []
    this.trace = { left: [], right: [] }
    this.lostSince = null
    this.turned = false
    this.form = new FormWatch()
    this.formCue = null
    this.lastActive = null
    this.restedSince = 0
    this.current = {
      phase: 'setup',
      ended: null,
      checks: NO_CHECKS,
      view: 'unknown',
      side: null,
      wrongArm: false,
      angle: null,
      turn: 1,
      reps: 0,
      shownReps: null,
      raised: false,
      lastPeak: null,
      bestPeak: null,
      peaks: [],
      targetHits: 0,
      targetReached: false,
      faults: {},
      zone: 'ok',
      cue: 'no_person',
    }
  }

  /** End the set now: the Finish button, or the pain button. */
  stop(reason: 'manual' | 'pain'): LiveState {
    if (this.current.phase !== 'done') this.current = this.finish(reason)
    return this.current
  }

  push(frame: Frame): LiveState {
    if (this.current.phase === 'done') return this.current
    const due = this.due(frame.t)
    if (due) return (this.current = this.finish(due))
    const view = this.observeView(frame.pose)
    const angles = this.observeAngles(frame)
    // Every frame from the one counting begins with, which is also where the recording begins.
    const counting = this.lastActive !== null
    if (counting) this.record(frame, angles)
    this.current = this.current.phase === 'setup' ? this.setup(frame, view, angles) : this.active(frame, view, angles)
    if (!counting && this.lastActive !== null) this.record(frame, angles)
    return this.current
  }

  /** Keep what this frame showed of each arm that can be seen. */
  private record({ t, pose }: Frame, angles: Record<Side, number | null>): void {
    if (pose === null) return
    const measures = this.form.measure(t, pose)
    for (const side of SIDES) if (angles[side] !== null) this.trace[side].push({ t, v: angles[side], ...measures[side] })
  }

  /** The view over the last frames (their median), so one odd frame does not flip it. */
  private observeView(pose: Pose | null): CameraView {
    const ratio = pose ? shoulderRatio(pose) : null
    if (ratio !== null) this.ratios = [...this.ratios.slice(-(VIEW_WINDOW - 1)), ratio]
    return this.ratios.length ? viewOf(median(this.ratios)) : 'unknown'
  }

  /** Each arm's smoothed angle: the mean of its last samples, null when it has none that are recent. */
  private observeAngles({ t, pose }: Frame): Record<Side, number | null> {
    const out: Record<Side, number | null> = { left: null, right: null }
    for (const side of SIDES) {
      const raw = pose ? elevation(pose, side) : null
      const kept = this.samples[side].filter((s) => t - s.t <= SMOOTH_MAX_AGE_MS)
      if (raw !== null) kept.push({ t, v: raw })
      this.samples[side] = kept.slice(-SMOOTH_WINDOW)
      // An arm that is hidden right now has no angle, even if it had one a moment ago.
      if (raw !== null) out[side] = this.samples[side].reduce((sum, s) => sum + s.v, 0) / this.samples[side].length
    }
    return out
  }

  private setup(frame: Frame, view: CameraView, angles: Record<Side, number | null>): LiveState {
    const { pose, t } = frame
    const seen = SIDES.filter((s) => angles[s] !== null)
    const checks: SetupChecks = {
      person: pose !== null,
      framed: pose !== null && inFrame(pose, frame.width, frame.height),
      joints: seen.length > 0,
      view: viewFits(this.config.exercise, view),
      resting: seen.length > 0 && seen.every((s) => angles[s]! < REST_MAX_DEG),
      hold: 0,
    }
    const ready = checks.person && checks.framed && checks.joints && checks.view && checks.resting

    const side = pose === null ? null : this.waitingSide(pose, seen)
    const base: LiveState = {
      ...this.current,
      checks,
      view,
      side,
      angle: side ? angles[side] : null,
      turn: pose && side ? expectedTurn(pose, side, view) : this.current.turn,
      zone: 'ok',
    }

    if (!ready) {
      this.holdStart = null
      this.form.clearRest()
      return { ...base, cue: setupCue(checks, this.config.exercise) }
    }

    this.holdStart ??= t
    this.form.rest(pose!)
    const hold = Math.min(1, (t - this.holdStart) / HOLD_MS)
    if (hold < 1) return { ...base, checks: { ...checks, hold }, cue: 'hold_still' }

    // Held long enough: the posture of the hold is the one to compare with.
    this.holdStart = null
    this.lostSince = null
    this.form.settle()
    this.formCue = null
    this.lastActive ??= t
    return { ...base, phase: 'active', checks: { ...checks, hold: 1 }, cue: this.current.reps === 0 ? 'begin' : 'keep_going' }
  }

  /** Whether the set is over by itself: hands-free, because the person is across the room. */
  private due(t: number): EndReason | null {
    const { reps, raised } = this.current
    if (raised || reps === 0) return null
    if (reps >= this.config.targetReps && t - this.restedSince >= DONE_REST_MS) return 'target'
    return t - this.lastActive! >= PAUSE_END_MS ? 'pause' : null
  }

  /** The set is over. A repetition the arm was still in is counted, as it is in the
   *  report of the recording. */
  private finish(reason: EndReason): LiveState {
    const side = this.locked ?? this.current.side
    const { samples, reps, forms } = this.count(side, this.current.view)
    const peaks = reps.map((rep) => samples[rep.peak].v)
    this.ends = reps.map((rep) => samples[rep.end ?? rep.last].t)
    return {
      ...this.current,
      phase: 'done',
      ended: reason,
      angle: null,
      raised: false,
      zone: 'ok',
      reps: reps.length,
      shownReps: this.current.reps,
      peaks,
      lastPeak: peaks[peaks.length - 1] ?? null,
      bestPeak: peaks.length ? Math.max(...peaks) : null,
      targetHits: peaks.filter((p) => p >= this.config.targetDeg).length,
      faults: setFaults(forms, peaks),
      cue: reason === 'pain' ? 'stopped' : 'finished',
    }
  }

  /** The arm to draw while waiting: the patient's affected one if it is in view,
   *  otherwise the one nearer the camera, which is the more visible one. */
  private waitingSide(pose: Pose, seen: Side[]): Side | null {
    if (seen.length < 2) return seen[0] ?? null
    if (this.config.preferredSide) return this.config.preferredSide
    const score = (s: Side) => Math.min(pose[JOINTS[s].shoulder].visibility, pose[JOINTS[s].elbow].visibility, pose[JOINTS[s].hip].visibility)
    return score('left') >= score('right') ? 'left' : 'right'
  }

  /** The repetitions in what was seen of an arm so far, and what each showed. */
  private count(side: Side | null, view: CameraView): { samples: Sample[]; reps: Rep[]; forms: RepForm[] } {
    const samples = side ? this.trace[side] : []
    const reps = segmentReps(
      samples.map((s) => s.v),
      this.swing,
    )
    return { samples, reps, forms: reps.map((rep) => repForm(samples, rep, view)) }
  }

  private active(frame: Frame, view: CameraView, angles: Record<Side, number | null>): LiveState {
    const { pose, t } = frame
    const { targetDeg, targetReps, limitDeg } = this.config
    const prev = this.current

    const preferred = this.config.preferredSide
    const operated = this.operated(view, angles)
    if (operated === 'whole') {
      this.locked = preferred!
      this.formCue = null // a coaching point about the other arm
    }
    const side = this.locked ?? this.candidate(angles)
    const angle = side ? angles[side] : null
    if (pose === null || side === null || angle === null) {
      this.lostSince ??= t
      const gone = t - this.lostSince
      if (gone >= LOST_RESET_MS) {
        // Away for a while: check the set-up again. What was counted stays.
        this.holdStart = null
        return { ...prev, phase: 'setup', checks: NO_CHECKS, view, angle: null, raised: false, zone: 'ok', cue: pose === null ? 'no_person' : 'joints_hidden' }
      }
      return { ...prev, view, angle: null, zone: 'ok', cue: gone >= LOST_GRACE_MS ? 'tracking_lost' : prev.cue }
    }
    this.lostSince = null

    // The same rule as the report of the recording will use, on the frames so far.
    // The last repetition is `open` while the arm is still up: it counts once the
    // arm has come down (or, if the set is stopped there, at the end).
    const { samples, reps, forms } = this.count(side, view)
    const latest = reps[reps.length - 1] as Rep | undefined
    const raised = latest?.open ?? false
    const done = raised ? reps.length - 1 : reps.length
    // An arm that has made a repetition, or is making one, is the one to follow.
    if (latest) this.locked = side
    // The profile names the other arm, and that one is in view and at rest: this
    // is the wrong arm, and it is said until the operated one goes up (see `operated`).
    const resting = preferred ? angles[preferred] : null
    if (latest && preferred && side !== preferred && resting != null && resting < REST_MAX_DEG) this.wrong = true
    const wrongArm = this.wrong && side !== preferred
    const peaks = reps.slice(0, done).map((rep) => samples[rep.peak].v)
    const faults = setFaults(forms.slice(0, done), peaks)
    this.ends = reps.slice(0, done).map((rep) => samples[rep.end ?? rep.last].t)

    if (raised) this.lastActive = t
    // At rest: within half a swing of the lowest point since the last repetition's top.
    const since = done > 0 ? reps[done - 1].peak : 0
    const floor = samples.slice(since).reduce((low, s) => Math.min(low, s.v), angle)
    if (raised || angle - floor > this.swing / 2) this.restedSince = t

    // A coaching point: what this frame shows if it is part of a repetition, or,
    // on the frame a repetition's lowering ends, that the arm was dropped.
    const last = samples.length - 1
    let fault = latest && latest.last === last ? faultNow(samples, latest, view) : null
    const ended = reps.findIndex((rep) => rep.end === last)
    if (ended >= 0 && faults.fast_lowering?.includes(ended + 1)) fault = 'fast_lowering'
    if (fault) this.formCue = { cue: fault, until: t + FORM_CUE_MS }
    const showing = this.formCue && t < this.formCue.until ? this.formCue.cue : null

    // The arc opens the way the arm actually went, once it is far enough from the trunk to tell.
    let turn = prev.turn
    const seenTurn = angle >= TURN_MIN_DEG ? turnOf(pose, side) : 0
    if (seenTurn !== 0) {
      turn = seenTurn
      this.turned = true
    } else if (!this.turned) {
      turn = expectedTurn(pose, side, view)
    }

    const targetReached = latest ? samples[latest.peak].v >= targetDeg : false
    const zone = limitDeg === null ? 'ok' : angle > limitDeg ? 'over' : angle >= limitDeg - NEAR_LIMIT_DEG ? 'near' : 'ok'
    const cue = activeCue(zone, wrongArm && operated !== 'raised', showing, raised, targetReached, done, targetReps)
    return {
      ...prev,
      view,
      side,
      wrongArm,
      angle,
      turn,
      reps: done,
      raised,
      lastPeak: peaks[peaks.length - 1] ?? null,
      bestPeak: peaks.length ? Math.max(...peaks) : null,
      peaks,
      targetHits: peaks.filter((p) => p >= targetDeg).length,
      targetReached,
      faults,
      zone,
      cue,
    }
  }

  /** What the operated arm is doing while the other one is followed (null: nothing
   *  to speak of). `raised`: it is going up, so the warning has been heeded. `whole`:
   *  it has made a repetition of its own, up and down again, and the set becomes
   *  the operated arm's; what the other arm did is then not counted.
   *
   *  It takes a whole repetition, not the start of one, to change arm: an arm
   *  going up is also what reaching for the device to stop, or walking out of the
   *  picture, looks like, and that must not cost the set its repetitions. */
  private operated(view: CameraView, angles: Record<Side, number | null>): 'raised' | 'whole' | null {
    const preferred = this.config.preferredSide
    if (!preferred || this.locked === null || this.locked === preferred || angles[preferred] === null) return null
    const { reps } = this.count(preferred, view)
    if (reps.some((rep) => !rep.open && rep.last - rep.start >= TAKEOVER_MIN_SAMPLES)) return 'whole'
    return reps[reps.length - 1]?.open ? 'raised' : null
  }

  /** The arm to follow until one has clearly moved: the one followed so far,
   *  unless it is hidden or the other is clearly higher (it is the one moving). */
  private candidate(angles: Record<Side, number | null>): Side | null {
    const seen = SIDES.filter((s) => angles[s] !== null)
    if (seen.length < 2) return seen[0] ?? null
    const kept = this.current.side ?? 'left'
    const other = otherSide(kept)
    return angles[other]! - angles[kept]! > SWITCH_DEG ? other : kept
  }
}

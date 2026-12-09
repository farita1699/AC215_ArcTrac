// How the movement is done, live: the same checks as the CV service
// (services/cv-pipeline/app/movement.py), with its thresholds, on the frames
// seen so far. Each check turns landmarks into one number per repetition:
//
//   trunk_lean       tilt of the trunk line against the resting posture, in degrees
//   shoulder_hiking  how much the ear-to-shoulder gap shrank with the arm below 90°, in %
//   bent_elbow       elbow bend near the top of the repetition (median), in degrees
//   fast_lowering    time to lower through the middle of the movement, as % of the time to raise
//   uneven_reps      spread of the repetition peaks, in degrees (known only at the end)
//
// A value at or past its threshold is a coaching point, never an alarm. The
// report of a recording stays the result of record.
//
// The tracker keeps what each frame of the set showed (FormWatch.measure) and
// judges every repetition over its own frames (repForm), the frames the service
// uses: the whole repetition for the trunk and the shoulder, the part above its
// high line for the elbow, its middle band for the speed.

import type { Side } from '../api/types'
import { type CameraView, type Pose, earGap, elbowBend, otherSide, trunkTilt } from './geometry'
import type { Rep } from './reps'

export type FormCheck = 'trunk_lean' | 'shoulder_hiking' | 'bent_elbow' | 'fast_lowering' | 'uneven_reps'
/** The checks that can be told while the person is moving. */
export type LiveFault = Exclude<FormCheck, 'uneven_reps'>
/** Repetition numbers (from 1) in which each fault showed; a check that found nothing is left out. */
export type Faults = Partial<Record<FormCheck, number[]>>

// movement.py RULES (checks-0.2): flagged at or beyond these.
export const THRESHOLDS: Record<FormCheck, number> = {
  trunk_lean: 12,
  shoulder_hiking: 30,
  bent_elbow: 49,
  uneven_reps: 25,
  fast_lowering: 50, // lower is worse
}
/** Above this the shoulder blade normally rises with the arm, so a shrug is not judged. */
export const HIKE_MAX_ELEVATION_DEG = 90
const UNEVEN_MIN_REPS = 3
const TEMPO_MIN_REPS = 2
/** The elbow is judged live once the arm has been near the top for this many frames. */
const MIN_TOP_FRAMES = 5
const SMOOTH_WINDOW = 5
const SMOOTH_MAX_AGE_MS = 500
const SIDES: Side[] = ['left', 'right']

export function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

/** The mean of the last few recent samples, like the smoothing of the arm's angle. */
class Trail {
  private samples: { t: number; v: number }[] = []

  push(t: number, v: number): number {
    this.samples = [...this.samples.filter((s) => t - s.t <= SMOOTH_MAX_AGE_MS), { t, v }].slice(-SMOOTH_WINDOW)
    return this.samples.reduce((sum, s) => sum + s.v, 0) / this.samples.length
  }
}

const perSide = <T>(make: () => T): Record<Side, T> => ({ left: make(), right: make() })

/** What one frame shows about how an arm is being moved; null where it could not be seen. */
export interface Measures {
  /** Tilt of the trunk away from the resting posture, in degrees. */
  lean: number | null
  /** How much the ear-to-shoulder gap has shrunk from rest, in %. */
  shrink: number | null
  /** Elbow bend in degrees (0 = straight). */
  bend: number | null
}

/** One frame of the set for one arm: when, its smoothed elevation, and what it showed. */
export interface Sample extends Measures {
  t: number
  v: number
}

/** The resting posture, and each frame's measures against it. */
export class FormWatch {
  private restTilt = perSide<number[]>(() => [])
  private restGap = perSide<number[]>(() => [])
  private baseTilt: Partial<Record<Side, number>> = {}
  private baseGap: Partial<Record<Side, number>> = {}
  private tilt = perSide(() => new Trail())
  private gap = perSide(() => new Trail())
  private bend = perSide(() => new Trail())

  /** One frame of the hold before the set: the posture to compare with. */
  rest(pose: Pose): void {
    for (const side of SIDES) {
      const tilt = trunkTilt(pose, side)
      if (tilt !== null) this.restTilt[side].push(tilt)
      const gap = earGap(pose, side)
      if (gap !== null) this.restGap[side].push(gap)
    }
  }

  /** The hold was broken: what was seen of it does not count. */
  clearRest(): void {
    this.restTilt = perSide<number[]>(() => [])
    this.restGap = perSide<number[]>(() => [])
  }

  /** The hold is done: the resting posture is the median of its frames. */
  settle(): void {
    this.baseTilt = {}
    this.baseGap = {}
    for (const side of SIDES) {
      if (this.restTilt[side].length) this.baseTilt[side] = median(this.restTilt[side])
      if (this.restGap[side].length) this.baseGap[side] = median(this.restGap[side])
    }
    this.clearRest()
  }

  /** One frame of the set: what it shows for each arm, were that the exercising one. */
  measure(t: number, pose: Pose): Record<Side, Measures> {
    const tilts = perSide<number | null>(() => null)
    const gaps = perSide<number | null>(() => null)
    const bends = perSide<number | null>(() => null)
    for (const side of SIDES) {
      const tilt = trunkTilt(pose, side)
      if (tilt !== null) tilts[side] = this.tilt[side].push(t, tilt)
      const gap = earGap(pose, side)
      if (gap !== null) gaps[side] = this.gap[side].push(t, gap)
      const bend = elbowBend(pose, side)
      if (bend !== null) bends[side] = this.bend[side].push(t, bend)
    }
    const of = (side: Side): Measures => {
      // The trunk line runs through the other side where it can be seen: the
      // exercising shoulder's landmark moves with the arm (movement.py trunk_lean).
      const trunk = [otherSide(side), side].find((s) => tilts[s] !== null && this.baseTilt[s] !== undefined)
      const baseGap = this.baseGap[side]
      return {
        lean: trunk ? Math.abs(tilts[trunk]! - this.baseTilt[trunk]!) : null,
        shrink: gaps[side] !== null && baseGap !== undefined && baseGap > 0 ? 100 * (1 - gaps[side] / baseGap) : null,
        bend: bends[side],
      }
    }
    return { left: of('left'), right: of('right') }
  }
}

const seen = (values: (number | null)[]): number[] => values.filter((v): v is number => v !== null)

/** One repetition in the terms of the checks; null where it could not be judged. */
export interface RepForm {
  /** The largest lean during the repetition, in degrees. */
  lean: number | null
  /** The largest shrug with the arm below shoulder height, in %. */
  hike: number | null
  /** The elbow bend near the top (median), in degrees. */
  bend: number | null
  /** The time to lower through the middle band as % of the time to raise through it. */
  tempo: number | null
}

/** What repetition `rep` of the samples showed (movement.py, over the same frames). */
export function repForm(samples: Sample[], rep: Rep, view: CameraView): RepForm {
  const frames = samples.slice(rep.start, rep.last + 1)
  const leans = seen(frames.map((f) => f.lean))
  const shrugs = view === 'side' ? [] : seen(frames.filter((f) => f.v <= HIKE_MAX_ELEVATION_DEG).map((f) => f.shrink))
  const bends = seen(samples.slice(rep.rise, rep.fall + 1).map((f) => f.bend))
  let tempo: number | null = null
  if (rep.end !== null) {
    const up = samples[rep.rise].t - samples[rep.start].t
    if (up > 0) tempo = Math.round((100 * (samples[rep.end].t - samples[rep.fall].t)) / up)
  }
  return {
    lean: leans.length ? Math.round(Math.max(...leans)) : null,
    hike: shrugs.length ? Math.max(0, Math.round(Math.max(...shrugs))) : null,
    bend: bends.length ? Math.round(median(bends)) : null,
    tempo,
  }
}

/** movement.py fast_lowering: the median over the timed repetitions, of which it needs two. */
function lowersFast(forms: RepForm[]): boolean {
  const timed = seen(forms.map((f) => f.tempo))
  return timed.length >= TEMPO_MIN_REPS && Math.round(median(timed)) <= THRESHOLDS.fast_lowering
}

/** What the set showed: the repetitions (numbered from 1) each check flags. */
export function setFaults(forms: RepForm[], peaks: number[]): Faults {
  const out: Faults = {}
  const numbers = (flagged: (form: RepForm) => boolean) => forms.flatMap((form, i) => (flagged(form) ? [i + 1] : []))
  const put = (check: FormCheck, reps: number[]) => {
    if (reps.length) out[check] = reps
  }
  put('trunk_lean', numbers((f) => f.lean !== null && f.lean >= THRESHOLDS.trunk_lean))
  put('shoulder_hiking', numbers((f) => f.hike !== null && f.hike >= THRESHOLDS.shoulder_hiking))
  put('bent_elbow', numbers((f) => f.bend !== null && f.bend >= THRESHOLDS.bent_elbow))
  if (lowersFast(forms)) put('fast_lowering', numbers((f) => f.tempo !== null && f.tempo <= THRESHOLDS.fast_lowering))
  if (peaks.length >= UNEVEN_MIN_REPS) {
    const rounded = peaks.map(Math.round)
    const best = Math.max(...rounded)
    put('uneven_reps', rounded.flatMap((p, i) => (best - p >= THRESHOLDS.uneven_reps ? [i + 1] : [])))
  }
  return out
}

/** The fault that shows right now, on the last sample, in the repetition it
 *  belongs to; the most important one first, or null. */
export function faultNow(samples: Sample[], rep: Rep, view: CameraView): LiveFault | null {
  const now = samples[samples.length - 1]
  let fault: LiveFault | null = null
  const top = seen(samples.slice(rep.rise, rep.fall + 1).map((f) => f.bend))
  if (top.length >= MIN_TOP_FRAMES && Math.round(median(top)) >= THRESHOLDS.bent_elbow) fault = 'bent_elbow'
  if (now.shrink !== null && view !== 'side' && now.v <= HIKE_MAX_ELEVATION_DEG && Math.round(now.shrink) >= THRESHOLDS.shoulder_hiking) {
    fault = 'shoulder_hiking'
  }
  if (now.lean !== null && Math.round(now.lean) >= THRESHOLDS.trunk_lean) fault = 'trunk_lean'
  return fault
}

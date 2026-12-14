// Where the repetitions of an analysed recording lie on its angle curve, and
// which of them a movement check pointed at: what the replay of a session marks.

import type { MovementCheck } from '../api/types'
import { type Rep, segmentReps, swingFor } from '../live/reps'

/** The repetitions on the curve of a recording, found with the rule the
 *  analysis counted them with (live/reps.ts is the CV service's rule, on the
 *  same samples). How large a swing counts depended on the target of the plan
 *  when the recording was analysed, which may not be today's: the plan's target
 *  is tried first, then the rule without a plan. Null when neither finds as
 *  many repetitions as the analysis `counted`: then none are marked, rather
 *  than the wrong ones. */
export function findReps(series: number[], counted: number, targetDeg: number | null): Rep[] | null {
  for (const swing of new Set([swingFor(targetDeg), swingFor(null)])) {
    const reps = segmentReps(series, swing)
    if (reps.length === counted) return reps
  }
  return null
}

/** Which repetition (from 0) sample `i` belongs to; -1 between repetitions. */
export const repAt = (reps: readonly Rep[], i: number) => reps.findIndex((rep) => i >= rep.start && i <= rep.last)

/** The checks that need attention in each repetition: its number (from 1, as the
 *  report counts them) to the codes of the checks, in the order of the report. */
export function flaggedReps(checks: readonly MovementCheck[]): Map<number, string[]> {
  const flagged = new Map<number, string[]>()
  for (const c of checks) {
    if (c.status !== 'flagged') continue
    for (const n of c.reps ?? []) flagged.set(n, [...(flagged.get(n) ?? []), c.check])
  }
  return flagged
}

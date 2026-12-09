// What a live set showed, in the shape that travels with its recording
// (api/types.ts LiveSummary; the backend stores it as it is and never scores it).

import type { ExercisePlan, LiveSummary } from '../api/types'
import type { LiveState } from './tracker'

/** Bumped when the meaning of a field changes, or the way the tracker counts. */
export const LIVE_VERSION = 'live-3' // live-3: repetitions are counted as swings of the arm, the CV service's reps-0.2 rule

// Two decimals, so a whole-degree reading of the stored number is the reading of
// the live one (at one decimal, 172.47 became 172.5 and then 173).
const hundredth = (x: number) => Math.round(x * 100) / 100

/** The highest repetition of a set in whole degrees, as every screen shows it; null without one. */
export const bestPeak = (peaks: number[]): number | null => (peaks.length ? Math.round(Math.max(...peaks)) : null)

export function liveSummary(state: LiveState, plan: Pick<ExercisePlan, 'target_reps' | 'target_rom_deg'>): LiveSummary {
  return {
    version: LIVE_VERSION,
    ended: state.ended ?? 'manual',
    reps: state.reps,
    target_reps: plan.target_reps,
    target_rom_deg: plan.target_rom_deg,
    peaks_deg: state.peaks.map(hundredth),
    target_hits: state.targetHits,
    side: state.side,
    camera_view: state.view,
    faults: { ...state.faults },
  }
}

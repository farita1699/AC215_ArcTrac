// The words for each cue of the live view, in one place.

import type { FormCheck } from './form'
import type { Cue } from './tracker'

/** `tip` is a coaching point about how the movement is done; `warn` and `danger` are about safety. */
export type CueTone = 'info' | 'ok' | 'tip' | 'warn' | 'danger'

export interface CueMessage {
  text: string
  tone: CueTone
}

const MESSAGES: Record<Exclude<Cue, 'keep_going' | 'set_done'>, CueMessage> = {
  no_person: { text: 'Step into the picture.', tone: 'info' },
  out_of_frame: { text: 'Move back until your head and hips are inside the outline.', tone: 'info' },
  joints_hidden: { text: 'Keep your shoulder, elbow and hip in view.', tone: 'info' },
  side_on: { text: 'Turn side-on to the camera, with the exercising arm nearest to it.', tone: 'info' },
  face_camera: { text: 'Turn to face the camera.', tone: 'info' },
  arm_down: { text: 'Rest your arm at your side to begin.', tone: 'info' },
  hold_still: { text: 'Hold still…', tone: 'info' },
  begin: { text: 'Raise your arm when you are ready.', tone: 'info' },
  target_reached: { text: 'Target reached. Lower slowly.', tone: 'ok' },
  tracking_lost: { text: 'Keep your arm in view.', tone: 'warn' },
  near_limit: { text: 'Close to your limit.', tone: 'warn' },
  over_limit: { text: 'Past your limit. Lower your arm.', tone: 'danger' },
  // The live view names the arm when it knows which one the profile has (`wrongArmWords`).
  wrong_arm: { text: 'Wrong arm. Raise your operated arm.', tone: 'warn' },
  // Short enough to read, or hear, in the middle of a movement. The exercise
  // guide has the full advice for each (backend content.py MOVEMENT_CUES).
  trunk_lean: { text: 'Stand tall. Keep your body still.', tone: 'tip' },
  shoulder_hiking: { text: 'Relax your shoulder. Keep it down.', tone: 'tip' },
  bent_elbow: { text: 'Watch your elbow. Keep the arm as your PT showed you.', tone: 'tip' },
  fast_lowering: { text: 'Lower your arm more slowly.', tone: 'tip' },
  finished: { text: 'Set finished.', tone: 'ok' },
  stopped: { text: 'Stopped. Rest your arm.', tone: 'warn' },
}

/** The name of each coaching point, as the exercise guide has it (backend
 *  content.py MOVEMENT_CUES); used when the guide could not be loaded. */
export const FORM_TITLES: Record<FormCheck, string> = {
  trunk_lean: 'Leaning the body',
  shoulder_hiking: 'Shrugging the shoulder',
  bent_elbow: 'Changing the elbow position',
  uneven_reps: 'Uneven repetitions',
  fast_lowering: 'Lowering too fast',
}

/** The order the report of a recording lists coaching points in. */
export const FORM_ORDER: FormCheck[] = ['trunk_lean', 'shoulder_hiking', 'bent_elbow', 'uneven_reps', 'fast_lowering']

/** "repetition 2", "repetitions 2 and 3", "repetitions 1, 2 and 4". */
export function repsNamed(reps: number[]): string {
  if (reps.length === 1) return `repetition ${reps[0]}`
  return `repetitions ${reps.slice(0, -1).join(', ')} and ${reps[reps.length - 1]}`
}

/** Other words for some cues: the exercise guide's own short cue for a coaching
 *  point (backend content.py `live_cue`), which wins over the ones above. */
export type CueWords = Partial<Record<Cue, string>>

/** The wrong-arm cue with the arm named: "Wrong arm. Raise your left arm." */
export const wrongArmWords = (operated: 'left' | 'right'): CueWords => ({ wrong_arm: `Wrong arm. Raise your ${operated} arm.` })

/** What to show for a cue, or null when there is nothing worth saying
 *  (mid-set, all well: the counter and the angle say it). */
export function cueMessage(cue: Cue, targetReps: number, words: CueWords = {}): CueMessage | null {
  if (cue === 'keep_going') return null
  if (cue === 'set_done') return { text: `That is your ${targetReps} repetition${targetReps === 1 ? '' : 's'}. Rest your arm.`, tone: 'ok' }
  return { ...MESSAGES[cue], text: words[cue] ?? MESSAGES[cue].text }
}

// What is said aloud during live coaching, and when. The person stands two or
// three metres from the screen, so the voice carries what the banner shows:
// each new instruction once, the repetition count, and a reminder while a
// set-up problem or a safety warning lasts. No browser APIs here (speech.ts
// does the talking), so it is tested with made-up states.

import { cueMessage, type CueTone, type CueWords } from './messages'
import type { Cue, LiveState } from './tracker'

export interface Utterance {
  text: string
  /** Said at once, over whatever is being said: the limit, and the stop. */
  urgent: boolean
}

/** Cues that are said again while they last, and how often. */
const REPEAT_MS: Partial<Record<Cue, number>> = {
  no_person: 8000,
  out_of_frame: 8000,
  joints_hidden: 8000,
  side_on: 8000,
  face_camera: 8000,
  arm_down: 8000,
  tracking_lost: 6000,
  over_limit: 3000,
}

/** The shortest time before the same sentence is said again when its cue comes
 *  back: a cue can flicker at a threshold, and a coaching point on every
 *  repetition would be nagging. */
const AGAIN_MS: Record<CueTone, number> = { info: 4000, ok: 4000, warn: 4000, danger: 2000, tip: 10_000 }

export class Announcer {
  private readonly targetReps: number
  private readonly words: CueWords
  private cue: Cue | null = null
  private reps = 0
  private said = new Map<string, number>()

  constructor(targetReps: number, words: CueWords = {}) {
    this.targetReps = targetReps
    this.words = words
  }

  /** What to say for this state, if anything. Call it for every state, in order. */
  next(state: Pick<LiveState, 'cue' | 'reps'>, now: number): Utterance | null {
    const counted = state.reps > this.reps
    const changed = state.cue !== this.cue
    this.reps = state.reps
    this.cue = state.cue

    const message = cueMessage(state.cue, this.targetReps, this.words)
    const parts: string[] = []
    // "That is your 10 repetitions" already says the number.
    if (counted && state.cue !== 'set_done') parts.push(`${state.reps}.`)
    if (message) {
      const since = now - (this.said.get(message.text) ?? -Infinity)
      const repeat = REPEAT_MS[state.cue]
      if (changed ? since >= AGAIN_MS[message.tone] : repeat !== undefined && since >= repeat) {
        parts.push(message.text)
        this.said.set(message.text, now)
      }
    }
    if (parts.length === 0) return null
    return { text: parts.join(' '), urgent: message?.tone === 'danger' || state.cue === 'stopped' }
  }
}

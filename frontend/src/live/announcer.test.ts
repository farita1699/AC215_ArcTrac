import { describe, expect, it } from 'vitest'
import { Announcer } from './announcer'
import type { Cue } from './tracker'

/** An announcer with a clock: each state arrives `after` milliseconds after the one before. */
function listening(targetReps = 3) {
  const announcer = new Announcer(targetReps)
  let now = 0
  const hear = (cue: Cue, reps = 0, after = 67) => {
    now += after
    return announcer.next({ cue, reps }, now)
  }
  return { hear }
}

describe('what is said aloud', () => {
  it('says each new instruction once', () => {
    const { hear } = listening()
    expect(hear('hold_still')).toEqual({ text: 'Hold still…', urgent: false })
    expect(hear('hold_still')).toBeNull()
    expect(hear('hold_still', 0, 5000)).toBeNull()
    expect(hear('begin')).toEqual({ text: 'Raise your arm when you are ready.', urgent: false })
  })

  it('says nothing while all is well', () => {
    const { hear } = listening()
    hear('begin')
    expect(hear('keep_going')).toBeNull()
    expect(hear('keep_going', 0, 20_000)).toBeNull()
  })

  it('counts the repetitions', () => {
    const { hear } = listening()
    hear('begin')
    hear('keep_going')
    expect(hear('keep_going', 1)).toEqual({ text: '1.', urgent: false })
    expect(hear('keep_going', 1)).toBeNull()
    expect(hear('keep_going', 2, 4000)).toEqual({ text: '2.', urgent: false })
  })

  it('puts the count before an instruction that comes with it', () => {
    const { hear } = listening()
    hear('keep_going', 1)
    expect(hear('fast_lowering', 2)).toEqual({ text: '2. Lower your arm more slowly.', urgent: false })
  })

  it('lets the last repetition speak for itself', () => {
    const { hear } = listening(3)
    hear('keep_going', 2)
    expect(hear('set_done', 3)).toEqual({ text: 'That is your 3 repetitions. Rest your arm.', urgent: false })
    expect(hear('finished', 3, 4000)).toEqual({ text: 'Set finished.', urgent: false })
  })

  it('starts counting again after a fresh start', () => {
    const { hear } = listening()
    hear('keep_going', 2)
    expect(hear('no_person', 0)).toEqual({ text: 'Step into the picture.', urgent: false })
    hear('begin', 0)
    expect(hear('keep_going', 1)).toEqual({ text: '1.', urgent: false })
  })
})

describe("the exercise guide's words", () => {
  it('are said in place of the built-in ones', () => {
    const announcer = new Announcer(3, { shoulder_hiking: 'Shoulders level.' })
    expect(announcer.next({ cue: 'shoulder_hiking', reps: 0 }, 100)).toEqual({ text: 'Shoulders level.', urgent: false })
    expect(announcer.next({ cue: 'trunk_lean', reps: 0 }, 200)!.text).toBe('Stand tall. Keep your body still.')
  })
})

describe('reminders', () => {
  it('repeats a set-up instruction while it lasts, every eight seconds', () => {
    const { hear } = listening()
    expect(hear('no_person')).not.toBeNull()
    expect(hear('no_person', 0, 7000)).toBeNull()
    expect(hear('no_person', 0, 1000)).toEqual({ text: 'Step into the picture.', urgent: false })
    expect(hear('no_person', 0, 3000)).toBeNull()
  })

  it('repeats the limit warning every three seconds, over anything else', () => {
    const { hear } = listening()
    expect(hear('over_limit')).toEqual({ text: 'Past your limit. Lower your arm.', urgent: true })
    expect(hear('over_limit', 0, 2000)).toBeNull()
    expect(hear('over_limit', 0, 1000)).toEqual({ text: 'Past your limit. Lower your arm.', urgent: true })
  })

  it('does not repeat praise or a coaching point', () => {
    const { hear } = listening()
    hear('target_reached')
    expect(hear('target_reached', 0, 30_000)).toBeNull()
    hear('trunk_lean')
    expect(hear('trunk_lean', 0, 30_000)).toBeNull()
  })
})

describe('a cue that comes and goes', () => {
  it('is not said twice in a few seconds', () => {
    const { hear } = listening()
    expect(hear('near_limit')).toEqual({ text: 'Close to your limit.', urgent: false })
    hear('target_reached')
    expect(hear('near_limit', 0, 500)).toBeNull()
    hear('target_reached')
    expect(hear('near_limit', 0, 4000)).not.toBeNull()
  })

  it('leaves ten seconds between the same coaching point', () => {
    const { hear } = listening()
    expect(hear('shoulder_hiking')).toEqual({ text: 'Relax your shoulder. Keep it down.', urgent: false })
    hear('keep_going')
    expect(hear('shoulder_hiking', 0, 5000)).toBeNull() // the next repetition
    hear('keep_going')
    expect(hear('shoulder_hiking', 0, 5000)).not.toBeNull()
  })

  it('still counts a repetition whose instruction was said a moment ago', () => {
    const { hear } = listening()
    hear('fast_lowering', 1)
    hear('keep_going', 1)
    expect(hear('fast_lowering', 2, 3000)).toEqual({ text: '2.', urgent: false })
  })
})

describe('urgency', () => {
  it('belongs to the limit and to the stop', () => {
    const { hear } = listening()
    expect(hear('over_limit')!.urgent).toBe(true)
    expect(hear('stopped')).toEqual({ text: 'Stopped. Rest your arm.', urgent: true })
    expect(hear('near_limit')!.urgent).toBe(false)
  })

  it('stays with the stop when a count comes with it', () => {
    const { hear } = listening()
    hear('keep_going', 1)
    hear('stopped', 1)
    expect(hear('stopped', 2, 10)).toEqual({ text: '2.', urgent: true })
  })
})

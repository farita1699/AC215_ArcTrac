import { describe, expect, it } from 'vitest'
import { FORM_ORDER, FORM_TITLES, cueMessage, repsNamed, wrongArmWords } from './messages'
import type { Cue } from './tracker'

const CUES: Cue[] = [
  'no_person',
  'out_of_frame',
  'joints_hidden',
  'side_on',
  'face_camera',
  'arm_down',
  'hold_still',
  'begin',
  'keep_going',
  'target_reached',
  'set_done',
  'tracking_lost',
  'near_limit',
  'over_limit',
  'wrong_arm',
  'trunk_lean',
  'shoulder_hiking',
  'bent_elbow',
  'fast_lowering',
  'finished',
  'stopped',
]

describe('the words for a cue', () => {
  it('has a sentence for every cue except "all is well"', () => {
    for (const cue of CUES) {
      const message = cueMessage(cue, 10)
      if (cue === 'keep_going') expect(message).toBeNull()
      else expect(message!.text.length, cue).toBeGreaterThan(8)
    }
  })

  it('marks the limit as the most serious', () => {
    expect(cueMessage('over_limit', 10)).toEqual({ text: 'Past your limit. Lower your arm.', tone: 'danger' })
    expect(cueMessage('near_limit', 10)!.tone).toBe('warn')
    expect(cueMessage('tracking_lost', 10)!.tone).toBe('warn')
    expect(cueMessage('target_reached', 10)!.tone).toBe('ok')
    expect(cueMessage('no_person', 10)!.tone).toBe('info')
  })

  it('warns about the wrong arm, and names the right one when it is known', () => {
    expect(cueMessage('wrong_arm', 10)).toEqual({ text: 'Wrong arm. Raise your operated arm.', tone: 'warn' })
    expect(cueMessage('wrong_arm', 10, wrongArmWords('left'))!.text).toBe('Wrong arm. Raise your left arm.')
    expect(cueMessage('wrong_arm', 10, wrongArmWords('right'))!.text).toBe('Wrong arm. Raise your right arm.')
  })

  it('names the prescribed repetitions when the set is done', () => {
    expect(cueMessage('set_done', 10)).toEqual({ text: 'That is your 10 repetitions. Rest your arm.', tone: 'ok' })
    expect(cueMessage('set_done', 1)!.text).toBe('That is your 1 repetition. Rest your arm.')
  })

  it("uses the exercise guide's words for a cue when it is given them", () => {
    const words = { trunk_lean: 'Stay upright.' }
    expect(cueMessage('trunk_lean', 10, words)).toEqual({ text: 'Stay upright.', tone: 'tip' })
    expect(cueMessage('bent_elbow', 10, words)!.text).toBe('Watch your elbow. Keep the arm as your PT showed you.')
    expect(cueMessage('keep_going', 10, words)).toBeNull()
  })

  it('says which way to stand for each kind of exercise', () => {
    expect(cueMessage('side_on', 10)!.text).toMatch(/side-on/)
    expect(cueMessage('face_camera', 10)!.text).toMatch(/face the camera/)
  })
})

describe('naming repetitions', () => {
  it.each([
    [[2], 'repetition 2'],
    [[2, 3], 'repetitions 2 and 3'],
    [[1, 2, 4], 'repetitions 1, 2 and 4'],
  ])('%j reads as "%s"', (reps, words) => {
    expect(repsNamed(reps)).toBe(words)
  })

  it('lists every coaching point that has a title, once', () => {
    expect([...FORM_ORDER].sort()).toEqual(Object.keys(FORM_TITLES).sort())
  })
})

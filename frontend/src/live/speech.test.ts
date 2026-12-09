import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSpeaker, rememberVoice, voiceWanted } from './speech'

// jsdom cannot speak. This stands in for the browser's voice and writes down what it was given.
class FakeUtterance {
  lang = ''
  volume = 1
  text: string
  constructor(text: string) {
    this.text = text
  }
}

function giveBrowserAVoice() {
  const synth = { pending: false, speak: vi.fn<(utterance: FakeUtterance) => void>(), cancel: vi.fn() }
  vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance)
  Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true })
  return synth
}

afterEach(() => {
  Reflect.deleteProperty(window, 'speechSynthesis')
  localStorage.clear()
})

describe('a browser that cannot speak', () => {
  it('has no speaker', () => {
    expect(createSpeaker()).toBeNull()
  })

  it('has none either with only half of the speech API', () => {
    Object.defineProperty(window, 'speechSynthesis', { value: {}, configurable: true })
    expect(createSpeaker()).toBeNull()
  })
})

describe('the speaker', () => {
  it('says a sentence in English at full volume', () => {
    const synth = giveBrowserAVoice()
    createSpeaker()!.say({ text: 'Raise your arm when you are ready.', urgent: false })
    expect(synth.speak).toHaveBeenCalledTimes(1)
    expect(synth.speak.mock.calls[0][0]).toMatchObject({ text: 'Raise your arm when you are ready.', lang: 'en-US', volume: 1 })
    expect(synth.cancel).not.toHaveBeenCalled()
  })

  it('interrupts for an urgent sentence', () => {
    const synth = giveBrowserAVoice()
    createSpeaker()!.say({ text: 'Past your limit. Lower your arm.', urgent: true })
    expect(synth.cancel).toHaveBeenCalledTimes(1)
    expect(synth.cancel.mock.invocationCallOrder[0]).toBeLessThan(synth.speak.mock.invocationCallOrder[0])
  })

  it('drops a backlog instead of reading it out late', () => {
    const synth = giveBrowserAVoice()
    synth.pending = true
    createSpeaker()!.say({ text: '2.', urgent: false })
    expect(synth.cancel).toHaveBeenCalledTimes(1)
    expect(synth.speak.mock.calls[0][0].text).toBe('2.')
  })

  it('unlocks the voice with a silent word, for browsers that need a touch first', () => {
    const synth = giveBrowserAVoice()
    createSpeaker()!.unlock()
    expect(synth.speak.mock.calls[0][0]).toMatchObject({ text: ' ', volume: 0 })
  })

  it('stops talking when hushed', () => {
    const synth = giveBrowserAVoice()
    createSpeaker()!.hush()
    expect(synth.cancel).toHaveBeenCalledTimes(1)
    expect(synth.speak).not.toHaveBeenCalled()
  })
})

describe('whether the voice is wanted', () => {
  it('is yes until the person turns it off, and is remembered', () => {
    expect(voiceWanted()).toBe(true)
    rememberVoice(false)
    expect(voiceWanted()).toBe(false)
    rememberVoice(true)
    expect(voiceWanted()).toBe(true)
  })

  it('is yes, for this visit, where storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError')
    })
    expect(() => rememberVoice(false)).not.toThrow()
    expect(voiceWanted()).toBe(true)
  })
})

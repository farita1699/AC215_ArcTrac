// The voice of live coaching: the browser's own speech synthesis (Web Speech
// API), which works offline and sends nothing anywhere. announcer.ts decides
// what is said; this says it.

import type { Utterance } from './announcer'

export interface Speaker {
  say(utterance: Utterance): void
  /** Call from a tap or click: some browsers (Safari on iOS) only let a page
   *  speak once it has spoken in answer to a touch. */
  unlock(): void
  /** Stop talking at once. */
  hush(): void
}

/** A speaker, or null in a browser that cannot speak. */
export function createSpeaker(): Speaker | null {
  if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') return null
  const synth = window.speechSynthesis
  const speak = (text: string, volume: number) => {
    const utterance = new SpeechSynthesisUtterance(text)
    utterance.lang = 'en-US'
    utterance.volume = volume
    synth.speak(utterance)
  }
  return {
    say({ text, urgent }) {
      // Coaching that is said late is wrong: an urgent sentence interrupts, and a
      // backlog is dropped instead of being read out after the moment has passed.
      if (urgent || synth.pending) synth.cancel()
      speak(text, 1)
    },
    unlock: () => speak(' ', 0),
    hush: () => synth.cancel(),
  }
}

const KEY = 'arctrac.live.voice'

/** Whether the person wants the voice: on until they turn it off. */
export function voiceWanted(): boolean {
  try {
    return localStorage.getItem(KEY) !== 'off'
  } catch {
    return true // storage is blocked: the choice lasts for this visit only
  }
}

export function rememberVoice(on: boolean): void {
  try {
    localStorage.setItem(KEY, on ? 'on' : 'off')
  } catch {
    // see voiceWanted
  }
}

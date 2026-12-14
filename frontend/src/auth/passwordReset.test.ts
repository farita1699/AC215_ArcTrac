import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { confirmPasswordReset, previewResetLink, requestPasswordReset, RESET_LINK_HOURS } from './passwordReset'

// The prototype only waits; fake timers let the tests see it waiting without waiting.
beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

/** Whether a promise has settled yet, without waiting for it. */
function track(promise: Promise<unknown>) {
  const state = { settled: false }
  promise.then(
    () => { state.settled = true },
    () => { state.settled = true },
  )
  return state
}

describe('requestPasswordReset', () => {
  it('answers after a short wait, so the page can show that it is sending', async () => {
    const request = requestPasswordReset('maria@example.com')
    const state = track(request)
    await vi.advanceTimersByTimeAsync(0)
    expect(state.settled).toBe(false)

    await vi.advanceTimersByTimeAsync(1000)
    expect(state.settled).toBe(true)
    await expect(request).resolves.toBeUndefined()
  })

  it('answers the same for any address, so it cannot tell who has an account', async () => {
    const answers = Promise.all([requestPasswordReset('maria@example.com'), requestPasswordReset('nobody@example.org')])
    await vi.advanceTimersByTimeAsync(1000)
    await expect(answers).resolves.toEqual([undefined, undefined])
  })
})

describe('previewResetLink', () => {
  it('links to the reset page with a long random token', () => {
    expect(previewResetLink()).toMatch(/^\/reset-password\?token=[0-9a-f]{48}$/)
  })

  it('makes a new token each time', () => {
    expect(previewResetLink()).not.toBe(previewResetLink())
  })
})

describe('confirmPasswordReset', () => {
  it('turns away a link without a token at once', async () => {
    await expect(confirmPasswordReset('', 'long enough')).rejects.toThrow(
      new Error('This reset link is not valid. Ask for a new one.'),
    )
    await expect(confirmPasswordReset('   ', 'long enough')).rejects.toThrow(
      'This reset link is not valid. Ask for a new one.',
    )
  })

  it('sets the password after a short wait for a link with a token', async () => {
    const confirm = confirmPasswordReset('a1b2c3', 'long enough')
    const state = track(confirm)
    await vi.advanceTimersByTimeAsync(0)
    expect(state.settled).toBe(false)

    await vi.advanceTimersByTimeAsync(1000)
    await expect(confirm).resolves.toBeUndefined()
  })
})

describe('RESET_LINK_HOURS', () => {
  it('is a whole number of hours, for the words on the pages', () => {
    expect(Number.isInteger(RESET_LINK_HOURS)).toBe(true)
    expect(RESET_LINK_HOURS).toBeGreaterThan(0)
  })
})

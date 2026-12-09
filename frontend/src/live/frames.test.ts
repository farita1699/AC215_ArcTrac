import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FALLBACK_AFTER_MS, onVideoFrames } from './frames'

/** A video whose frames the test delivers by hand. */
function fakeVideo({ withCallback = true } = {}) {
  let pending: (() => void) | null = null
  const video = {
    currentTime: 0,
    requestVideoFrameCallback: withCallback
      ? vi.fn((callback: () => void) => {
          pending = callback
          return 1
        })
      : undefined,
  }
  return {
    video: video as unknown as HTMLVideoElement,
    /** The browser presents a new frame and tells the page. */
    present() {
      video.currentTime += 1 / 30
      const callback = pending
      pending = null
      callback?.()
    },
    /** The video moves on, but the browser does not tell the page. */
    advance() {
      video.currentTime += 1 / 30
    },
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'performance', 'Date'] })
})
afterEach(() => {
  vi.useRealTimers()
})

describe('following the frames of a video', () => {
  it("calls back once for each frame the browser presents", () => {
    const { video, present } = fakeVideo()
    const onFrame = vi.fn()
    onVideoFrames(video, onFrame)
    expect(onFrame).not.toHaveBeenCalled()
    present()
    present()
    present()
    expect(onFrame).toHaveBeenCalledTimes(3)
  })

  it('leaves the timer out of it while the browser keeps calling', () => {
    const { video, present } = fakeVideo()
    const onFrame = vi.fn()
    onVideoFrames(video, onFrame)
    for (let i = 0; i < 30; i++) {
      present()
      vi.advanceTimersByTime(33)
    }
    expect(onFrame).toHaveBeenCalledTimes(30)
  })

  it('carries on by timer when the browser goes quiet, one call per new frame', () => {
    const { video, present, advance } = fakeVideo()
    const onFrame = vi.fn()
    onVideoFrames(video, onFrame)
    present()
    expect(onFrame).toHaveBeenCalledTimes(1)

    // The video keeps playing, the callback has stopped coming.
    vi.advanceTimersByTime(FALLBACK_AFTER_MS + 40)
    expect(onFrame).toHaveBeenCalledTimes(1) // same frame as before: nothing new to look at
    advance()
    vi.advanceTimersByTime(40)
    expect(onFrame).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(200)
    expect(onFrame).toHaveBeenCalledTimes(2)
    advance()
    vi.advanceTimersByTime(40)
    expect(onFrame).toHaveBeenCalledTimes(3)
  })

  it('hands back to the browser when its callback returns', () => {
    const { video, present, advance } = fakeVideo()
    const onFrame = vi.fn()
    onVideoFrames(video, onFrame)
    vi.advanceTimersByTime(FALLBACK_AFTER_MS + 40) // the timer takes the frame that is showing
    expect(onFrame).toHaveBeenCalledTimes(1)
    advance()
    vi.advanceTimersByTime(40)
    expect(onFrame).toHaveBeenCalledTimes(2)
    present()
    expect(onFrame).toHaveBeenCalledTimes(3)
    vi.advanceTimersByTime(100) // the timer sees a fresh callback and the same frame
    expect(onFrame).toHaveBeenCalledTimes(3)
  })

  it('runs on the timer alone in a browser without the callback', () => {
    const { video, advance } = fakeVideo({ withCallback: false })
    const onFrame = vi.fn()
    onVideoFrames(video, onFrame)
    for (let i = 0; i < 5; i++) {
      advance()
      vi.advanceTimersByTime(33)
    }
    expect(onFrame).toHaveBeenCalledTimes(5)
  })

  it('stops both when asked', () => {
    const { video, present, advance } = fakeVideo()
    const onFrame = vi.fn()
    const stop = onVideoFrames(video, onFrame)
    present()
    stop()
    present()
    advance()
    vi.advanceTimersByTime(1000)
    expect(onFrame).toHaveBeenCalledTimes(1)
  })
})

import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { REPLAY_RATE, useReplay } from './useReplay'

// The page's clock for drawing, moved by hand: each call of frame() is one
// screen refresh at that time, in milliseconds.
let pending = new Map<number, FrameRequestCallback>()
let nextId = 1
const frame = (at: number) =>
  act(() => {
    const due = [...pending.values()]
    pending = new Map()
    due.forEach((draw) => draw(at))
  })

beforeEach(() => {
  pending = new Map()
  nextId = 1
  vi.stubGlobal('requestAnimationFrame', (draw: FrameRequestCallback) => {
    pending.set(nextId, draw)
    return nextId++
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => pending.delete(id))
})

/** A replay of 61 samples: four seconds of recording. */
const replay = () => renderHook(() => useReplay(61))

describe('useReplay', () => {
  it('starts on the first sample, not playing', () => {
    const { result } = replay()
    expect(result.current.at).toBe(0)
    expect(result.current.playing).toBe(false)
    expect(pending.size).toBe(0)
  })

  it('plays at the speed the recording was read at', () => {
    const { result } = replay()
    act(() => result.current.toggle())
    expect(result.current.playing).toBe(true)
    frame(5000) // the first refresh sets the clock
    expect(result.current.at).toBe(0)
    frame(5200)
    expect(result.current.at).toBe(0.2 * REPLAY_RATE)
    frame(6000)
    expect(result.current.at).toBe(15)
    frame(6050) // three quarters of a sample on: still the same one
    expect(result.current.at).toBe(15)
  })

  it('stops by itself on the last sample', () => {
    const { result } = replay()
    act(() => result.current.toggle())
    frame(0)
    for (let t = 500; t <= 4500; t += 500) frame(t)
    expect(result.current.at).toBe(60)
    expect(result.current.playing).toBe(false)
    expect(pending.size).toBe(0)
  })

  it('starts over from the beginning when played at the end', () => {
    const { result } = replay()
    act(() => result.current.seek(60))
    act(() => result.current.toggle())
    frame(0)
    frame(1000)
    expect(result.current.at).toBe(15)
  })

  it('pauses where it is, and goes on from there', () => {
    const { result } = replay()
    act(() => result.current.toggle())
    frame(0)
    frame(1000)
    act(() => result.current.toggle())
    expect(result.current.playing).toBe(false)
    expect(pending.size).toBe(0)
    expect(result.current.at).toBe(15)

    act(() => result.current.toggle())
    frame(9000)
    frame(9200)
    expect(result.current.at).toBe(18)
  })

  it('goes to a sample when asked, which pauses it', () => {
    const { result } = replay()
    act(() => result.current.toggle())
    frame(0)
    frame(1000)
    act(() => result.current.seek(40))
    expect(result.current.at).toBe(40)
    expect(result.current.playing).toBe(false)

    act(() => result.current.toggle())
    frame(2000)
    frame(2200)
    expect(result.current.at).toBe(43)
  })

  it('does not skip ahead after the tab was in the background', () => {
    const { result } = replay()
    act(() => result.current.toggle())
    frame(0)
    frame(60_000) // a minute without a refresh counts as one second
    expect(result.current.at).toBe(15)
    expect(result.current.playing).toBe(true)
  })

  it('stops drawing when the replay goes away', () => {
    const { result, unmount } = replay()
    act(() => result.current.toggle())
    expect(pending.size).toBe(1)
    unmount()
    expect(pending.size).toBe(0)
  })
})

import { act, render, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import MovingFigure from './MovingFigure'
import { SWEEPS, SWEEP_MS, useSweep } from './useSweep'

// The page's clock for drawing, moved by hand: each call of frame() is one
// screen refresh at that time.
let pending = new Map<number, FrameRequestCallback>()
let nextId = 1
const frame = (at: number) =>
  act(() => {
    const due = [...pending.values()]
    pending = new Map()
    due.forEach((draw) => draw(at))
  })

const systemMatchMedia = window.matchMedia
/** Whether the person asked for reduced motion (the test setup says yes). */
const reducedMotion = (reduced: boolean) => {
  window.matchMedia = ((query: string) => ({ matches: reduced, media: query })) as unknown as typeof window.matchMedia
}

beforeEach(() => {
  pending = new Map()
  nextId = 1
  vi.stubGlobal('requestAnimationFrame', (draw: FrameRequestCallback) => {
    pending.set(nextId, draw)
    return nextId++
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => pending.delete(id))
  reducedMotion(false)
})
afterEach(() => {
  vi.unstubAllGlobals()
  window.matchMedia = systemMatchMedia
})

describe('useSweep', () => {
  it('stays on the raised arm while it is not playing', () => {
    const { result } = renderHook(() => useSweep(false))
    expect(result.current).toBe(1)
    expect(pending.size).toBe(0)
  })

  it('lowers the arm to rest and raises it again, twice, and then holds still', () => {
    const { result } = renderHook(() => useSweep(true))
    frame(1000) // the first frame sets the start
    expect(result.current).toBe(1)
    frame(1000 + SWEEP_MS / 4)
    expect(result.current).toBeCloseTo(0.5)
    frame(1000 + SWEEP_MS / 2)
    expect(result.current).toBeCloseTo(0)
    frame(1000 + SWEEP_MS)
    expect(result.current).toBeCloseTo(1)
    frame(1000 + SWEEP_MS * 1.5)
    expect(result.current).toBeCloseTo(0)

    frame(1000 + SWEEP_MS * SWEEPS)
    expect(result.current).toBe(1)
    expect(pending.size).toBe(0) // it asks for no more frames
  })

  it('eases in and out: it moves slowest at the top and at rest', () => {
    const { result } = renderHook(() => useSweep(true))
    frame(0)
    frame(SWEEP_MS * 0.05)
    const nearTop = 1 - result.current
    frame(SWEEP_MS * 0.25)
    const before = result.current
    frame(SWEEP_MS * 0.3)
    const midway = before - result.current
    expect(nearTop).toBeLessThan(midway)
  })

  it('goes back to the raised arm, and stops drawing, when it is switched off part-way', () => {
    const { result, rerender } = renderHook(({ play }) => useSweep(play), { initialProps: { play: true } })
    frame(0)
    frame(SWEEP_MS / 2)
    expect(result.current).toBeCloseTo(0)
    rerender({ play: false })
    expect(result.current).toBe(1)
    expect(pending.size).toBe(0)
  })

  it('stops drawing when the picture goes away', () => {
    const { unmount } = renderHook(() => useSweep(true))
    frame(0)
    expect(pending.size).toBe(1)
    unmount()
    expect(pending.size).toBe(0)
  })

  it('does not move for someone who asked for reduced motion', () => {
    reducedMotion(true)
    const { result } = renderHook(() => useSweep(true))
    expect(result.current).toBe(1)
    expect(pending.size).toBe(0)
  })

  it('plays in a browser that cannot say what the person prefers', () => {
    // @ts-expect-error an old browser without matchMedia
    window.matchMedia = undefined
    renderHook(() => useSweep(true))
    expect(pending.size).toBe(1)
  })
})

describe('MovingFigure', () => {
  const arm = (c: HTMLElement) => c.querySelector('path[stroke-width="3"]')?.getAttribute('d')

  it('is the still figure while it is not playing', () => {
    const { container } = render(<MovingFigure exercise="abduction" playing={false} className="w-12" />)
    const still = arm(container)
    frame(500)
    expect(arm(container)).toBe(still)
    expect(container.querySelector('svg')).toHaveClass('w-12')
  })

  it('moves the arm down and back up while it plays, and ends where it started', () => {
    const { container } = render(<MovingFigure exercise="abduction" playing />)
    const raised = arm(container)
    frame(0)
    frame(SWEEP_MS / 2)
    const lowered = arm(container)
    expect(lowered).not.toBe(raised)
    frame(SWEEP_MS * SWEEPS)
    expect(arm(container)).toBe(raised)
  })
})

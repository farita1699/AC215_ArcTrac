import { act, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import VitruvianFigure from './VitruvianFigure'
import { LOWERED, RAISED, raiseAt, scrollShare } from './useScrollRaise'

// The page's clock for drawing, moved by hand.
let pending = new Map<number, FrameRequestCallback>()
let nextId = 1
const frame = () =>
  act(() => {
    const due = [...pending.values()]
    pending = new Map()
    due.forEach((draw) => draw(0))
  })

const systemMatchMedia = window.matchMedia
/** Whether the person asked for reduced motion (the test setup says yes). */
const reducedMotion = (reduced: boolean) => {
  window.matchMedia = ((query: string) => ({ matches: reduced, media: query })) as unknown as typeof window.matchMedia
}

/** A page of this height in a window of this height, scrolled this far. */
const page = (height: number, screen: number, scrolled: number) => {
  Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, value: height })
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: screen })
  Object.defineProperty(window, 'scrollY', { configurable: true, value: scrolled })
}
const scrollTo = (scrolled: number) => {
  Object.defineProperty(window, 'scrollY', { configurable: true, value: scrolled })
  act(() => {
    window.dispatchEvent(new Event('scroll'))
  })
}

const raise = (container: HTMLElement) => (container.firstElementChild as HTMLElement).style.getPropertyValue('--raise')

beforeEach(() => {
  pending = new Map()
  nextId = 1
  vi.stubGlobal('requestAnimationFrame', (draw: FrameRequestCallback) => {
    pending.set(nextId, draw)
    return nextId++
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => pending.delete(id))
  reducedMotion(false)
  page(3000, 1000, 0)
})
afterEach(() => {
  vi.unstubAllGlobals()
  window.matchMedia = systemMatchMedia
})

describe('raiseAt', () => {
  it('goes from raised at the top of the page to lowered at the bottom', () => {
    expect(raiseAt(0)).toBe(RAISED)
    expect(raiseAt(1)).toBe(LOWERED)
    expect(raiseAt(0.5)).toBe((RAISED + LOWERED) / 2)
  })

  it('stops at both ends', () => {
    expect(raiseAt(-0.2)).toBe(RAISED)
    expect(raiseAt(1.4)).toBe(LOWERED)
  })
})

describe('scrollShare', () => {
  it('is how far down a long page the window is', () => {
    page(3000, 1000, 500)
    expect(scrollShare()).toBe(0.25)
    page(3000, 1000, 2000)
    expect(scrollShare()).toBe(1)
  })

  it('counts a short page as part of a long one, so a small scroll is a small movement', () => {
    page(1100, 1000, 100)
    expect(scrollShare()).toBe(0.1)
  })

  it('is the top for a page that cannot scroll', () => {
    page(800, 1000, 0)
    expect(scrollShare()).toBe(0)
  })
})

describe('a moving VitruvianFigure', () => {
  it('starts with the arms where the page is', () => {
    page(3000, 1000, 1000)
    const { container } = render(<VitruvianFigure moving />)
    expect(raise(container)).toBe('-10.0')
  })

  it('lowers its arms as the page scrolls down and raises them as it scrolls back', () => {
    const { container } = render(<VitruvianFigure moving />)
    expect(raise(container)).toBe('25.0')
    scrollTo(2000)
    frame()
    expect(raise(container)).toBe('-45.0')
    scrollTo(500)
    frame()
    expect(raise(container)).toBe('7.5')
  })

  it('moves once per screen refresh, however many scroll events arrive', () => {
    const { container } = render(<VitruvianFigure moving />)
    scrollTo(100)
    scrollTo(200)
    scrollTo(2000)
    expect(pending.size).toBe(1)
    expect(raise(container)).toBe('25.0') // not before the screen refreshes
    frame()
    expect(raise(container)).toBe('-45.0')
  })

  it('follows a change of the window size too', () => {
    const { container } = render(<VitruvianFigure moving />)
    page(3000, 2000, 1000)
    act(() => {
      window.dispatchEvent(new Event('resize'))
    })
    frame()
    expect(raise(container)).toBe('-10.0')
  })

  it('stays still for someone who asked for reduced motion', () => {
    reducedMotion(true)
    const { container } = render(<VitruvianFigure moving />)
    scrollTo(2000)
    expect(pending.size).toBe(0)
    expect(raise(container)).toBe('')
  })

  it('stops listening and puts the arms back when it leaves the page', () => {
    const { container, unmount } = render(<VitruvianFigure moving />)
    const figure = container.firstElementChild as HTMLElement
    scrollTo(2000)
    expect(pending.size).toBe(1)
    unmount()
    expect(pending.size).toBe(0)
    expect(figure.style.getPropertyValue('--raise')).toBe('')
    scrollTo(1000)
    expect(pending.size).toBe(0)
  })

  it('leaves the arms alone when it stops moving', () => {
    const { container, rerender } = render(<VitruvianFigure moving />)
    scrollTo(2000)
    frame()
    rerender(<VitruvianFigure />)
    expect(raise(container)).toBe('')
    scrollTo(0)
    expect(pending.size).toBe(0)
  })
})

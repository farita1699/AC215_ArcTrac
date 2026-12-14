import { act, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ProgressPoint } from '../api/types'
import PeakChart from './PeakChart'

const point = (session_id: number, day: string, peak_angle_deg: number): ProgressPoint => ({
  session_id,
  exercise: 'flexion',
  recorded_at: `2026-${day}T15:00:00Z`,
  peak_angle_deg,
  recovery_score: 70,
})
const three = [point(1, '11-17', 84.2), point(2, '11-24', 96.8), point(3, '12-01', 112.4)]

const chart = () => screen.getByRole('img')
const texts = (root: Element) => [...root.querySelectorAll('text')].map((t) => t.textContent)
const num = (el: Element | null, attr: string) => Number(el?.getAttribute(attr))

/** Gives every element the width a browser would have measured (jsdom lays nothing out). */
function measured(width: { px: number }) {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => width.px)
}

afterEach(() => vi.restoreAllMocks())

describe('what the chart says', () => {
  it('names the exercise, the first and the newest recording, the target and the limit', () => {
    render(<PeakChart exercise="flexion" points={three} target={120} limit={140} />)
    expect(chart()).toHaveAccessibleName(
      'Peak flexion angle in 3 recordings, from 84 degrees on Nov 17 to 112 degrees on Dec 1. Target 120 degrees. Do not go past 140 degrees.',
    )
  })

  it('says a single recording as one', () => {
    render(<PeakChart exercise="external_rotation" points={[three[0]]} target={45} />)
    expect(chart()).toHaveAccessibleName('Peak external rotation angle in 1 recording: 84 degrees on Nov 17. Target 45 degrees.')
  })

  it('leaves out a target and a limit that are not set', () => {
    render(<PeakChart exercise="abduction" points={three.slice(0, 2)} target={null} limit={null} />)
    expect(chart()).toHaveAccessibleName('Peak abduction angle in 2 recordings, from 84 degrees on Nov 17 to 97 degrees on Nov 24.')
    expect(chart().querySelector('[data-mark]')).not.toBeInTheDocument()
  })

  it('names the day and the angle of every point', () => {
    render(<PeakChart exercise="flexion" points={three} />)
    expect([...chart().querySelectorAll('circle title')].map((t) => t.textContent)).toEqual(['Nov 17: 84°', 'Nov 24: 97°', 'Dec 1: 112°'])
  })

  it('draws nothing without recordings, and keeps its place', () => {
    const { container } = render(<PeakChart exercise="flexion" points={[]} target={120} />)
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    expect(container.querySelector('.fl-chart-box')).toBeEmptyDOMElement()
  })
})

describe('the scale', () => {
  it('runs over the recordings, the target and the limit, with a line every 30 degrees', () => {
    render(<PeakChart exercise="flexion" points={three} target={120} limit={140} />)
    const target = chart().querySelector('[data-mark="target"]') as SVGElement
    const limit = chart().querySelector('[data-mark="limit"]') as SVGElement
    // From 60 to 150 degrees over 256 pixels: 120 is two thirds of the way up, 140 eight ninths.
    expect(num(target.querySelector('line'), 'y1')).toBeCloseTo(286 - (60 / 90) * 256, 1)
    expect(num(limit.querySelector('line'), 'y1')).toBeCloseTo(286 - (80 / 90) * 256, 1)
    expect(texts(target)).toEqual(['120°', 'Target 120°'])
    expect(texts(limit)).toEqual(['Do not go past 140°'])
    // The grid line at 120 would lie under the target's, so it is left out.
    expect(texts(chart()).filter((t) => /^\d+°$/.test(t ?? ''))).toEqual(['60°', '90°', '150°', '120°'])
  })

  it('writes the target above its line', () => {
    render(<PeakChart exercise="flexion" points={three} target={120} limit={140} />)
    const target = chart().querySelector('[data-mark="target"]') as SVGElement
    const [, words] = target.querySelectorAll('text')
    expect(num(words, 'y')).toBeLessThan(num(target.querySelector('line'), 'y1'))
  })

  it('writes the target under its line when the limit is just above it', () => {
    render(<PeakChart exercise="flexion" points={three} target={150} limit={160} />)
    const target = chart().querySelector('[data-mark="target"]') as SVGElement
    const [, words] = target.querySelectorAll('text')
    expect(num(words, 'y')).toBeGreaterThan(num(target.querySelector('line'), 'y1'))
  })

  it('puts a higher angle higher up', () => {
    render(<PeakChart exercise="flexion" points={three} />)
    const heights = [...chart().querySelectorAll('.fl-mv-plot circle, .fl-mv-dot circle[r="9"]')].map((c) => num(c, 'cy'))
    expect(heights).toHaveLength(3)
    expect(heights[0]).toBeGreaterThan(heights[1])
    expect(heights[1]).toBeGreaterThan(heights[2])
  })
})

describe('the line', () => {
  it('runs from the left edge of the plot to the right, with the newest point marked', () => {
    render(<PeakChart exercise="flexion" points={three} />)
    const [area, line] = chart().querySelectorAll('.fl-mv-plot path')
    expect(line.getAttribute('d')).toMatch(/^M64 /)
    expect(line.getAttribute('d')).toMatch(/ 720 [\d.]+$/)
    expect(area.getAttribute('d')).toMatch(/L720 286L64 286Z$/)
    expect(chart().querySelectorAll('.fl-mv-plot circle')).toHaveLength(2)
    expect(num(chart().querySelector('.fl-mv-dot circle'), 'cx')).toBe(720)
  })

  it('is a single point in the middle for one recording', () => {
    render(<PeakChart exercise="flexion" points={[three[0]]} />)
    expect(chart().querySelector('.fl-mv-plot path')).not.toBeInTheDocument()
    expect(chart().querySelector('.fl-mv-plot circle')).not.toBeInTheDocument()
    expect(num(chart().querySelector('.fl-mv-dot circle'), 'cx')).toBe(392)
    const dates = texts(chart()).filter((t) => /^[A-Z][a-z]{2} \d+$/.test(t ?? ''))
    expect(dates).toEqual(['Nov 17'])
    expect(within(chart()).getByText('Nov 17')).toHaveAttribute('text-anchor', 'middle')
  })
})

describe('the dates under the plot', () => {
  const dates = () => texts(chart()).filter((t) => /^[A-Z][a-z]{2} \d+$/.test(t ?? ''))

  it('are the first, a middle and the newest recording', () => {
    render(<PeakChart exercise="flexion" points={[...three, point(4, '12-08', 118), point(5, '12-12', 121)]} />)
    expect(dates()).toEqual(['Nov 17', 'Dec 1', 'Dec 12'])
    expect(within(chart()).getByText('Nov 17')).toHaveAttribute('text-anchor', 'start')
    expect(within(chart()).getByText('Dec 1')).toHaveAttribute('text-anchor', 'middle')
    expect(within(chart()).getByText('Dec 12')).toHaveAttribute('text-anchor', 'end')
  })

  it('are the first and the newest of two', () => {
    render(<PeakChart exercise="flexion" points={three.slice(0, 2)} />)
    expect(dates()).toEqual(['Nov 17', 'Nov 24'])
  })

  it('are only the first and the newest where there is little room', () => {
    measured({ px: 360 })
    render(<PeakChart exercise="flexion" points={three} />)
    expect(dates()).toEqual(['Nov 17', 'Dec 1'])
  })
})

describe('the size', () => {
  it('is 760 wide where nothing can be measured', () => {
    render(<PeakChart exercise="flexion" points={three} />)
    expect(chart()).toHaveAttribute('width', '760')
    expect(chart()).toHaveAttribute('height', '330')
    expect(chart()).toHaveAttribute('viewBox', '0 0 760 330')
  })

  it('is the width of its box, one unit to a pixel, and never lower than 250', () => {
    measured({ px: 360 })
    render(<PeakChart exercise="flexion" points={three} />)
    expect(chart()).toHaveAttribute('width', '360')
    expect(chart()).toHaveAttribute('viewBox', '0 0 360 250')
    // A narrow chart keeps less room free on the right.
    expect(num(chart().querySelector('.fl-mv-dot circle'), 'cx')).toBe(342)
  })

  it('follows its box when the box changes, and stops when it is gone', () => {
    const width = { px: 640 }
    measured(width)
    const watchers: { changed: () => void; observe: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }[] = []
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = vi.fn()
        disconnect = vi.fn()
        constructor(changed: () => void) {
          watchers.push({ changed, observe: this.observe, disconnect: this.disconnect })
        }
      },
    )
    const { container, unmount } = render(<PeakChart exercise="flexion" points={three} />)
    expect(chart()).toHaveAttribute('width', '640')
    expect(watchers).toHaveLength(1)
    expect(watchers[0].observe).toHaveBeenCalledWith(container.querySelector('.fl-chart-box'))

    width.px = 900
    act(() => watchers[0].changed())
    expect(chart()).toHaveAttribute('width', '900')
    expect(chart()).toHaveAttribute('height', '330')

    // A box that is not laid out (width 0) keeps the last size.
    width.px = 0
    act(() => watchers[0].changed())
    expect(chart()).toHaveAttribute('width', '900')

    unmount()
    expect(watchers[0].disconnect).toHaveBeenCalledTimes(1)
  })
})

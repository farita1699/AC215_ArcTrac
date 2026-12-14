import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { COLORS } from '../live/overlay'
import RepBars from './RepBars'

const list = () => screen.getByRole('list', { name: 'Top of each repetition' })
const bars = () => within(list()).getAllByRole('listitem')
/** The drawn bar of a repetition, and what a screen reader hears for it. */
const drawn = (bar: HTMLElement) => bar.firstElementChild as HTMLElement
const said = (bar: HTMLElement) => bar.querySelector('.sr-only')?.textContent
/** The lines across the chart, by how they are drawn. */
const line = (style: 'dashed' | 'dotted') => list().querySelector<HTMLElement>(`.border-${style}`)

describe('the bars', () => {
  it('draws nothing for a set without repetitions', () => {
    const { container } = render(<RepBars peaks={[]} targetDeg={90} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('has one bar for each repetition, as tall as its share of the scale', () => {
    render(<RepBars peaks={[60, 90, 120]} targetDeg={90} />)
    // The scale ends at 150°, the next step above the highest repetition.
    expect(bars().map((bar) => drawn(bar).style.height)).toEqual(['40%', '60%', '80%'])
    expect(bars().map((bar) => drawn(bar).className.includes('animate-grow'))).toEqual([true, true, true])
  })

  it('says for each repetition whether it reached the target or went past the limit', () => {
    render(<RepBars peaks={[84.2, 95.4, 121]} targetDeg={90} limitDeg={120} />)
    expect(bars().map(said)).toEqual(['Repetition 1: 84°', 'Repetition 2: 95°, target reached', 'Repetition 3: 121°, past the limit'])
  })

  it('colours a short, a reached and an over-the-limit repetition differently', () => {
    render(<RepBars peaks={[84, 95, 121]} targetDeg={90} limitDeg={120} />)
    const colours = bars().map((bar) => drawn(bar).style.background)
    expect(new Set(colours).size).toBe(3)
  })

  it('uses the colours of the camera overlay on the dark panel', () => {
    const light = render(<RepBars peaks={[95]} targetDeg={90} />)
    const onLight = drawn(bars()[0]).style.background
    light.unmount()
    render(<RepBars peaks={[95]} targetDeg={90} tone="dark" />)
    expect(drawn(bars()[0]).style.background).not.toBe(onLight)
    const probe = document.createElement('i')
    probe.style.background = COLORS.target
    expect(drawn(bars()[0]).style.background).toBe(probe.style.background)
    expect(bars()[0].querySelector('.text-white\\/85')).toHaveTextContent('95°')
  })
})

describe('the lines', () => {
  it('draws the target as a dashed line, and no limit when the plan has none', () => {
    render(<RepBars peaks={[60]} targetDeg={90} />)
    expect(line('dashed')?.style.bottom).toBe('75%') // 90° on a scale to 120°
    expect(line('dotted')).toBeNull()
  })

  it('draws the limit as a dotted line, on a scale that has room for it', () => {
    render(<RepBars peaks={[60]} targetDeg={90} limitDeg={120} />)
    expect(line('dashed')?.style.bottom).toBe('60%')
    expect(line('dotted')?.style.bottom).toBe('80%')
  })

  it('makes room for a repetition that went above both', () => {
    render(<RepBars peaks={[172]} targetDeg={90} limitDeg={120} />)
    expect(line('dotted')?.style.bottom).toBe('57.1%') // the scale ends at 210°
    expect(parseFloat(drawn(bars()[0]).style.height)).toBeLessThan(100)
  })
})

describe('the labels', () => {
  it('writes the angle over each bar of a short set', () => {
    render(<RepBars peaks={[84.2, 95.4]} targetDeg={90} />)
    expect(bars().map((bar) => bar.querySelectorAll('[aria-hidden="true"]')[1]?.textContent)).toEqual(['84°', '95°'])
    expect(list()).toHaveClass('mt-4', 'h-24')
  })

  it('leaves them off a long set, where they would not fit', () => {
    render(<RepBars peaks={Array.from({ length: 11 }, (_, i) => 80 + i)} targetDeg={90} className="h-12" />)
    expect(bars()).toHaveLength(11)
    expect(bars()[0].querySelectorAll('[aria-hidden="true"]')).toHaveLength(1)
    expect(list()).not.toHaveClass('mt-4')
    expect(list()).toHaveClass('h-12')
  })
})

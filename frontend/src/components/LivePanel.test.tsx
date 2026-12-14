import { render, screen, within } from '@testing-library/react'
import { createRef, type ComponentProps } from 'react'
import { describe, expect, it } from 'vitest'
import LivePanel, { type LiveData } from './LivePanel'

const resting: LiveData = { angle: 12, reps: 0, peaks: [], targetHits: 0, faults: {}, seconds: 0 }

function show(data: Partial<LiveData> = {}, props: Partial<ComponentProps<typeof LivePanel>> = {}) {
  const trace = createRef<HTMLCanvasElement>()
  render(<LivePanel data={{ ...resting, ...data }} targetDeg={90} targetReps={8} limitDeg={120} trace={trace} {...props} />)
  return { trace }
}

const panel = () => screen.getByRole('complementary', { name: 'Live data' })
/** A figure of the set by its label. */
const figure = (label: string) => within(panel()).getByText(label).nextElementSibling
const meter = () => screen.getByRole('meter', { name: 'Angle of the arm against the target' })
/** The filled part of the gauge. */
const fill = () => meter().firstElementChild as HTMLElement

describe('the angle now', () => {
  it('is shown large, on a gauge that runs past the target and the limit', () => {
    show({ angle: 60 })
    expect(within(panel()).getByText('60°')).toBeInTheDocument()
    expect(meter()).toHaveAttribute('aria-valuenow', '60')
    expect(meter()).toHaveAttribute('aria-valuemax', '150')
    expect(meter()).toHaveAttribute('aria-valuetext', '60 degrees')
    expect(fill().style.width).toBe('40%')
    expect(screen.getByText('Target 90°')).toBeInTheDocument()
    expect(screen.getByText('Limit 120°')).toBeInTheDocument()
  })

  it('turns from gold to green at the target and to red at the limit', () => {
    show({ angle: 89 })
    expect(fill()).toHaveClass('bg-live')
    show({ angle: 90 })
    expect(screen.getAllByRole('meter')[1].firstElementChild).toHaveClass('bg-live-target')
    show({ angle: 120 })
    expect(screen.getAllByRole('meter')[2].firstElementChild).toHaveClass('bg-live-limit')
  })

  it('never fills past the end of the gauge', () => {
    show({ angle: 172 })
    expect(fill().style.width).toBe('100%')
  })

  it('shows a dash while the arm is not in view', () => {
    show({ angle: null })
    expect(meter()).not.toHaveAttribute('aria-valuenow')
    expect(meter()).toHaveAttribute('aria-valuetext', 'Arm not in view')
    expect(fill().style.width).toBe('0%')
    expect(meter().previousElementSibling).toHaveTextContent('–')
  })

  it('has no limit on a plan without one, and a shorter scale', () => {
    show({ angle: 95 }, { limitDeg: null })
    expect(screen.queryByText(/^Limit/)).not.toBeInTheDocument()
    expect(meter()).toHaveAttribute('aria-valuemax', '120')
    expect(fill()).toHaveClass('bg-live-target')
  })
})

describe('the set so far', () => {
  it('starts with nothing counted', () => {
    show()
    expect(figure('Reps')).toHaveTextContent('0/8')
    expect(figure('On target')).toHaveTextContent('0')
    expect(figure('Time')).toHaveTextContent('0:00')
    expect(figure('Last')).toHaveTextContent('–')
    expect(figure('Best')).toHaveTextContent('–')
    expect(screen.getByText('A bar appears here for each repetition you finish.')).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Top of each repetition' })).not.toBeInTheDocument()
  })

  it('shows the count, the time, and the last and the best repetition', () => {
    show({ reps: 3, peaks: [95.4, 101.6, 84.2], targetHits: 2, seconds: 75 })
    expect(figure('Reps')).toHaveTextContent('3/8')
    expect(figure('On target')).toHaveTextContent('2')
    expect(figure('Time')).toHaveTextContent('1:15')
    expect(figure('Last')).toHaveTextContent('84°')
    expect(figure('Best')).toHaveTextContent('102°')
  })

  it('draws a bar for each repetition and says which reached the target', () => {
    show({ reps: 3, peaks: [95.4, 101.6, 84.2], targetHits: 2 })
    const bars = within(screen.getByRole('list', { name: 'Top of each repetition' })).getAllByRole('listitem')
    expect(bars.map((bar) => bar.querySelector('.sr-only')?.textContent)).toEqual([
      'Repetition 1: 95°, target reached',
      'Repetition 2: 102°, target reached',
      'Repetition 3: 84°',
    ])
    // Each bar is as tall as its share of the scale, and is labelled with its angle.
    expect((bars[2].firstElementChild as HTMLElement).style.height).toBe('56.1%')
    expect(bars[2]).toHaveTextContent('84°')
    expect((bars[0].firstElementChild as HTMLElement).style.background).not.toBe((bars[2].firstElementChild as HTMLElement).style.background)
  })

  it('leaves the labels off the bars of a long set, where they would not fit', () => {
    show({ reps: 11, peaks: [90, 91, 92, 93, 94, 95, 96, 97, 98, 99, 100] })
    const bars = within(screen.getByRole('list', { name: 'Top of each repetition' })).getAllByRole('listitem')
    expect(bars).toHaveLength(11)
    expect(bars[0].querySelectorAll('[aria-hidden="true"]')).toHaveLength(1)
    expect(bars[0]).toHaveTextContent('Repetition 1: 90°, target reached')
  })
})

describe('the curve', () => {
  it('is a canvas the frame loop draws on, hidden from screen readers', () => {
    const { trace } = show()
    expect(trace.current).toBeInstanceOf(HTMLCanvasElement)
    expect(trace.current).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getByText('Last 12 seconds')).toBeInTheDocument()
  })
})

describe('coaching points', () => {
  it('says there are none so far', () => {
    show()
    expect(screen.getByText('None so far.')).toBeInTheDocument()
  })

  it('lists them in the order of the report, with their repetitions', () => {
    show({ faults: { fast_lowering: [2], trunk_lean: [1, 3] } })
    const points = within(screen.getByText('Coaching points').parentElement as HTMLElement).getAllByRole('listitem')
    expect(points.map((point) => point.textContent)).toEqual(['Leaning the body (rep 1, 3)', 'Lowering too fast (rep 2)'])
    expect(screen.queryByText('None so far.')).not.toBeInTheDocument()
  })

  it("uses the exercise guide's names where it has them", () => {
    show({ faults: { trunk_lean: [1], bent_elbow: [2] } }, { titles: { trunk_lean: 'Leaning to the side' } })
    expect(screen.getByText(/Leaning to the side/)).toBeInTheDocument()
    expect(screen.getByText(/Changing the elbow position/)).toBeInTheDocument()
  })
})

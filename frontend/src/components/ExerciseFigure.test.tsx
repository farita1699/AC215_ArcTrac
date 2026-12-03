import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import ExerciseFigure, { ScaleKey } from './ExerciseFigure'

// The figure is a drawing with no text of its own beyond the degree labels, so
// its marks are found by how they are drawn.
const arm = (c: HTMLElement) => c.querySelector('path[stroke-width="3"]')?.getAttribute('d')
const reachedArc = (c: HTMLElement) => c.querySelector('path[stroke-width="4.5"]')
const targetRing = (c: HTMLElement) => c.querySelector('circle[r="4.2"]')
const limitMark = (c: HTMLElement) => c.querySelector('path[stroke="#e34948"]')
const arrow = (c: HTMLElement) => c.querySelector('polygon')

describe('the accessible label', () => {
  it.each([
    ['flexion', 'The arm raised forward, side view'],
    ['abduction', 'The arm raised out to the side, front view'],
    ['scaption', 'The arm raised between the front and the side, front view'],
    ['external_rotation', 'The forearm turned outward with the elbow at the side, seen from above'],
  ] as const)('describes %s and the side it is seen from', (exercise, label) => {
    render(<ExerciseFigure exercise={exercise} />)
    expect(screen.getByRole('img', { name: label })).toBeInTheDocument()
  })

  it('adds the reached angle, the target and the limit when the scale is shown', () => {
    render(<ExerciseFigure scale exercise="flexion" angle={127.6} target={150} limit={160} />)
    expect(
      screen.getByRole('img', { name: 'The arm raised forward, side view: reached 128°, target 150°, limit 160°' }),
    ).toBeInTheDocument()
  })

  it('names only the values that are known', () => {
    render(<ExerciseFigure scale exercise="abduction" target={120} />)
    expect(screen.getByRole('img', { name: 'The arm raised out to the side, front view, target 120°' })).toBeInTheDocument()
  })

  it('leaves the numbers out without the scale', () => {
    render(<ExerciseFigure exercise="flexion" angle={127.6} target={150} limit={160} />)
    expect(screen.getByRole('img', { name: 'The arm raised forward, side view' })).toBeInTheDocument()
  })
})

describe('without the scale', () => {
  it('shows the movement with an arrow and no degree marks', () => {
    const { container } = render(<ExerciseFigure exercise="flexion" />)
    expect(arrow(container)).toBeInTheDocument()
    expect(screen.queryByText(/°/)).not.toBeInTheDocument()
    expect(reachedArc(container)).not.toBeInTheDocument()
  })

  it('draws no target ring or limit mark even when they are given', () => {
    const { container } = render(<ExerciseFigure exercise="flexion" target={150} limit={160} />)
    expect(targetRing(container)).not.toBeInTheDocument()
    expect(limitMark(container)).not.toBeInTheDocument()
  })
})

describe('with the scale', () => {
  it('labels the scale in degrees and drops the arrow', () => {
    const { container } = render(<ExerciseFigure scale exercise="abduction" angle={90} />)
    for (const label of ['0°', '90°', '180°']) expect(screen.getByText(label)).toBeInTheDocument()
    expect(arrow(container)).not.toBeInTheDocument()
  })

  it('uses a scale to 90° for external rotation', () => {
    render(<ExerciseFigure scale exercise="external_rotation" angle={40} />)
    for (const label of ['0°', '45°', '90°']) expect(screen.getByText(label)).toBeInTheDocument()
    expect(screen.queryByText('180°')).not.toBeInTheDocument()
  })

  it('fills the arc up to the reached angle', () => {
    const { container } = render(<ExerciseFigure scale exercise="abduction" angle={90} />)
    expect(reachedArc(container)).toBeInTheDocument()
    expect(arm(container)).toBe('M74.0 70.0L114.0 70.0') // level with the shoulder
  })

  it('fills nothing when no angle was measured', () => {
    const { container } = render(<ExerciseFigure scale exercise="abduction" />)
    expect(reachedArc(container)).not.toBeInTheDocument()
  })

  it('shows the target ring only when a target is set', () => {
    const without = render(<ExerciseFigure scale exercise="abduction" angle={80} />)
    expect(targetRing(without.container)).not.toBeInTheDocument()
    without.unmount()

    const { container } = render(<ExerciseFigure scale exercise="abduction" angle={80} target={90} />)
    const ring = targetRing(container)
    expect(ring).toBeInTheDocument()
    // on the scale, level with the shoulder
    expect(ring).toHaveAttribute('cx', '124.0')
    expect(ring).toHaveAttribute('cy', '70.0')
  })

  it('shows the limit mark only when a limit is set', () => {
    const without = render(<ExerciseFigure scale exercise="flexion" angle={80} target={150} />)
    expect(limitMark(without.container)).not.toBeInTheDocument()
    without.unmount()

    const { container } = render(<ExerciseFigure scale exercise="flexion" angle={80} target={150} limit={160} />)
    expect(limitMark(container)).toBeInTheDocument()
  })

  it('treats a target or limit of null as not set', () => {
    const { container } = render(<ExerciseFigure scale exercise="flexion" angle={80} target={null} limit={null} />)
    expect(targetRing(container)).not.toBeInTheDocument()
    expect(limitMark(container)).not.toBeInTheDocument()
  })

  it('leaves out a target or limit that lies outside the scale', () => {
    const past = render(<ExerciseFigure scale exercise="external_rotation" angle={40} target={120} limit={135} />)
    expect(targetRing(past.container)).not.toBeInTheDocument()
    expect(limitMark(past.container)).not.toBeInTheDocument()
    past.unmount()

    const below = render(<ExerciseFigure scale exercise="flexion" angle={40} target={-10} limit={-5} />)
    expect(targetRing(below.container)).not.toBeInTheDocument()
    expect(limitMark(below.container)).not.toBeInTheDocument()
  })

  it('keeps a target and limit at the very ends of the scale', () => {
    const { container } = render(<ExerciseFigure scale exercise="external_rotation" angle={40} target={0} limit={90} />)
    expect(targetRing(container)).toBeInTheDocument()
    expect(limitMark(container)).toBeInTheDocument()
  })
})

describe('the angle drawn', () => {
  it('stops at the end of the scale for an angle past it', () => {
    const { container } = render(<ExerciseFigure scale exercise="flexion" angle={250} />)
    expect(arm(container)).toBe('M56.0 70.0L56.0 30.0') // straight up, 180°
    const atEnd = render(<ExerciseFigure scale exercise="flexion" angle={180} />)
    expect(reachedArc(container)?.getAttribute('d')).toBe(reachedArc(atEnd.container)?.getAttribute('d'))
  })

  it('stops at 90° for external rotation', () => {
    const { container } = render(<ExerciseFigure scale exercise="external_rotation" angle={120} />)
    expect(arm(container)).toBe('M86.0 62.0L126.0 62.0')
  })

  it('stops at zero for a negative angle, with nothing reached', () => {
    const { container } = render(<ExerciseFigure scale exercise="flexion" angle={-20} />)
    expect(arm(container)).toBe('M56.0 70.0L56.0 110.0') // hanging straight down
    expect(reachedArc(container)).not.toBeInTheDocument()
  })

  it('shows a typical raise when no angle is given', () => {
    const none = render(<ExerciseFigure exercise="flexion" />)
    const typical = render(<ExerciseFigure exercise="flexion" angle={140} />)
    expect(arm(none.container)).toBe(arm(typical.container))
  })
})

describe('ScaleKey', () => {
  it('explains every mark that is on the scale', () => {
    render(<ScaleKey reached={127.6} target={150} limit={160} />)
    const rows = screen.getAllByRole('listitem')
    expect(rows.map((row) => row.textContent)).toEqual(['Reached 128°', 'Target 150°', 'Do not go past 160°'])
  })

  it('leaves out the rows for values that are not known', () => {
    render(<ScaleKey reached={90} target={null} />)
    const key = screen.getByRole('list')
    expect(within(key).getAllByRole('listitem')).toHaveLength(1)
    expect(key).toHaveTextContent('Reached 90°')
    expect(key).not.toHaveTextContent('Target')
    expect(key).not.toHaveTextContent('Do not go past')
  })

  it('is empty when nothing is known', () => {
    render(<ScaleKey />)
    expect(screen.queryAllByRole('listitem')).toHaveLength(0)
  })

  it('keeps a reached angle of zero', () => {
    render(<ScaleKey reached={0} />)
    expect(screen.getByRole('listitem')).toHaveTextContent('Reached 0°')
  })
})

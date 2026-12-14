import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentProps } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MovementCheck } from '../api/types'
import ExerciseFigure from './ExerciseFigure'
import SessionReplay from './SessionReplay'

// Three raises from 10°, to 100°, 95° and 120°: samples 1-5, 6-10 and 11-15.
const series = [10, 10, 50, 100, 50, 10, 10, 50, 95, 50, 10, 10, 50, 120, 50, 10, 10]
const checks: MovementCheck[] = [
  { check: 'trunk_lean', status: 'flagged', reps: [2] },
  { check: 'bent_elbow', status: 'ok' },
  { check: 'fast_lowering', status: 'flagged', reps: [2, 3] },
]
const names: Record<string, string> = { trunk_lean: 'Leaning the body', fast_lowering: 'Lowering too fast' }

function show(props: Partial<ComponentProps<typeof SessionReplay>> = {}) {
  return render(
    <SessionReplay exercise="abduction" series={series} counted={3} target={90} limit={110} checks={checks} checkName={(check) => names[check]} {...props} />,
  )
}

const plot = () => screen.getByRole('slider', { name: 'Shoulder angle through the recording' })
const chips = () => within(screen.getByRole('list', { name: 'Go to a repetition' })).getAllByRole('button')
const chip = (n: number) => chips()[n - 1]
const arm = (c: Element) => c.querySelector('path[stroke-width="3"]')?.getAttribute('d')
/** How the figure draws the arm at an angle. */
const armAt = (deg: number) => arm(render(<ExerciseFigure exercise="abduction" angle={deg} />).container)
/** The figure of the replay. */
const figure = () => screen.getAllByRole('img')[0]

// The page's clock for drawing, moved by hand (see useReplay.test.ts).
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

describe('the replay at the start', () => {
  it('is on the first sample: the angle, the figure and the marker on the curve', () => {
    show()
    expect(screen.getByText('10°')).toBeInTheDocument()
    expect(screen.getByText('Between repetitions')).toBeInTheDocument()
    expect(plot()).toHaveAttribute('aria-valuenow', '1')
    expect(plot()).toHaveAttribute('aria-valuetext', '10°, between repetitions')
    expect(arm(figure())).toBe(armAt(10))
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument()
  })

  it('shades the repetitions on the curve, the ones with a flagged check in amber', () => {
    show()
    const bands = Array.from(plot().querySelectorAll<HTMLElement>('[data-band]'))
    expect(bands.map((b) => [b.dataset.band, b.style.left, b.style.width, b.dataset.flagged])).toEqual([
      ['1', '6.25%', '25%', undefined],
      ['2', '37.5%', '25%', 'true'],
      ['3', '68.75%', '25%', 'true'],
    ])
    expect(screen.getByText(/The shaded stretches are the repetitions; an amber one has a movement check that needs attention\./)).toBeInTheDocument()
  })

  it('has a button for each repetition, and says which need attention', () => {
    show()
    expect(chips().map((c) => c.getAttribute('aria-label'))).toEqual(['Repetition 1', 'Repetition 2, needs attention', 'Repetition 3, needs attention'])
    expect(chips().some((c) => c.hasAttribute('aria-current'))).toBe(false)
  })
})

describe('going through the recording', () => {
  it('goes to the top of a repetition from its button, and the figure follows', async () => {
    show()
    await userEvent.click(chip(2))
    expect(screen.getByText('95°')).toBeInTheDocument()
    expect(screen.getByText('Repetition 2 of 3 · top 95°')).toBeInTheDocument()
    expect(plot()).toHaveAttribute('aria-valuenow', '9')
    expect(plot()).toHaveAttribute('aria-valuetext', '95°, repetition 2, needs attention')
    expect(arm(figure())).toBe(armAt(95))
    expect(chip(2)).toHaveAttribute('aria-current', 'true')
    expect(chip(1)).not.toHaveAttribute('aria-current')
  })

  it('says which checks need attention in the repetition it is on', async () => {
    show()
    expect(screen.queryByText('Needs attention:')).not.toBeInTheDocument()
    await userEvent.click(chip(2))
    expect(screen.getByText('Needs attention:').parentElement).toHaveTextContent('Needs attention: Leaning the body, Lowering too fast')
    await userEvent.click(chip(3))
    expect(screen.getByText('Needs attention:').parentElement).toHaveTextContent('Needs attention: Lowering too fast')
    await userEvent.click(chip(1))
    expect(screen.queryByText('Needs attention:')).not.toBeInTheDocument()
    expect(screen.getByText('Repetition 1 of 3 · top 100°')).toBeInTheDocument()
    expect(plot()).toHaveAttribute('aria-valuetext', '100°, repetition 1')
  })

  it('follows a drag along the curve', () => {
    show()
    vi.spyOn(plot(), 'getBoundingClientRect').mockReturnValue({ left: 0, width: 160 } as DOMRect)
    fireEvent.pointerDown(plot(), { clientX: 20 }) // sample 2 of 0-16
    expect(screen.getByText('50°')).toBeInTheDocument()
    expect(screen.getByText('Repetition 1 of 3 · top 100°')).toBeInTheDocument()
    fireEvent.pointerMove(plot(), { clientX: 130 })
    expect(screen.getByText('120°', { selector: 'p' })).toBeInTheDocument() // the scale has a 120° too
    expect(arm(figure())).toBe(armAt(120))
    expect(chip(3)).toHaveAttribute('aria-current', 'true')
  })

  it('moves sample by sample with the arrow keys', async () => {
    show()
    await userEvent.tab() // the figure is a picture: the curve is first
    expect(plot()).toHaveFocus()
    await userEvent.keyboard('{ArrowRight}{ArrowRight}')
    expect(plot()).toHaveAttribute('aria-valuenow', '3')
    expect(screen.getByText('50°')).toBeInTheDocument()
    await userEvent.keyboard('{End}')
    expect(plot()).toHaveAttribute('aria-valuenow', '17')
  })
})

describe('playing', () => {
  it('plays the recording at its own speed, and stops at the end', async () => {
    show()
    await userEvent.click(screen.getByRole('button', { name: 'Play' }))
    expect(screen.getByRole('button', { name: 'Pause' })).toBeInTheDocument()
    frame(0)
    frame(200) // three samples on, at 15 a second
    expect(plot()).toHaveAttribute('aria-valuenow', '4')
    expect(screen.getByText('100°')).toBeInTheDocument()
    expect(arm(figure())).toBe(armAt(100))

    frame(1000)
    frame(1200)
    expect(plot()).toHaveAttribute('aria-valuenow', '17')
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument()
  })

  it('pauses, and goes on from where it was', async () => {
    show()
    await userEvent.click(screen.getByRole('button', { name: 'Play' }))
    frame(0)
    frame(200)
    await userEvent.click(screen.getByRole('button', { name: 'Pause' }))
    frame(5000)
    expect(plot()).toHaveAttribute('aria-valuenow', '4')
    await userEvent.click(screen.getByRole('button', { name: 'Play' }))
    frame(6000)
    frame(6200)
    expect(plot()).toHaveAttribute('aria-valuenow', '7')
  })

  it('pauses when a repetition is chosen', async () => {
    show()
    await userEvent.click(screen.getByRole('button', { name: 'Play' }))
    frame(0)
    await userEvent.click(chip(3))
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument()
    expect(plot()).toHaveAttribute('aria-valuenow', '14')
  })
})

describe('without repetitions to mark', () => {
  it('replays the curve alone when the repetitions cannot be placed on it', async () => {
    show({ counted: 7 })
    expect(screen.queryByRole('list', { name: 'Go to a repetition' })).not.toBeInTheDocument()
    expect(plot().querySelector('[data-band]')).toBeNull()
    expect(screen.getByText('Drag along the curve, or press Play, and the figure follows.')).toBeInTheDocument()
    await userEvent.tab()
    await userEvent.keyboard('{ArrowRight}{ArrowRight}{ArrowRight}')
    expect(screen.getByText('100°')).toBeInTheDocument()
    expect(screen.getByText('Between repetitions')).toBeInTheDocument()
  })

  it('says nothing about amber when no check was flagged', () => {
    show({ checks: [{ check: 'trunk_lean', status: 'ok' }] })
    expect(screen.getByText(/The shaded stretches are the repetitions\.$/)).toBeInTheDocument()
    expect(plot().querySelector('[data-flagged]')).toBeNull()
    expect(chips().map((c) => c.getAttribute('aria-label'))).toEqual(['Repetition 1', 'Repetition 2', 'Repetition 3'])
  })

  it('works without a plan', () => {
    show({ target: undefined, limit: undefined })
    expect(chips()).toHaveLength(3)
    expect(screen.queryByText(/^Target/)).not.toBeInTheDocument()
  })
})

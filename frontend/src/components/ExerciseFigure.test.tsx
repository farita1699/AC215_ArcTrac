import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentProps } from 'react'
import { describe, expect, it, vi } from 'vitest'
import ExerciseFigure, { ScaleKey } from './ExerciseFigure'

// The figure is a drawing with no text of its own beyond the degree labels, so
// its marks are found by how they are drawn.
const arm = (c: HTMLElement) => c.querySelector('path[stroke-width="3"]')?.getAttribute('d')
const reachedArc = (c: HTMLElement) => c.querySelector('path[stroke-width="4.5"]')
const targetRing = (c: HTMLElement) => c.querySelector('circle[r="4.2"]')
const limitMark = (c: HTMLElement) => c.querySelector('path[stroke="var(--critical)"]')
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

  it('draws the arm part of the way from rest when it is shown moving', () => {
    const at = (travel: number) => arm(render(<ExerciseFigure exercise="flexion" angle={140} travel={travel} />).container)
    expect(at(1)).toBe(arm(render(<ExerciseFigure exercise="flexion" angle={140} />).container))
    expect(at(0)).toBe('M56.0 70.0L56.0 110.0') // hanging straight down
    expect(at(0.5)).toBe(arm(render(<ExerciseFigure exercise="flexion" angle={70} />).container))
    // Outside the range it stays at the ends.
    expect(at(-1)).toBe(at(0))
    expect(at(3)).toBe(at(1))
  })

  it('starts the movement from where the resting arm is drawn', () => {
    // Seen from the front the resting arm hangs a little away from the body.
    const { container } = render(<ExerciseFigure exercise="abduction" angle={90} travel={0} />)
    const resting = render(<ExerciseFigure exercise="abduction" angle={8} />)
    expect(arm(container)).toBe(arm(resting.container))
  })

  it('shows a typical raise when no angle is given', () => {
    const none = render(<ExerciseFigure exercise="flexion" />)
    const typical = render(<ExerciseFigure exercise="flexion" angle={140} />)
    expect(arm(none.container)).toBe(arm(typical.container))
  })
})

describe('setting the target on the scale', () => {
  // The front view shows x 15 to 165 and y 0 to 160 of its own coordinates, with
  // the shoulder at (74, 70) and the scale 50 away from it. Laid out at exactly
  // that size and at the corner of the screen, a screen point is a drawing point less 15 across.
  const SHOULDER = { x: 74 - 15, y: 70 }
  /** The screen point at this angle on the scale. */
  const onScale = (deg: number, r = 50) => {
    const a = (deg * Math.PI) / 180
    return { clientX: SHOULDER.x + r * Math.sin(a), clientY: SHOULDER.y + r * Math.cos(a) }
  }

  function show(props: Partial<ComponentProps<typeof ExerciseFigure>> = {}) {
    const onTarget = vi.fn<(deg: number) => void>()
    const onLimit = vi.fn<(deg: number) => void>()
    const view = render(<ExerciseFigure exercise="abduction" scale target={90} limit={120} onTarget={onTarget} onLimit={onLimit} {...props} />)
    const drawing = view.container.querySelector('svg') as SVGSVGElement
    drawing.getBoundingClientRect = () => ({ left: 0, top: 0, width: 150, height: 160 }) as DOMRect
    return { ...view, drawing, onTarget, onLimit }
  }
  const targetHandle = () => screen.getByRole('slider', { name: 'Target on the scale' })
  const limitHandle = () => screen.getByRole('slider', { name: 'Limit on the scale' })
  const track = (c: HTMLElement) => c.querySelector('[data-scale-track]') as SVGPathElement

  it('turns the ring and the limit mark into sliders, in a group that says what to do', () => {
    const { drawing } = show()
    expect(drawing).toHaveAttribute('role', 'group')
    expect(drawing).toHaveAttribute('aria-label', 'Set the target on the scale: the arm raised out to the side, front view, target 90°, limit 120°')
    expect(targetHandle()).toHaveAttribute('aria-valuenow', '90')
    expect(targetHandle()).toHaveAttribute('aria-valuetext', '90 degrees')
    expect(limitHandle()).toHaveAttribute('aria-valuenow', '120')
    expect(targetHandle()).toHaveAttribute('tabindex', '0')
  })

  it('keeps the target at or under the limit, and the limit at or over the target', () => {
    show()
    expect(targetHandle()).toHaveAttribute('aria-valuemin', '5')
    expect(targetHandle()).toHaveAttribute('aria-valuemax', '120')
    expect(limitHandle()).toHaveAttribute('aria-valuemin', '90')
    expect(limitHandle()).toHaveAttribute('aria-valuemax', '180')
  })

  it('is a plain picture, with nothing to drag, when no one is listening', () => {
    const { container } = render(<ExerciseFigure exercise="abduction" scale target={90} limit={120} />)
    expect(screen.getByRole('img')).toBeInTheDocument()
    expect(screen.queryByRole('slider')).not.toBeInTheDocument()
    expect(track(container)).toBeNull()
    expect(targetRing(container)).not.toBeNull()
  })

  it('needs the scale to be shown', () => {
    render(<ExerciseFigure exercise="abduction" target={90} onTarget={vi.fn()} />)
    expect(screen.getByRole('img')).toBeInTheDocument()
    expect(screen.queryByRole('slider')).not.toBeInTheDocument()
  })

  it('drags the target along the scale, in steps of five degrees', () => {
    const { drawing, onTarget, onLimit } = show()
    fireEvent.pointerDown(targetHandle(), onScale(90))
    expect(onTarget).toHaveBeenLastCalledWith(90)
    fireEvent.pointerMove(drawing, onScale(47))
    expect(onTarget).toHaveBeenLastCalledWith(45)
    fireEvent.pointerMove(drawing, onScale(62, 90)) // how far out the pointer is does not matter
    expect(onTarget).toHaveBeenLastCalledWith(60)
    expect(onLimit).not.toHaveBeenCalled()
  })

  it('stops the target at the limit and at the smallest target there is', () => {
    const { drawing, onTarget } = show()
    fireEvent.pointerDown(targetHandle(), onScale(90))
    fireEvent.pointerMove(drawing, onScale(160))
    expect(onTarget).toHaveBeenLastCalledWith(120)
    fireEvent.pointerMove(drawing, onScale(1))
    expect(onTarget).toHaveBeenLastCalledWith(5)
  })

  it('lets the target go to the end of the scale when there is no limit', () => {
    const { drawing, onTarget } = show({ limit: null })
    expect(screen.queryByRole('slider', { name: 'Limit on the scale' })).not.toBeInTheDocument()
    fireEvent.pointerDown(targetHandle(), onScale(90))
    fireEvent.pointerMove(drawing, onScale(179))
    expect(onTarget).toHaveBeenLastCalledWith(180)
  })

  it('drags the limit, which stops at the target', () => {
    const { drawing, onTarget, onLimit } = show()
    fireEvent.pointerDown(limitHandle(), onScale(120))
    fireEvent.pointerMove(drawing, onScale(151))
    expect(onLimit).toHaveBeenLastCalledWith(150)
    fireEvent.pointerMove(drawing, onScale(40))
    expect(onLimit).toHaveBeenLastCalledWith(90)
    expect(onTarget).not.toHaveBeenCalled()
  })

  it('stops following once the pointer is let go, or the drag is cancelled', () => {
    const { drawing, onTarget } = show()
    fireEvent.pointerMove(drawing, onScale(30)) // nothing is held yet
    expect(onTarget).not.toHaveBeenCalled()

    fireEvent.pointerDown(targetHandle(), onScale(90))
    fireEvent.pointerUp(drawing)
    onTarget.mockClear()
    fireEvent.pointerMove(drawing, onScale(30))
    expect(onTarget).not.toHaveBeenCalled()

    fireEvent.pointerDown(targetHandle(), onScale(90))
    fireEvent.pointerCancel(drawing)
    onTarget.mockClear()
    fireEvent.pointerMove(drawing, onScale(30))
    expect(onTarget).not.toHaveBeenCalled()
  })

  it('keeps hold of the pointer while it is down, where the browser can', () => {
    const { drawing } = show()
    const capture = vi.fn()
    Object.assign(drawing, { setPointerCapture: capture })
    fireEvent.pointerDown(targetHandle(), { ...onScale(90), pointerId: 7 })
    expect(capture).toHaveBeenCalledWith(7)
  })

  it('places a target where the scale is clicked, before there is one', () => {
    const { container, onTarget } = show({ target: null, limit: null })
    expect(screen.queryByRole('slider')).not.toBeInTheDocument()
    fireEvent.pointerDown(track(container), onScale(88))
    expect(onTarget).toHaveBeenCalledWith(90)
  })

  it('moves the target by one degree with the arrow keys, off the steps of a drag', async () => {
    const { onTarget } = show({ target: 92 })
    const user = userEvent.setup()
    targetHandle().focus()
    await user.keyboard('{ArrowUp}')
    expect(onTarget).toHaveBeenLastCalledWith(93)
    await user.keyboard('{ArrowLeft}')
    expect(onTarget).toHaveBeenLastCalledWith(91)
    await user.keyboard('{PageUp}')
    expect(onTarget).toHaveBeenLastCalledWith(102)
    await user.keyboard('{End}')
    expect(onTarget).toHaveBeenLastCalledWith(120)
    await user.keyboard('{Home}')
    expect(onTarget).toHaveBeenLastCalledWith(5)
  })

  it('moves the limit with the keys too, and ignores keys that are not for moving', async () => {
    const { onTarget, onLimit } = show()
    const user = userEvent.setup()
    limitHandle().focus()
    await user.keyboard('{ArrowDown}')
    expect(onLimit).toHaveBeenLastCalledWith(119)
    await user.keyboard('{Home}')
    expect(onLimit).toHaveBeenLastCalledWith(90)
    onLimit.mockClear()
    await user.keyboard('x')
    expect(onLimit).not.toHaveBeenCalled()
    expect(onTarget).not.toHaveBeenCalled()
  })

  it('shows the limit as a plain mark when only the target can be set', () => {
    const { container } = show({ onLimit: undefined })
    expect(screen.queryByRole('slider', { name: 'Limit on the scale' })).not.toBeInTheDocument()
    expect(limitMark(container)).not.toBeNull()
    expect(targetHandle()).toHaveAttribute('aria-valuemax', '120')
  })

  it('leaves a limit beyond the scale out, and the target free up to the end', () => {
    show({ limit: 200 })
    expect(screen.queryByRole('slider', { name: 'Limit on the scale' })).not.toBeInTheDocument()
    expect(targetHandle()).toHaveAttribute('aria-valuemax', '180')
  })

  it('lets the limit of a plan without a target go down to the smallest target', () => {
    show({ target: null })
    expect(limitHandle()).toHaveAttribute('aria-valuemin', '5')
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

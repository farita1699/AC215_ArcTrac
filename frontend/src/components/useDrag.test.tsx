import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { keepInside, useDrag } from './useDrag'

const box = (left: number, top: number, width: number, height: number) => ({ left, top, right: left + width, bottom: top + height })
const rect = (left: number, top: number, width: number, height: number) => ({ ...box(left, top, width, height), width, height, x: left, y: top }) as DOMRect

describe('keeping a box inside its room', () => {
  const room = box(0, 0, 1000, 600)
  const home = box(700, 100, 200, 300)

  it('leaves alone an offset that keeps it inside', () => {
    expect(keepInside({ x: -50, y: 20 }, home, room)).toEqual({ x: -50, y: 20 })
  })

  it('stops it at every edge', () => {
    expect(keepInside({ x: 500, y: 0 }, home, room).x).toBe(100)
    expect(keepInside({ x: -900, y: 0 }, home, room).x).toBe(-700)
    expect(keepInside({ x: 0, y: -500 }, home, room).y).toBe(-100)
    expect(keepInside({ x: 0, y: 500 }, home, room).y).toBe(200)
  })

  it('keeps the top left corner of a box larger than the room in it', () => {
    expect(keepInside({ x: 40, y: 40 }, box(10, 10, 2000, 900), room)).toEqual({ x: -10, y: -10 })
  })
})

/** A thing of 200 by 300 at (700, 100) in a room of 1000 by 600, as jsdom lays nothing out. */
function Floating() {
  const { ref, offset, grip, onKeyDown, dragging } = useDrag<HTMLDivElement>()
  return (
    <div data-testid="room">
      <div ref={ref} data-testid="thing" data-dragging={dragging} data-x={offset.x} data-y={offset.y}>
        <div data-testid="handle" {...grip}>
          <button onKeyDown={onKeyDown}>Move</button>
          <button data-no-drag="">Fold</button>
        </div>
      </div>
    </div>
  )
}

const room = () => screen.getByTestId('room')
const thing = () => screen.getByTestId('thing')
const handle = () => screen.getByTestId('handle')
const at = () => [Number(thing().dataset.x), Number(thing().dataset.y)]

function show(width = 1000) {
  render(<Floating />)
  room().getBoundingClientRect = () => rect(0, 0, width, 600)
  thing().getBoundingClientRect = () => rect(700 + at()[0], 100 + at()[1], 200, 300)
}

const down = (x: number, y: number, init: PointerEventInit = {}) => fireEvent.pointerDown(handle(), { pointerId: 1, button: 0, clientX: x, clientY: y, ...init })
const moveTo = (x: number, y: number, pointerId = 1) => fireEvent.pointerMove(handle(), { pointerId, clientX: x, clientY: y })

describe('dragging', () => {
  it('moves the thing with the pointer, from press to release', () => {
    show()
    expect(at()).toEqual([0, 0])
    down(750, 110)
    expect(thing()).toHaveAttribute('data-dragging', 'true')
    moveTo(800, 90)
    expect(at()).toEqual([50, -20])
    moveTo(700, 150)
    expect(at()).toEqual([-50, 40])

    fireEvent.pointerUp(handle(), { pointerId: 1 })
    expect(thing()).toHaveAttribute('data-dragging', 'false')
    moveTo(100, 100)
    expect(at()).toEqual([-50, 40])
  })

  it('goes on from where the last drag left it', () => {
    show()
    down(750, 110)
    moveTo(700, 110)
    fireEvent.pointerUp(handle(), { pointerId: 1 })
    down(700, 110)
    moveTo(690, 120)
    expect(at()).toEqual([-60, 10])
  })

  it('stops at the edges of the room', () => {
    show()
    down(750, 110)
    moveTo(5000, 5000)
    expect(at()).toEqual([100, 200])
    moveTo(-5000, -5000)
    expect(at()).toEqual([-700, -100])
  })

  it('holds on to the pointer where the browser can, so a fast one does not get away', () => {
    show()
    const capture = vi.fn()
    handle().setPointerCapture = capture
    down(750, 110, { pointerId: 7 })
    expect(capture).toHaveBeenCalledWith(7)
  })

  it('follows only the pointer that pressed, and ends when that one is cancelled', () => {
    show()
    moveTo(900, 300) // nothing pressed yet
    expect(at()).toEqual([0, 0])
    down(750, 110)
    moveTo(900, 300, 2)
    expect(at()).toEqual([0, 0])
    fireEvent.pointerUp(handle(), { pointerId: 2 })
    expect(thing()).toHaveAttribute('data-dragging', 'true')
    fireEvent.pointerCancel(handle(), { pointerId: 1 })
    expect(thing()).toHaveAttribute('data-dragging', 'false')
  })

  it('does not start from a control marked as not for dragging, or from another mouse button', () => {
    show()
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Fold' }), { pointerId: 1, button: 0, clientX: 750, clientY: 110 })
    expect(thing()).toHaveAttribute('data-dragging', 'false')
    down(750, 110, { button: 2 })
    expect(thing()).toHaveAttribute('data-dragging', 'false')
  })
})

describe('moving with the keyboard', () => {
  const key = (name: string, init: KeyboardEventInit = {}) => fireEvent.keyDown(screen.getByRole('button', { name: 'Move' }), { key: name, ...init })

  it('takes a step for every arrow key, and a larger one with Shift', () => {
    show()
    key('ArrowLeft')
    expect(at()).toEqual([-16, 0])
    key('ArrowDown')
    expect(at()).toEqual([-16, 16])
    key('ArrowRight')
    key('ArrowUp')
    expect(at()).toEqual([0, 0])
    key('ArrowLeft', { shiftKey: true })
    expect(at()).toEqual([-64, 0])
  })

  it('stops at the edges, and leaves other keys to the page', () => {
    show()
    for (let i = 0; i < 10; i++) key('ArrowRight')
    expect(at()).toEqual([100, 0])
    expect(key('ArrowRight')).toBe(false) // taken: the page does not scroll
    expect(key('Enter')).toBe(true)
    expect(at()).toEqual([100, 0])
  })
})

describe('a window that changes size', () => {
  it('brings the thing back in', () => {
    show()
    down(750, 110)
    moveTo(850, 110)
    fireEvent.pointerUp(handle(), { pointerId: 1 })
    expect(at()).toEqual([100, 0])

    room().getBoundingClientRect = () => rect(0, 0, 800, 600)
    fireEvent(window, new Event('resize'))
    expect(at()).toEqual([-100, 0])
  })

  it('is nothing to a thing that is not on the page', () => {
    function Nowhere() {
      useDrag<HTMLDivElement>()
      return null
    }
    render(<Nowhere />)
    expect(() => fireEvent(window, new Event('resize'))).not.toThrow()
  })
})

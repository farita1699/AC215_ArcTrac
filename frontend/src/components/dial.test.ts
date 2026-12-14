import { describe, expect, it } from 'vitest'
import { DRAG_STEP, keyMove, pointerAngle, settle } from './dial'

// A drawing whose own coordinates run from (10, 0) to (110, 100), with the joint in its middle.
const VIEW_BOX = '10 0 100 100'
const JOINT = [60, 50] as const
const onScreen = { left: 200, top: 100, width: 100, height: 100 }
const angle = (clientX: number, clientY: number, box = onScreen) => pointerAngle(box, VIEW_BOX, JOINT, clientX, clientY)

describe('the angle a pointer stands for', () => {
  it('is measured at the joint, from straight down toward the raised side', () => {
    expect(angle(250, 190)).toBeCloseTo(0) // under the joint
    expect(angle(290, 150)).toBeCloseTo(90) // level with it
    expect(angle(250.0001, 110)).toBeCloseTo(180, 2) // over it
    expect(angle(280, 180)).toBeCloseTo(45)
  })

  it('does not depend on how far from the joint the pointer is', () => {
    expect(angle(255, 145)).toBeCloseTo(angle(295, 105))
  })

  it('follows a drawing that is shown larger', () => {
    const doubled = { left: 0, top: 0, width: 200, height: 200 }
    expect(angle(160, 160, doubled)).toBeCloseTo(45)
  })

  it('allows for the bands beside a drawing that does not fill its box', () => {
    // A box twice as wide as the drawing: the drawing sits in the middle of it.
    const wide = { left: 0, top: 0, width: 200, height: 100 }
    expect(angle(130, 80, wide)).toBeCloseTo(45)
  })

  it('counts a point on the far side of the body as the nearer end of the scale', () => {
    expect(angle(240, 190)).toBe(0) // just past the bottom
    expect(angle(240, 110)).toBe(180) // just past the top
  })

  it('still answers for a drawing that is not laid out yet', () => {
    expect(Number.isFinite(angle(0, 0, { left: 0, top: 0, width: 0, height: 0 }))).toBe(true)
  })
})

describe('a dragged angle', () => {
  it('lands on the nearest step', () => {
    expect(DRAG_STEP).toBe(5)
    expect(settle(92.4, 5, 180)).toBe(90)
    expect(settle(92.6, 5, 180)).toBe(95)
  })

  it('stays inside what is allowed', () => {
    expect(settle(2, 5, 180)).toBe(5)
    expect(settle(178, 5, 120)).toBe(120)
    expect(settle(118, 5, 117)).toBe(117) // the limit itself need not be on a step
  })

  it('can use another step', () => {
    expect(settle(92.4, 5, 180, 1)).toBe(92)
  })
})

describe('moving with the keys', () => {
  it('goes by one degree with the arrows and by ten with the page keys', () => {
    expect(keyMove('ArrowUp', 90, 5, 180)).toBe(91)
    expect(keyMove('ArrowRight', 90, 5, 180)).toBe(91)
    expect(keyMove('ArrowDown', 90, 5, 180)).toBe(89)
    expect(keyMove('ArrowLeft', 90, 5, 180)).toBe(89)
    expect(keyMove('PageUp', 90, 5, 180)).toBe(100)
    expect(keyMove('PageDown', 90, 5, 180)).toBe(80)
  })

  it('goes to either end with Home and End', () => {
    expect(keyMove('Home', 90, 5, 120)).toBe(5)
    expect(keyMove('End', 90, 5, 120)).toBe(120)
  })

  it('stops at the ends', () => {
    expect(keyMove('PageUp', 115, 5, 120)).toBe(120)
    expect(keyMove('ArrowDown', 5, 5, 120)).toBe(5)
  })

  it('leaves every other key alone', () => {
    expect(keyMove('Tab', 90, 5, 180)).toBeNull()
    expect(keyMove('a', 90, 5, 180)).toBeNull()
  })
})

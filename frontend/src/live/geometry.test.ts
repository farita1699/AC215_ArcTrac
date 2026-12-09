import { describe, expect, it } from 'vitest'
import { makePose } from '../test/pose'
import { JOINTS, NOSE, angleBetween, earGap, elbowBend, elevation, expectedTurn, isVisible, otherSide, rotate, shoulderRatio, trunkTilt, turnOf, viewOf } from './geometry'

describe('angleBetween', () => {
  it('measures the angle between two vectors in degrees', () => {
    expect(angleBetween([1, 0], [0, 1])).toBeCloseTo(90)
    expect(angleBetween([1, 0], [1, 1])).toBeCloseTo(45)
    expect(angleBetween([2, 0], [5, 0])).toBeCloseTo(0)
    expect(angleBetween([1, 0], [-3, 0])).toBeCloseTo(180)
  })

  it('has no answer for a vector without length', () => {
    expect(angleBetween([0, 0], [1, 0])).toBeNull()
    expect(angleBetween([1, 0], [0, 0])).toBeNull()
  })
})

describe('rotate', () => {
  it('turns a vector clockwise on a screen whose y axis points down', () => {
    const [x, y] = rotate([0, 1], 90)
    expect(x).toBeCloseTo(-1)
    expect(y).toBeCloseTo(0)
  })

  it('lands the trunk on the arm when turned by the elevation in the direction of turnOf', () => {
    for (const side of ['left', 'right'] as const) {
      const pose = makePose({ [side]: 70 })
      const j = JOINTS[side]
      const trunk: [number, number] = [pose[j.hip].x - pose[j.shoulder].x, pose[j.hip].y - pose[j.shoulder].y]
      const arm: [number, number] = [pose[j.elbow].x - pose[j.shoulder].x, pose[j.elbow].y - pose[j.shoulder].y]
      expect(angleBetween(rotate(trunk, turnOf(pose, side) * 70), arm)).toBeCloseTo(0, 3)
    }
  })
})

describe('elevation', () => {
  it('is the angle at the shoulder between the trunk and the upper arm', () => {
    for (const angle of [0.5, 10, 45, 90, 135, 175]) {
      expect(elevation(makePose({ left: angle }), 'left')).toBeCloseTo(angle, 4)
      expect(elevation(makePose({ right: angle }), 'right')).toBeCloseTo(angle, 4)
      expect(elevation(makePose({ view: 'side', left: angle }), 'left')).toBeCloseTo(angle, 4)
    }
  })

  it('measures each arm on its own', () => {
    const pose = makePose({ left: 120, right: 15 })
    expect(elevation(pose, 'left')).toBeCloseTo(120, 4)
    expect(elevation(pose, 'right')).toBeCloseTo(15, 4)
  })

  it('has no answer while the shoulder, elbow or hip is hidden', () => {
    const pose = makePose({ left: 60, hidden: ['left'] })
    expect(elevation(pose, 'left')).toBeNull()
    expect(elevation(pose, 'right')).not.toBeNull()
    expect(isVisible(pose, [JOINTS.left.shoulder, JOINTS.left.elbow])).toBe(false)
    expect(isVisible(pose, [JOINTS.left.shoulder, JOINTS.left.hip])).toBe(true)
  })
})

describe('the camera view', () => {
  it('is read from shoulder width against torso height', () => {
    expect(shoulderRatio(makePose())).toBeCloseTo(0.7)
    expect(viewOf(shoulderRatio(makePose()))).toBe('front')
    expect(viewOf(shoulderRatio(makePose({ view: 'side' })))).toBe('side')
    expect(viewOf(shoulderRatio(makePose({ turn: 0.5 })))).toBe('oblique')
  })

  it('uses the same boundaries as the CV service', () => {
    expect(viewOf(0.5)).toBe('front')
    expect(viewOf(0.49)).toBe('oblique')
    expect(viewOf(0.26)).toBe('oblique')
    expect(viewOf(0.25)).toBe('side')
  })

  it('is unknown for a pose with no torso height', () => {
    const flat = makePose().map((p) => ({ ...p, y: 300 }))
    expect(shoulderRatio(flat)).toBeNull()
    expect(viewOf(null)).toBe('unknown')
  })
})

describe('which way the arm turns on screen', () => {
  it('is opposite for the two arms of a person facing the camera', () => {
    expect(turnOf(makePose({ left: 80 }), 'left')).toBe(-1)
    expect(turnOf(makePose({ right: 80 }), 'right')).toBe(1)
  })

  it('cannot be told while the arm lies along the trunk', () => {
    expect(turnOf(makePose({ left: 0 }), 'left')).toBe(0)
  })

  it('is expected away from the other shoulder when facing the camera', () => {
    const pose = makePose()
    expect(expectedTurn(pose, 'left', 'front')).toBe(turnOf(makePose({ left: 80 }), 'left'))
    expect(expectedTurn(pose, 'right', 'front')).toBe(turnOf(makePose({ right: 80 }), 'right'))
    expect(expectedTurn(pose, 'right', 'oblique')).toBe(1)
  })

  it('is expected forward, toward the nose, when side-on', () => {
    const facingRight = makePose({ view: 'side' })
    expect(expectedTurn(facingRight, 'left', 'side')).toBe(turnOf(makePose({ view: 'side', left: 80 }), 'left'))
    const facingLeft = facingRight.map((p, i) => (i === NOSE ? { ...p, x: 600 } : p))
    expect(expectedTurn(facingLeft, 'left', 'side')).toBe(1)
  })
})

it('names the other side', () => {
  expect(otherSide('left')).toBe('right')
  expect(otherSide('right')).toBe('left')
})

describe('how the movement is done', () => {
  it('measures the tilt of the trunk from upright, to either side', () => {
    const upright = makePose()
    // The hips are a little narrower than the shoulders, so each side's line leans out slightly.
    expect(trunkTilt(upright, 'left')!).toBeCloseTo(-trunkTilt(upright, 'right')!, 6)
    expect(Math.abs(trunkTilt(upright, 'left')!)).toBeLessThan(7)
    const leaning = makePose({ lean: 70 })
    expect(trunkTilt(leaning, 'left')! - trunkTilt(upright, 'left')!).toBeCloseTo(18.5, 0)
    expect(trunkTilt(makePose({ lean: -70 }), 'left')!).toBeLessThan(-10)
  })

  it('has no trunk tilt without the shoulder or the hip', () => {
    const pose = makePose()
    pose[JOINTS.left.hip] = { ...pose[JOINTS.left.hip], visibility: 0.2 }
    expect(trunkTilt(pose, 'left')).toBeNull()
    expect(trunkTilt(pose, 'right')).not.toBeNull()
  })

  it('measures how far the shoulder sits below the ear', () => {
    expect(earGap(makePose(), 'right')).toBeCloseTo(70, 6)
    expect(earGap(makePose({ shrug: { right: 0.4 } }), 'right')).toBeCloseTo(42, 6)
    expect(earGap(makePose({ shrug: { right: 0.4 } }), 'left')).toBeCloseTo(70, 6)
    expect(earGap(makePose({ noEars: true }), 'right')).toBeNull()
  })

  it('measures the bend of the elbow, zero for a straight arm', () => {
    expect(elbowBend(makePose({ right: 90 }), 'right')).toBeCloseTo(0, 4)
    expect(elbowBend(makePose({ right: 90, bend: { right: 60 } }), 'right')).toBeCloseTo(60, 4)
    expect(elbowBend(makePose({ left: 45, bend: { left: 25 } }), 'left')).toBeCloseTo(25, 4)
    expect(elbowBend(makePose({ hidden: ['right'] }), 'right')).toBeNull()
  })

  it('has no elbow bend for a pose whose wrist is on the elbow', () => {
    const pose = makePose()
    pose[JOINTS.right.wrist] = { ...pose[JOINTS.right.elbow] }
    expect(elbowBend(pose, 'right')).toBeNull()
  })
})

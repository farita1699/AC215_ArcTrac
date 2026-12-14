import { describe, expect, it } from 'vitest'
import type { Exercise } from '../../api/types'
import { armBone, elbow as elbowAt, fingertip, LEVELS, type SideSign, type Vec3 } from './body'
import { MOTION, apply, poseIndex, posture, repetitionAngle, REPETITION, scaleFor, sub, type BonePose } from './pose'

const place = ({ R, from, to }: BonePose, p: Vec3): Vec3 => {
  const v = apply(R, sub(p, from))
  return [to[0] + v[0], to[1] + v[1], to[2] + v[2]]
}

/** The fingertips (and the elbow) of the moving arm, at `degrees` of an exercise. */
function arm(exercise: Exercise, degrees: number, side: SideSign = -1) {
  const poses = posture(exercise, degrees, side)
  const other: SideSign = side === -1 ? 1 : -1
  const full = (bone: number) => poses[poseIndex(bone, LEVELS)]
  return {
    tip: place(full(armBone(side) + 2), fingertip(side)),
    elbow: place(full(armBone(side) + 1), elbowAt(side)),
    other: place(full(armBone(other) + 2), fingertip(other)),
  }
}

describe('the moving arm', () => {
  it('hangs at the side at 0°', () => {
    const { tip } = arm('flexion', 0)
    expect(tip[1]).toBeLessThan(0.75)
    expect(Math.abs(tip[2])).toBeLessThan(0.02)
  })

  it('comes forward to shoulder height at 90° of flexion, and overhead at 180°', () => {
    const { tip } = arm('flexion', 90)
    expect(tip[1]).toBeCloseTo(1.43, 1)
    expect(tip[2]).toBeGreaterThan(0.65)
    expect(arm('flexion', 180).tip[1]).toBeGreaterThan(2.1)
  })

  it('goes out to the side at 90° of abduction, the right arm to -x and the left to +x', () => {
    const right = arm('abduction', 90, -1).tip
    expect(right[0]).toBeLessThan(-0.85)
    expect(Math.abs(right[2])).toBeLessThan(0.02)
    expect(arm('abduction', 90, 1).tip[0]).toBeGreaterThan(0.85)
  })

  it('rises between the front and the side in scaption', () => {
    const { tip } = arm('scaption', 90)
    expect(tip[0]).toBeLessThan(-0.6)
    expect(tip[2]).toBeGreaterThan(0.35)
  })

  it('turns the bent forearm outward in external rotation, the elbow staying at the side', () => {
    const start = arm('external_rotation', 0)
    expect(start.tip[2]).toBeGreaterThan(0.35) // forearm pointing forward
    expect(start.tip[1]).toBeCloseTo(start.elbow[1], 1) // and level
    const turned = arm('external_rotation', 90)
    expect(turned.tip[0]).toBeLessThan(-0.5) // now pointing out to the right
    expect(turned.elbow).toEqual(start.elbow)
  })

  it('leaves the other arm hanging', () => {
    const { other } = arm('abduction', 150)
    expect(other[1]).toBeLessThan(0.75)
  })
})

describe('the degree scale', () => {
  it.each(['flexion', 'abduction', 'scaption'] as Exercise[])('lies along the arm in %s', (exercise) => {
    const degrees = 70
    const s = scaleFor(exercise, degrees, -1)
    const a = (degrees * Math.PI) / 180
    const dir = s.zero.map((z, i) => z * Math.cos(a) + s.quarter[i] * Math.sin(a))
    const along = sub(arm(exercise, degrees).tip, s.centre)
    const length = Math.hypot(...along)
    along.forEach((v, i) => expect(v / length).toBeCloseTo(dir[i], 1))
  })

  it('lies along the forearm in external rotation', () => {
    const s = scaleFor('external_rotation', 40, -1)
    const a = (40 * Math.PI) / 180
    const dir = s.zero.map((z, i) => z * Math.cos(a) + s.quarter[i] * Math.sin(a))
    const { tip, elbow } = arm('external_rotation', 40)
    const along = sub(tip, elbow)
    const length = Math.hypot(...along)
    along.forEach((v, i) => expect(v / length).toBeCloseTo(dir[i], 1))
  })
})

describe('skin near the shoulder', () => {
  it('follows the arm part of the way, so it stretches rather than hinges', () => {
    const poses = posture('abduction', 120, -1)
    const point: Vec3 = [-0.17, 1.38, 0.05]
    const none = place(poses[poseIndex(armBone(-1), 0)], point)
    const half = place(poses[poseIndex(armBone(-1), LEVELS / 2)], point)
    const all = place(poses[poseIndex(armBone(-1), LEVELS)], point)
    expect(none).toEqual(point)
    expect(Math.hypot(...sub(half, none))).toBeGreaterThan(0.01)
    expect(Math.hypot(...sub(half, none))).toBeLessThan(Math.hypot(...sub(all, none)))
  })
})

describe('a repetition', () => {
  it('rests, rises to the target, holds and comes back', () => {
    const angles = Array.from({ length: 200 }, (_, i) => repetitionAngle((i / 200) * REPETITION, 120))
    expect(angles[0]).toBe(0)
    expect(Math.max(...angles)).toBe(120)
    expect(Math.min(...angles)).toBe(0)
    expect(repetitionAngle(REPETITION * 0.5, 120)).toBe(120)
    expect(repetitionAngle(REPETITION * 1.5, 120)).toBe(120) // and again
  })

  it('has a target for every exercise within its scale', () => {
    for (const info of Object.values(MOTION)) expect(info.target).toBeLessThanOrEqual(info.max)
  })
})

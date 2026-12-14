import { describe, expect, it } from 'vitest'
import { BONE, BONE_COUNT, HEIGHT, makeBody } from './body'

const body = makeBody()
const points = Array.from({ length: body.count }, (_, i) => ({
  x: body.rest[i * 3],
  y: body.rest[i * 3 + 1],
  z: body.rest[i * 3 + 2],
  bone: body.bone[i],
}))

describe('the point figure', () => {
  it('has a few thousand points, made once and shared', () => {
    expect(body.count).toBeGreaterThan(6000)
    expect(body.count).toBeLessThan(13000)
    expect(makeBody()).toBe(body)
  })

  it('stands on the floor and is as tall as a person', () => {
    const ys = points.map((p) => p.y)
    expect(Math.min(...ys)).toBeGreaterThan(-0.01)
    expect(Math.min(...ys)).toBeLessThan(0.02)
    expect(Math.max(...ys)).toBeCloseTo(HEIGHT, 1)
  })

  it('gives every bone points, and about as many to each arm', () => {
    const per = Array.from({ length: BONE_COUNT }, (_, b) => points.filter((p) => p.bone === b).length)
    expect(per.every((n) => n > 0)).toBe(true)
    const right = points.filter((p) => body.arm[points.indexOf(p)] === -1).length
    const left = points.filter((p) => body.arm[points.indexOf(p)] === 1).length
    expect(Math.abs(right - left) / right).toBeLessThan(0.05)
  })

  it('puts no points inside the body: every point is on the outer skin', () => {
    // Few points lie near the middle of the trunk, which only the skin surrounds.
    const inside = points.filter((p) => Math.abs(p.x) < 0.07 && Math.abs(p.z) < 0.04 && p.y > 0.95 && p.y < 1.35)
    expect(inside).toEqual([])
  })

  it('knows which way the skin faces at every point: outward', () => {
    const lengths = Array.from({ length: body.count }, (_, i) => Math.hypot(body.normal[i * 3], body.normal[i * 3 + 1], body.normal[i * 3 + 2]))
    expect(lengths.every((l) => Math.abs(l - 1) < 1e-3)).toBe(true)
    // Round the waist, the skin faces away from the middle of the body.
    const waist = points.map((p, i) => ({ ...p, i })).filter((p) => p.y > 1.02 && p.y < 1.12 && p.bone === BONE.body && Math.abs(p.x) < 0.15)
    const outward = waist.filter((p) => body.normal[p.i * 3] * p.x + body.normal[p.i * 3 + 2] * p.z > 0)
    expect(outward.length / waist.length).toBeGreaterThan(0.95)
  })

  it('has its right arm on the -x side and faces +z, nose first', () => {
    expect(points.filter((p) => p.bone === BONE.rightHand).every((p) => p.x < 0)).toBe(true)
    expect(points.filter((p) => p.bone === BONE.leftHand).every((p) => p.x > 0)).toBe(true)
    const head = points.filter((p) => p.y > 1.56)
    const front = head.reduce((a, b) => (b.z > a.z ? b : a))
    expect(front.z).toBeGreaterThan(0.1)
    expect(Math.abs(front.x)).toBeLessThan(0.02)
  })
})

import { describe, expect, it } from 'vitest'
import { makePlan, makeRoadmap } from '../test/fixtures'
import { ARC_RADIUS, SHOULDER, barAt, overlay, polar, sceneExercise, stageFraction, wholeAngle } from './firstLight'

describe('wholeAngle', () => {
  it('rounds to a whole number of degrees', () => {
    expect(wholeAngle(127.6)).toBe(128)
    expect(wholeAngle(112.2)).toBe(112)
  })

  it('stays between arm down and arm overhead', () => {
    expect(wholeAngle(-4)).toBe(0)
    expect(wholeAngle(193.2)).toBe(180)
  })
})

describe('polar', () => {
  it('has the hand straight under the shoulder at 0 degrees', () => {
    expect(SHOULDER).toEqual([900, 388])
    expect(ARC_RADIUS).toBe(170)
    expect(polar(0)).toEqual([900, 558])
  })

  it('swings out to the right and up to overhead', () => {
    expect(polar(90)).toEqual([1070, 388])
    expect(polar(180)).toEqual([900, 218])
  })

  it('is (900 + r sin a, 388 + r cos a), to one decimal', () => {
    expect(polar(120)).toEqual([1047.2, 303])
    expect(polar(30)).toEqual([985, 535.2])
  })

  it('takes another radius', () => {
    expect(polar(140, 157)).toEqual([1000.9, 267.7])
    expect(polar(140, 186)).toEqual([1019.6, 245.5])
    expect(polar(90, 0)).toEqual([900, 388])
  })
})

describe('overlay', () => {
  it('ends the colours of the measured arc at the angle reached', () => {
    expect(overlay({ rise: 112 }).arcEnd).toEqual(polar(112))
    expect(overlay({ rise: 0 }).arcEnd).toEqual([900, 558])
  })

  it('has no target and no limit when the plan has none', () => {
    expect(overlay({ rise: 90 })).toEqual({ arcEnd: [1070, 388], target: null, limit: null })
    expect(overlay({ rise: 90, target: null, limit: null })).toEqual({ arcEnd: [1070, 388], target: null, limit: null })
  })

  it('puts the target on the arc, with its label up and to the right of it', () => {
    const { target, limit } = overlay({ rise: 112, target: 120 })
    expect(limit).toBeNull()
    expect(target).toEqual({
      dot: [1047.2, 303],
      label: { text: 'Target 120°', x: 1063.2, y: 277, width: 98, textX: 1112.2, textY: 295.5, origin: [1047.2, 303] },
    })
  })

  it('draws the limit as a tick across the arc, with its label beyond the outer end', () => {
    const { limit } = overlay({ rise: 112, target: 120, limit: 140 })
    expect(limit).toEqual({
      tick: [[1000.9, 267.7], [1019.6, 245.5]],
      spoke: [1009.3, 257.8],
      label: { text: 'Limit 140°', x: 1029.6, y: 215.5, width: 90, textX: 1074.6, textY: 234, origin: [1019.6, 245.5] },
    })
  })

  it('makes a label as wide as its words need', () => {
    expect(overlay({ rise: 0, target: 90 }).target?.label.width).toBe(8 * 'Target 90°'.length + 10)
    expect(overlay({ rise: 0, limit: 100 }).limit?.label.width).toBe(8 * 'Limit 100°'.length + 10)
  })

  it('draws a limit that has no target beside it in its usual place', () => {
    const { target, limit } = overlay({ rise: 60, limit: 140 })
    expect(target).toBeNull()
    expect(limit?.label).toMatchObject({ x: 1029.6, y: 215.5 })
  })

  describe('with the target and the limit less than 12 degrees apart', () => {
    const far = overlay({ rise: 100, target: 120, limit: 140 })

    it.each([
      [150, 160],
      [150, 155],
      [88, 95],
      [120, 131],
      [40, 45],
      [170, 178],
    ])('moves the label of the limit clear of the target’s (target %i, limit %i)', (target, limit) => {
      const marks = overlay({ rise: 100, target, limit })
      const t = marks.target!.label
      const l = marks.limit!.label
      // The marks themselves stay where the numbers put them.
      expect(marks.limit!.tick).toEqual([polar(limit, 157), polar(limit, 186)])
      expect(l.origin).toEqual(polar(limit, 186))
      // The two pills, each 27 high, do not touch.
      expect(l.y + 27).toBeLessThan(t.y)
      // The words stay in the middle of their pill.
      expect(l.textY - l.y).toBeCloseTo(18.5, 5)
      expect(l.textX).toBeCloseTo(l.x + l.width / 2, 1)
    })

    it('moves it further out than usual', () => {
      const close = overlay({ rise: 100, target: 150, limit: 160 })
      const usual = polar(160, 186)
      expect(close.limit!.label.x).toBeGreaterThan(usual[0] + 10)
      expect(close.limit!.label.y).toBeLessThan(usual[1] - 30)
    })

    it('leaves it alone from 12 degrees on', () => {
      expect(overlay({ rise: 100, target: 128, limit: 140 }).limit!.label).toEqual(far.limit!.label)
      expect(overlay({ rise: 100, target: 152, limit: 140 }).limit!.label).toEqual(far.limit!.label)
    })

    it('counts a limit under the target as close too', () => {
      const marks = overlay({ rise: 100, target: 150, limit: 141 })
      expect(marks.limit!.label.y + 27).toBeLessThan(marks.target!.label.y)
    })
  })
})

describe('barAt', () => {
  it('places an angle along a bar that runs from 0 to 180 degrees', () => {
    expect(barAt(0)).toBe('0%')
    expect(barAt(90)).toBe('50%')
    expect(barAt(120)).toBe('66.7%')
    expect(barAt(180)).toBe('100%')
  })

  it('stays on the bar', () => {
    expect(barAt(-10)).toBe('0%')
    expect(barAt(200)).toBe('100%')
  })
})

describe('sceneExercise', () => {
  it('is the first exercise in the plan', () => {
    expect(sceneExercise([makePlan({ exercise: 'abduction' }), makePlan({ exercise: 'flexion' })])).toBe('abduction')
  })

  it('passes over external rotation, which the scene cannot show', () => {
    expect(sceneExercise([makePlan({ exercise: 'external_rotation' }), makePlan({ exercise: 'scaption' })])).toBe('scaption')
  })

  it('is flexion when the plan has nothing that raises the arm', () => {
    expect(sceneExercise([makePlan({ exercise: 'external_rotation' })])).toBe('flexion')
    expect(sceneExercise([])).toBe('flexion')
  })

  it('is flexion while the plan is not known', () => {
    expect(sceneExercise(undefined)).toBe('flexion')
  })
})

describe('stageFraction', () => {
  const [protection, active, , last] = makeRoadmap().stages

  it('is the share of the stage that is behind the patient', () => {
    expect(stageFraction(active, 6)).toBe(0)
    expect(stageFraction(active, 8)).toBe(0.333)
    expect(stageFraction(active, 9)).toBe(0.5)
    expect(stageFraction(active, 12)).toBe(1)
    expect(stageFraction(protection, 3)).toBe(0.5)
  })

  it('stays between none and all of it', () => {
    expect(stageFraction(active, 2)).toBe(0)
    expect(stageFraction(active, 30)).toBe(1)
  })

  it('treats a stage with no end as twelve weeks long', () => {
    expect(stageFraction(last, 20)).toBe(0)
    expect(stageFraction(last, 26)).toBe(0.5)
    expect(stageFraction(last, 40)).toBe(1)
  })

  it('counts a stage of no length as done', () => {
    expect(stageFraction({ ...active, from_week: 6, to_week: 6 }, 6)).toBe(1)
  })
})

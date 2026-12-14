import { describe, expect, it } from 'vitest'
import { FRAME, makePose, type PoseSpec } from '../test/pose'
import type { Pose } from './geometry'
import { DONE_REST_MS, FORM_CUE_MS, HOLD_MS, LiveTracker, PAUSE_END_MS, type LiveConfig, type LiveState } from './tracker'

const STEP = 1000 / 15 // the rate the app tracks at

/** A tracker with a clock, fed made-up poses at 15 per second. */
function session(over: Partial<LiveConfig> = {}, spec: PoseSpec = {}) {
  const tracker = new LiveTracker({ exercise: 'abduction', targetDeg: 90, targetReps: 3, limitDeg: 120, ...over })
  let t = 0
  /** One frame. */
  const see = (pose: Pose | null, frame = FRAME): LiveState => {
    t += STEP
    return tracker.push({ t, pose, ...frame })
  }
  /** The same pose for a while. */
  const hold = (pose: Pose | null, ms: number): LiveState => {
    let state = see(pose)
    for (let elapsed = STEP; elapsed < ms; elapsed += STEP) state = see(pose)
    return state
  }
  /** The right arm moving steadily from one angle to another. */
  const move = (from: number, to: number, ms = 1200, arm: 'left' | 'right' = 'right'): LiveState => {
    const frames = Math.round(ms / STEP)
    let state = tracker.state
    for (let i = 1; i <= frames; i++) state = see(makePose({ ...spec, [arm]: from + ((to - from) * i) / frames }))
    return state
  }
  const rest = makePose(spec)
  /** Stand still with the arms down until the set-up check passes. */
  const start = () => hold(rest, HOLD_MS + 2 * STEP)
  /** One repetition up to `peak` and back, ending at rest. */
  const rep = (peak: number, arm: 'left' | 'right' = 'right'): LiveState => {
    move(10, peak, 1200, arm)
    hold(makePose({ ...spec, [arm]: peak }), 400)
    move(peak, 10, 1200, arm)
    return hold(rest, 400)
  }
  return { tracker, see, hold, move, start, rep, rest }
}

describe('before anyone is in position', () => {
  it('starts in set-up, asking the person to step in', () => {
    const { tracker, see } = session()
    expect(tracker.state).toMatchObject({ phase: 'setup', cue: 'no_person', reps: 0, angle: null, side: null })
    expect(see(null)).toMatchObject({ phase: 'setup', cue: 'no_person', checks: { person: false, hold: 0 } })
  })

  it('asks them to move back while the head or hips are at the edge of the picture', () => {
    const { see } = session()
    const state = see(makePose({ dy: 280 })) // hips below the bottom edge
    expect(state.cue).toBe('out_of_frame')
    expect(state.checks).toMatchObject({ person: true, framed: false })
  })

  it('asks for the joints when neither arm can be seen', () => {
    const { see } = session()
    const state = see(makePose({ hidden: ['left', 'right'] }))
    expect(state.cue).toBe('joints_hidden')
    expect(state.checks).toMatchObject({ framed: true, joints: false, resting: false })
    expect(state.side).toBeNull()
  })

  it('asks a person standing side-on to face the camera for a side raise', () => {
    const { hold } = session({ exercise: 'abduction' })
    expect(hold(makePose({ view: 'side' }), 500)).toMatchObject({ cue: 'face_camera', view: 'side', checks: { view: false } })
  })

  it('asks a person facing the camera to turn side-on for a forward raise', () => {
    const { hold } = session({ exercise: 'flexion' })
    expect(hold(makePose(), 500)).toMatchObject({ cue: 'side_on', view: 'front', checks: { view: false } })
  })

  it('accepts a half-turned person for either', () => {
    for (const exercise of ['flexion', 'abduction', 'scaption'] as const) {
      const { hold } = session({ exercise })
      expect(hold(makePose({ turn: 0.5 }), 300)).toMatchObject({ view: 'oblique', checks: { view: true } })
    }
  })

  it('judges the view over several frames, so one odd frame does not flip it', () => {
    const { hold, see } = session()
    hold(makePose(), 600)
    expect(see(makePose({ view: 'side' }))).toMatchObject({ view: 'front', checks: { view: true } })
  })

  it('does not know the view of a pose with no torso height', () => {
    const { see } = session()
    const flat = makePose().map((p) => ({ ...p, y: 300 }))
    expect(see(flat)).toMatchObject({ view: 'unknown', checks: { view: false } })
  })

  it('asks for the arm at the side while it is raised', () => {
    const { see } = session()
    expect(see(makePose({ right: 70 }))).toMatchObject({ cue: 'arm_down', checks: { view: true, resting: false } })
  })

  it('draws the affected arm while waiting, when the profile names one', () => {
    expect(session({ preferredSide: 'right' }).see(makePose()).side).toBe('right')
    expect(session({ preferredSide: 'left' }).see(makePose()).side).toBe('left')
  })

  it('otherwise draws the arm it sees best, or the only one it sees', () => {
    const dim = (side: 'left' | 'right') => makePose().map((p, i) => (i === (side === 'left' ? 13 : 14) ? { ...p, visibility: 0.6 } : p))
    expect(session().see(dim('left')).side).toBe('right')
    expect(session().see(dim('right')).side).toBe('left')
    expect(session().see(makePose({ hidden: ['left'] })).side).toBe('right')
  })
})

describe('the arm the profile names', () => {
  it('says so when the other arm is the one that moves', () => {
    const { start, move } = session({ preferredSide: 'left' })
    expect(start()).toMatchObject({ side: 'left', wrongArm: false })
    expect(move(10, 60, 800)).toMatchObject({ side: 'right', raised: true, wrongArm: true, cue: 'wrong_arm' })
  })

  it('keeps saying so between repetitions, which are still counted', () => {
    const { start, rep } = session({ preferredSide: 'left' })
    start()
    expect(rep(100)).toMatchObject({ side: 'right', reps: 1, raised: false, wrongArm: true, cue: 'wrong_arm' })
    expect(rep(100)).toMatchObject({ reps: 2, wrongArm: true })
  })

  it('says nothing when that arm is the one that moves, or the profile names none', () => {
    const named = session({ preferredSide: 'right' })
    named.start()
    expect(named.rep(100)).toMatchObject({ side: 'right', reps: 1, wrongArm: false, cue: 'keep_going' })

    const unnamed = session()
    unnamed.start()
    expect(unnamed.rep(100, 'left')).toMatchObject({ side: 'left', reps: 1, wrongArm: false })
  })

  it('says nothing while the named arm cannot be seen, because it may be the one moving', () => {
    const { start, rep } = session({ preferredSide: 'left' }, { hidden: ['left'] })
    start()
    expect(rep(100)).toMatchObject({ side: 'right', reps: 1, wrongArm: false })
  })

  it('puts the limit first', () => {
    const { start, move, hold } = session({ preferredSide: 'left' })
    start()
    move(10, 125)
    expect(hold(makePose({ right: 125 }), 500)).toMatchObject({ wrongArm: true, zone: 'over', cue: 'over_limit' })
  })

  it('hands the set to the named arm once it moves, without what the other arm did', () => {
    const { start, rep, move, hold, rest } = session({ preferredSide: 'left' })
    start()
    expect(rep(100)).toMatchObject({ side: 'right', reps: 1, wrongArm: true })

    // On its way up the warning has been heeded; the set changes arm once it is down again.
    expect(move(10, 60, 800, 'left')).toMatchObject({ side: 'right', reps: 1, cue: 'keep_going' })
    hold(makePose({ left: 60 }), 400)
    move(60, 10, 800, 'left')
    const after = hold(rest, 400)
    expect(after).toMatchObject({ side: 'left', reps: 1, wrongArm: false, cue: 'keep_going' })
    expect(after.peaks[0]).toBeCloseTo(60, 0)
    // The other arm no longer takes it back.
    expect(rep(100)).toMatchObject({ side: 'left', reps: 1, wrongArm: false })
  })

  it('keeps the set where it is when both arms go up at the end, as in reaching to stop', () => {
    const { tracker, start, rep, see } = session({ preferredSide: 'left' })
    start()
    rep(100)
    rep(100)
    let state = tracker.state
    for (let i = 1; i <= 6; i++) state = see(makePose({ left: 10 + 20 * i, right: 10 + 20 * i }))
    expect(state).toMatchObject({ side: 'right', reps: 2, wrongArm: true })
    expect(tracker.stop('manual')).toMatchObject({ side: 'right', wrongArm: true })
    expect(tracker.state.reps).toBeGreaterThanOrEqual(2)
  })

  it('keeps the set where it is when the person walks out of the picture', () => {
    const { tracker, start, rep, see } = session({ preferredSide: 'left' })
    start()
    rep(100)
    rep(100)
    for (let i = 1; i <= 4; i++) see(makePose({ left: 10 + 20 * i, right: 10 + 10 * i }))
    // The named arm goes out of sight on the way, then everything does.
    see(makePose({ right: 10, hidden: ['left'] }))
    for (let i = 0; i < 5; i++) see(null)
    // What the arm followed did is all still there (with the reach, which stopping counts).
    const end = tracker.stop('manual')
    expect(end).toMatchObject({ side: 'right', wrongArm: true })
    expect(end.reps).toBeGreaterThanOrEqual(2)
    expect(end.peaks[0]).toBeCloseTo(100, 0)
  })

  it('does not take a jump in the tracking for a repetition of the named arm', () => {
    const { start, rep, see, hold, rest } = session({ preferredSide: 'left' })
    start()
    rep(100)
    for (const left of [40, 80, 80, 40]) see(makePose({ left }))
    expect(hold(rest, 600)).toMatchObject({ side: 'right', reps: 1, wrongArm: true, cue: 'wrong_arm' })
  })

  it('hands over after a whole repetition of both arms together', () => {
    const { start, rep, see, hold, rest } = session({ preferredSide: 'left' })
    start()
    rep(100)
    for (let i = 1; i <= 18; i++) see(makePose({ left: 10 + 5 * i, right: 10 + 5 * i }))
    for (let i = 17; i >= 0; i--) see(makePose({ left: 10 + 5 * i, right: 10 + 5 * i }))
    expect(hold(rest, 400)).toMatchObject({ side: 'left', reps: 1, wrongArm: false })
  })

  it('follows the named arm when both go up together', () => {
    const { start, see } = session({ preferredSide: 'left' })
    start()
    let state = start()
    for (let i = 1; i <= 10; i++) state = see(makePose({ left: 10 + 8 * i, right: 10 + 9 * i }))
    expect(state).toMatchObject({ side: 'left', raised: true, wrongArm: false })
  })

  it('is part of what the set showed when it ends, and gone after a reset', () => {
    const { tracker, start, rep, move } = session({ preferredSide: 'left' })
    start()
    rep(100)
    expect(tracker.stop('manual')).toMatchObject({ phase: 'done', side: 'right', reps: 1, wrongArm: true })

    tracker.reset()
    expect(tracker.state.wrongArm).toBe(false)
    start()
    expect(move(10, 60, 800, 'left')).toMatchObject({ side: 'left', wrongArm: false })
  })
})

describe('the hold that starts a set', () => {
  it('fills while every check passes and then starts', () => {
    const { see, hold, rest } = session()
    const first = see(rest)
    expect(first).toMatchObject({ phase: 'setup', cue: 'hold_still' })
    expect(first.checks).toEqual({ person: true, framed: true, joints: true, view: true, resting: true, hold: 0 })
    const half = hold(rest, HOLD_MS / 2)
    expect(half.phase).toBe('setup')
    expect(half.checks.hold).toBeGreaterThan(0.4)
    expect(half.checks.hold).toBeLessThan(0.7)
    expect(hold(rest, HOLD_MS)).toMatchObject({ phase: 'active', cue: 'begin', checks: { hold: 1 }, reps: 0 })
  })

  it('starts over when a check fails part-way', () => {
    const { see, hold, rest } = session()
    expect(hold(rest, HOLD_MS * 0.8).checks.hold).toBeGreaterThan(0.7)
    // One frame of a raised arm is smoothed away; a raised arm is not.
    expect(see(makePose({ right: 60 })).checks.resting).toBe(true)
    expect(hold(makePose({ right: 60 }), 400)).toMatchObject({ cue: 'arm_down', checks: { hold: 0 } })
    expect(hold(rest, HOLD_MS * 0.8).phase).toBe('setup')
    expect(hold(rest, HOLD_MS * 0.6).phase).toBe('active')
  })

  it('shows the resting angle and which way the arc will open before the arm moves', () => {
    const { start } = session({ preferredSide: 'left' })
    const state = start()
    expect(state.angle).toBeCloseTo(10, 3)
    expect(state.turn).toBe(-1) // the left arm goes out to the right of an unmirrored picture
  })
})

describe('counting repetitions', () => {
  it('counts a repetition when the arm comes back down', () => {
    const { start, move, hold, rest } = session()
    start()
    const up = move(10, 100)
    expect(up).toMatchObject({ raised: true, reps: 0, side: 'right' })
    move(100, 10)
    const down = hold(rest, 300)
    expect(down).toMatchObject({ raised: false, reps: 1 })
    // Without a pause at the top the 5-sample average rounds the peak off a
    // little, as the CV service's smoothing does.
    expect(down.lastPeak!).toBeGreaterThan(90)
    expect(down.lastPeak!).toBeLessThan(100)
    expect(down.bestPeak).toBe(down.lastPeak)
  })

  it('counts every repetition of a set and keeps the best one', () => {
    const { start, rep } = session()
    start()
    expect(rep(95).reps).toBe(1)
    expect(rep(110).reps).toBe(2)
    const last = rep(100)
    expect(last.reps).toBe(3)
    expect(last.lastPeak!).toBeCloseTo(100, 0)
    expect(last.bestPeak!).toBeCloseTo(110, 0)
  })

  it('follows the arm that moves, whichever the profile names', () => {
    const { start, rep } = session({ preferredSide: 'right' })
    expect(start().side).toBe('right')
    expect(rep(100, 'left')).toMatchObject({ side: 'left', reps: 1 })
  })

  it('keeps following that arm afterwards, even if the other one lifts', () => {
    const { start, rep, hold } = session()
    start()
    rep(100, 'left')
    expect(hold(makePose({ right: 60 }), 600)).toMatchObject({ side: 'left', reps: 1, raised: false })
  })

  it('does not jump between two resting arms', () => {
    const { start, see } = session({ preferredSide: 'left' })
    start()
    expect(see(makePose({ left: 10, right: 13 })).side).toBe('left')
    expect(see(makePose({ left: 10, right: 12 })).side).toBe('left')
  })

  it('follows the one visible arm when the other is hidden', () => {
    const { see, hold } = session({ preferredSide: 'left' })
    hold(makePose({ hidden: ['left'] }), HOLD_MS + 200)
    expect(see(makePose({ hidden: ['left'] }))).toMatchObject({ phase: 'active', side: 'right' })
  })

  it('does not count a twitch', () => {
    // With a target of 90° the arm has to rise 27° to be in a repetition.
    const { start, move, hold, rest } = session()
    start()
    move(10, 30, 400)
    expect(hold(makePose({ right: 30 }), 400).raised).toBe(false)
    move(30, 10, 400)
    expect(hold(rest, 400)).toMatchObject({ raised: false, reps: 0, lastPeak: null, cue: 'begin' })
  })

  it('asks for a larger movement when the target is higher, up to a point', () => {
    const lift = (targetDeg: number, to: number) => {
      const { start, move, hold } = session({ targetDeg, limitDeg: null })
      start()
      move(10, to, 600)
      return hold(makePose({ right: to }), 400).raised
    }
    expect(lift(60, 28)).toBe(false) // never less than 20°
    expect(lift(60, 33)).toBe(true)
    expect(lift(120, 43)).toBe(false) // 30% of the target: 36°
    expect(lift(120, 49)).toBe(true)
    expect(lift(170, 47)).toBe(false) // never more than 40°
    expect(lift(170, 53)).toBe(true)
  })

  it('counts a lift that stays far below the others: an attempt, not one that reached the target', () => {
    const { start, rep, move, hold, rest } = session()
    start()
    rep(110)
    move(10, 60)
    move(60, 10)
    const state = hold(rest, 300)
    expect(state).toMatchObject({ reps: 2, targetHits: 1, targetReached: false })
    expect(Math.round(state.lastPeak!)).toBeLessThanOrEqual(60)
    expect(Math.round(state.bestPeak!)).toBe(110)
  })

  it('counts low repetitions done before higher ones', () => {
    const { start, rep } = session({ targetReps: 9, limitDeg: null })
    start()
    rep(70)
    rep(72)
    rep(140)
    const state = rep(140)
    expect(state).toMatchObject({ reps: 4, targetHits: 2 })
    expect(state.peaks.map(Math.round)).toEqual([70, 72, 140, 140])
  })

  it('measures the rise from where the arm rests', () => {
    const { hold, move } = session()
    hold(makePose({ right: 30, left: 30 }), HOLD_MS + 200)
    expect(move(30, 50, 600).raised).toBe(false) // 50° would be a repetition from 10°, not from 30°
    expect(move(50, 65, 400).raised).toBe(true)
  })

  it('counts an arm that is not lowered all the way between repetitions', () => {
    const { start, move, hold } = session({ targetReps: 9 })
    start()
    move(10, 110)
    for (let i = 1; i <= 3; i++) {
      move(110, 60)
      expect(hold(makePose({ right: 60 }), 300)).toMatchObject({ raised: false, reps: i })
      expect(move(60, 110).raised).toBe(true)
    }
  })

  it('counts a small repetition once the arm is most of the way back, wherever it then rests', () => {
    const { start, move, hold } = session()
    start()
    move(10, 42, 800)
    expect(hold(makePose({ right: 42 }), 300)).toMatchObject({ raised: true, reps: 0 })
    move(42, 18, 600) // 24° down is less than the 27° it went up, and under a third of the way from the bottom
    expect(hold(makePose({ right: 18 }), 300)).toMatchObject({ raised: false, reps: 1 })
  })

  it('counts an arm that was hidden during the hold', () => {
    const { hold, move, see } = session()
    hold(makePose({ hidden: ['right'] }), HOLD_MS + 200)
    hold(makePose({ hidden: ['left'] }), 400) // the right arm appears, the left one goes
    move(10, 100)
    move(100, 10)
    expect(see(makePose({ hidden: ['left'] })).reps).toBe(1)
  })
})

describe('the target', () => {
  it('is reached when the smoothed angle gets there, and says so while the arm is up', () => {
    const { start, move, hold } = session({ targetDeg: 90 })
    start()
    expect(move(10, 80)).toMatchObject({ targetReached: false, cue: 'keep_going' })
    move(80, 95, 300)
    expect(hold(makePose({ right: 95 }), 400)).toMatchObject({ targetReached: true, cue: 'target_reached' })
  })

  it('starts fresh on the next repetition', () => {
    const { start, rep, move } = session({ targetDeg: 90 })
    start()
    expect(rep(100)).toMatchObject({ targetReached: true, cue: 'keep_going' })
    expect(move(10, 80)).toMatchObject({ raised: true, targetReached: false })
  })

  it('says when the prescribed repetitions are done', () => {
    const { start, rep, move } = session({ targetReps: 2 })
    start()
    expect(rep(100).cue).toBe('keep_going')
    expect(rep(100)).toMatchObject({ reps: 2, cue: 'set_done' })
    // Going on is allowed; it keeps counting.
    expect(move(10, 100).cue).toBe('target_reached')
  })
})

describe('the do-not-exceed limit', () => {
  it('warns on the way to it and when past it', () => {
    const { start, move, hold } = session({ targetDeg: 90, limitDeg: 120 })
    start()
    expect(move(10, 100)).toMatchObject({ zone: 'ok' })
    expect(hold(makePose({ right: 112 }), 500)).toMatchObject({ zone: 'near', cue: 'near_limit' })
    expect(hold(makePose({ right: 125 }), 500)).toMatchObject({ zone: 'over', cue: 'over_limit' })
    move(125, 100, 500)
    expect(hold(makePose({ right: 100 }), 500)).toMatchObject({ zone: 'ok', cue: 'target_reached' })
  })

  it('is not there when the plan has none', () => {
    const { start, move, hold } = session({ limitDeg: null })
    start()
    move(10, 170)
    expect(hold(makePose({ right: 170 }), 400)).toMatchObject({ zone: 'ok', cue: 'target_reached' })
  })

  it('is not tripped by one jittery frame', () => {
    const { start, move, hold, see } = session({ limitDeg: 100 })
    start()
    move(10, 80)
    hold(makePose({ right: 80 }), 500)
    expect(see(makePose({ right: 120 })).zone).toBe('ok') // (4 x 80 + 120) / 5 = 88
  })
})

describe('losing sight of the arm', () => {
  it('says nothing for a blink, then asks for the arm back, and counts on when it returns', () => {
    const { start, move, see, hold } = session()
    start()
    move(10, 100)
    expect(see(null)).toMatchObject({ angle: null, cue: 'target_reached', raised: true })
    expect(hold(null, 600)).toMatchObject({ angle: null, cue: 'tracking_lost', phase: 'active' })
    move(100, 10)
    expect(hold(makePose(), 300)).toMatchObject({ reps: 1, raised: false })
  })

  it('counts the followed arm as lost when only that arm is hidden', () => {
    const { start, rep, hold } = session()
    start()
    rep(100)
    expect(hold(makePose({ hidden: ['right'] }), 600)).toMatchObject({ side: 'right', angle: null, cue: 'tracking_lost' })
  })

  it('goes back to the set-up check after a few seconds, keeping the count', () => {
    const { start, rep, hold, rest } = session()
    start()
    rep(100)
    expect(hold(null, 3200)).toMatchObject({ phase: 'setup', cue: 'no_person', reps: 1, raised: false })
    expect(hold(rest, HOLD_MS + 200)).toMatchObject({ phase: 'active', reps: 1, cue: 'keep_going' })
  })

  it('names the joints when the person is there but the arm stays hidden', () => {
    const { start, hold } = session()
    start()
    expect(hold(makePose({ hidden: ['left', 'right'] }), 3200)).toMatchObject({ phase: 'setup', cue: 'joints_hidden' })
  })

  it('ends a set whose repetitions are done when the person walks off', () => {
    const { start, rep, hold } = session({ targetReps: 1 })
    start()
    rep(100)
    expect(hold(null, DONE_REST_MS)).toMatchObject({ phase: 'done', ended: 'target' })
  })

  it('forgets samples from before a gap instead of averaging across it', () => {
    const { start, hold, see } = session()
    start()
    hold(makePose({ right: 100 }), 400)
    hold(null, 700)
    expect(see(makePose({ right: 20 })).angle).toBeCloseTo(20, 3)
  })
})

describe('which way the angle opens', () => {
  it('follows the arm once it is away from the trunk', () => {
    const right = session()
    right.start()
    expect(right.move(10, 80).turn).toBe(1)
    const left = session()
    left.start()
    expect(left.move(10, 80, 1200, 'left').turn).toBe(-1)
  })

  it('keeps the last direction when the arm is back at the trunk', () => {
    const { start, rep } = session({ preferredSide: 'left' })
    start() // expects the left arm, which opens with -1
    expect(rep(100, 'right').turn).toBe(1)
  })

  it('opens forward for a person standing side-on', () => {
    const { start, move } = session({ exercise: 'flexion' }, { view: 'side' })
    expect(start().turn).toBe(-1)
    expect(move(10, 90)).toMatchObject({ turn: -1, view: 'side', raised: true })
  })
})

describe('how the movement is done', () => {
  /** The right arm moving steadily, with something else about the posture. */
  const glide = (s: ReturnType<typeof session>, from: number, to: number, extra: PoseSpec, ms = 1200) => {
    const frames = Math.round(ms / STEP)
    let state = s.tracker.state
    for (let i = 1; i <= frames; i++) state = s.see(makePose({ ...extra, right: from + ((to - from) * i) / frames }))
    return state
  }
  /** One repetition to 90° and back with that posture on the way, ending at rest. */
  const repWith = (s: ReturnType<typeof session>, extra: PoseSpec, peak = 90) => {
    glide(s, 10, peak, extra)
    s.hold(makePose({ ...extra, right: peak }), 400)
    glide(s, peak, 10, extra)
    return s.hold(s.rest, 400)
  }

  it('has nothing to say about a clean repetition', () => {
    const s = session()
    s.start()
    expect(s.rep(100)).toMatchObject({ cue: 'keep_going', faults: {} })
  })

  it('says so when the body leans, and remembers the repetition', () => {
    const s = session()
    s.start()
    expect(glide(s, 10, 80, { lean: 70 }).cue).toBe('trunk_lean') // about 18° off the resting posture
    glide(s, 80, 10, { lean: 70 })
    expect(s.hold(s.rest, 400)).toMatchObject({ reps: 1, faults: { trunk_lean: [1] } })
    expect(s.rep(90)).toMatchObject({ reps: 2, faults: { trunk_lean: [1] } })
  })

  it('does not mind a small sway', () => {
    const s = session()
    s.start()
    expect(glide(s, 10, 80, { lean: 20 }).cue).toBe('keep_going') // under 6°
    expect(repWith(s, { lean: 20 }).faults).toEqual({})
  })

  it('compares with the resting posture, so a tilted camera is not a lean', () => {
    const s = session({}, { lean: 70 })
    s.start()
    expect(s.rep(90)).toMatchObject({ reps: 1, faults: {} })
  })

  it('reads the lean from the exercising side when the other side is hidden', () => {
    const s = session()
    const oneSided = (extra: PoseSpec) => {
      const pose = makePose(extra)
      pose[11] = { ...pose[11], visibility: 0.1 } // the left shoulder
      return pose
    }
    s.hold(oneSided({}), HOLD_MS + 2 * STEP)
    for (let a = 10; a <= 80; a += 5) s.see(oneSided({ right: a, lean: 70 }))
    expect(s.hold(oneSided({ right: 80, lean: 70 }), 300).cue).toBe('trunk_lean')
  })

  it('says so when the shoulder shrugs with the arm below shoulder height', () => {
    const s = session()
    s.start()
    expect(glide(s, 10, 70, { shrug: { right: 0.4 } }).cue).toBe('shoulder_hiking')
    glide(s, 70, 10, { shrug: { right: 0.4 } })
    expect(s.hold(s.rest, 400).faults).toEqual({ shoulder_hiking: [1] })
  })

  it('does not judge the shoulder above 90°, where it rises with the arm anyway', () => {
    const s = session({ targetDeg: 150, limitDeg: null })
    s.start()
    s.move(10, 120)
    expect(s.hold(makePose({ right: 120, shrug: { right: 0.4 } }), 500).cue).toBe('keep_going')
    s.move(120, 10, 300)
    expect(s.hold(s.rest, 400).faults).toEqual({})
  })

  it('does not judge the shoulder side-on, or without the ear', () => {
    const side = session({ exercise: 'flexion' }, { view: 'side' })
    side.start()
    expect(repWith(side, { view: 'side', shrug: { right: 0.4 } }).faults).toEqual({})

    const noEars = session({}, { noEars: true })
    noEars.start()
    expect(repWith(noEars, { noEars: true, shrug: { right: 0.4 } }).faults).toEqual({})
  })

  it('says so when the elbow stays bent near the top', () => {
    const s = session()
    s.start()
    glide(s, 10, 90, { bend: { right: 60 } })
    expect(s.hold(makePose({ right: 90, bend: { right: 60 } }), 400).cue).toBe('bent_elbow')
    glide(s, 90, 10, { bend: { right: 60 } })
    expect(s.hold(s.rest, 400).faults).toEqual({ bent_elbow: [1] })
  })

  it('accepts the soft elbow most people lift with', () => {
    const s = session()
    s.start()
    expect(repWith(s, { bend: { right: 30 } }).faults).toEqual({})
  })

  it('does not judge an elbow whose wrist is out of sight', () => {
    const s = session()
    s.start()
    const noWrist = (right: number) => {
      const pose = makePose({ right, bend: { right: 60 } })
      pose[16] = { ...pose[16], visibility: 0.1 }
      return pose
    }
    for (let a = 10; a <= 90; a += 5) s.see(noWrist(a))
    expect(s.hold(noWrist(90), 400).cue).toBe('target_reached')
    for (let a = 90; a >= 10; a -= 5) s.see(noWrist(a))
    expect(s.hold(s.rest, 400)).toMatchObject({ reps: 1, faults: {} })
  })

  /** Up in 1.2 s, then down in the time given. */
  const upAndDown = (s: ReturnType<typeof session>, downMs: number) => {
    s.move(10, 100)
    s.hold(makePose({ right: 100 }), 400)
    s.move(100, 10, downMs)
    return s.hold(s.rest, 600)
  }

  it('says so once the arm is dropped rather than lowered, repetition after repetition', () => {
    const s = session({ targetReps: 5 })
    s.start()
    expect(upAndDown(s, 130)).toMatchObject({ reps: 1, cue: 'keep_going', faults: {} }) // one is not a habit
    s.move(10, 100)
    s.hold(makePose({ right: 100 }), 400)
    s.move(100, 10, 130)
    expect(s.hold(s.rest, 200)).toMatchObject({ reps: 2, cue: 'fast_lowering', faults: { fast_lowering: [1, 2] } })
    // A slow one after them is not marked; the first two still are.
    expect(upAndDown(s, 1200).faults).toEqual({ fast_lowering: [1, 2] })
  })

  it('has no complaint about a steady pace', () => {
    const s = session({ targetReps: 5 })
    s.start()
    upAndDown(s, 1200)
    upAndDown(s, 1200)
    expect(upAndDown(s, 1000)).toMatchObject({ reps: 3, cue: 'keep_going', faults: {} })
  })

  it('notes a repetition that fell well short of the best one', () => {
    const s = session({ targetReps: 5 })
    s.start()
    s.rep(110)
    s.rep(110)
    expect(s.rep(82).faults).toEqual({ uneven_reps: [3] }) // 28° under the best
  })

  it('keeps a coaching point up long enough to read, then moves on', () => {
    const s = session()
    s.start()
    glide(s, 10, 80, { lean: 70 })
    s.hold(makePose({ right: 80, lean: 70 }), 300)
    // Upright again: the point stays for a moment.
    expect(s.hold(makePose({ right: 80 }), FORM_CUE_MS - 400).cue).toBe('trunk_lean')
    expect(s.hold(makePose({ right: 80 }), 900).cue).toBe('keep_going')
  })

  it('puts the limit before a coaching point', () => {
    const s = session({ targetDeg: 90, limitDeg: 100 })
    s.start()
    glide(s, 10, 105, { lean: 70 })
    expect(s.hold(makePose({ right: 105, lean: 70 }), 400).cue).toBe('over_limit')
  })

  it('forgets a lean that never became a repetition', () => {
    const s = session()
    s.start()
    s.rep(100)
    glide(s, 10, 30, { lean: 70 }, 600) // off rest, but not far enough to be a repetition
    glide(s, 30, 10, { lean: 70 }, 600)
    s.hold(s.rest, 300)
    expect(s.rep(100)).toMatchObject({ reps: 2, faults: {} })
  })
})

describe('the end of a set', () => {
  it('comes a moment after the last prescribed repetition, with the arm at rest', () => {
    const { start, rep, hold, see, rest } = session({ targetReps: 2, targetDeg: 90 })
    start()
    rep(100)
    expect(rep(80)).toMatchObject({ phase: 'active', cue: 'set_done', ended: null })
    const done = hold(rest, DONE_REST_MS)
    expect(done).toMatchObject({ phase: 'done', ended: 'target', cue: 'finished', reps: 2, targetHits: 1, angle: null, raised: false })
    expect(done.peaks.map(Math.round)).toEqual([100, 80])
    // It is over: what the camera sees next changes nothing.
    expect(see(makePose({ right: 120 }))).toBe(done)
  })

  it('waits while the person goes on to another repetition', () => {
    const { start, rep, hold, rest } = session({ targetReps: 1 })
    start()
    rep(100)
    hold(rest, DONE_REST_MS - 2000) // a breather at the bottom
    expect(rep(100)).toMatchObject({ phase: 'active', reps: 2 })
    expect(hold(rest, DONE_REST_MS).ended).toBe('target')
  })

  it('comes after a long pause part-way through', () => {
    const { start, rep, hold, rest } = session({ targetReps: 5 })
    start()
    rep(100)
    expect(hold(rest, PAUSE_END_MS - 2000).phase).toBe('active')
    expect(hold(rest, 2000)).toMatchObject({ phase: 'done', ended: 'pause', reps: 1 })
  })

  it('comes when the person has walked away for that long', () => {
    const { start, rep, hold } = session({ targetReps: 5 })
    start()
    rep(100)
    expect(hold(null, PAUSE_END_MS)).toMatchObject({ phase: 'done', ended: 'pause', reps: 1 })
  })

  it('does not come before the first repetition, however long that takes', () => {
    const { start, hold, rest } = session()
    start()
    expect(hold(rest, PAUSE_END_MS + 5000)).toMatchObject({ phase: 'active', cue: 'begin' })
  })

  it('does not come while the arm is held up', () => {
    const { start, rep, move, hold } = session({ targetReps: 5 })
    start()
    rep(100)
    move(10, 100)
    expect(hold(makePose({ right: 100 }), PAUSE_END_MS + 2000)).toMatchObject({ phase: 'active', raised: true })
  })

  it('comes at once on the pain button, whatever was going on', () => {
    const { tracker, start, rep, move } = session({ targetReps: 5 })
    start()
    rep(100)
    move(10, 100)
    // The repetition the arm was in counts, as it does in the report of the recording.
    expect(tracker.stop('pain')).toMatchObject({ phase: 'done', ended: 'pain', cue: 'stopped', reps: 2, shownReps: 1, raised: false, angle: null })
    // A second press, or the Finish button afterwards, does not change why it ended.
    expect(tracker.stop('manual').ended).toBe('pain')
  })

  it('comes on the Finish button, with what the set showed', () => {
    const { tracker, start, rep } = session({ targetReps: 5 })
    start()
    rep(110)
    rep(110)
    rep(82)
    expect(tracker.stop('manual')).toMatchObject({ phase: 'done', ended: 'manual', cue: 'finished', reps: 3, faults: { uneven_reps: [3] } })
  })

  it('has the count the counter showed, with when each repetition ended', () => {
    const { tracker, start, rep } = session({ targetReps: 9, limitDeg: null })
    start()
    rep(70)
    rep(140)
    expect(rep(140)).toMatchObject({ reps: 3, shownReps: null, targetHits: 2 })
    const done = tracker.stop('manual')
    expect(done).toMatchObject({ reps: 3, shownReps: 3, targetHits: 2, faults: { uneven_reps: [1] } })
    expect(done.peaks.map(Math.round)).toEqual([70, 140, 140])
    expect(tracker.repEnds).toHaveLength(3)
    expect(tracker.repEnds[0]).toBeLessThan(tracker.repEnds[1])
    expect(tracker.repEnds[1]).toBeLessThan(tracker.repEnds[2])
  })

  it('counts a repetition the arm was still in, as the report of the recording will', () => {
    const bent = { bend: { right: 60 } }
    const { tracker, start, rep, move, hold } = session({ targetReps: 9 }, bent)
    start()
    rep(100)
    move(10, 95)
    expect(hold(makePose({ ...bent, right: 95 }), 600)).toMatchObject({ raised: true, reps: 1, faults: { bent_elbow: [1] } })
    const done = tracker.stop('manual')
    expect(done).toMatchObject({ reps: 2, shownReps: 1, targetHits: 2, raised: false, faults: { bent_elbow: [1, 2] } })
    expect(done.peaks.map(Math.round)).toEqual([100, 95])
    // It ended when the set did.
    expect(tracker.repEnds).toHaveLength(2)
    expect(tracker.repEnds[1]).toBeGreaterThan(tracker.repEnds[0])
  })

  it('has no repetitions in a set in which the arm never moved', () => {
    const { tracker, start, hold } = session()
    start()
    hold(makePose({ right: 14 }), 2000)
    expect(tracker.stop('manual')).toMatchObject({ reps: 0, shownReps: 0, peaks: [], lastPeak: null, bestPeak: null })
    expect(tracker.repEnds).toEqual([])
  })

  it('can be asked for before anyone is in position', () => {
    const { tracker } = session()
    expect(tracker.stop('manual')).toMatchObject({ phase: 'done', reps: 0, peaks: [], faults: {} })
  })

  it('is undone by starting over', () => {
    const { tracker, start, rep, hold, rest } = session({ targetReps: 1 })
    start()
    rep(100)
    hold(rest, DONE_REST_MS)
    tracker.reset()
    expect(tracker.state).toMatchObject({ phase: 'setup', ended: null, reps: 0, peaks: [], faults: {} })
    expect(start().phase).toBe('active')
  })
})

it('reset starts the set over', () => {
  const { tracker, start, rep } = session()
  start()
  rep(100)
  tracker.reset()
  expect(tracker.state).toMatchObject({ phase: 'setup', reps: 0, lastPeak: null, bestPeak: null, side: null, cue: 'no_person' })
})

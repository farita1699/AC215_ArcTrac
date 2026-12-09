// What counts as a repetition: the CV service's rule (services/cv-pipeline/app/
// angles.py segment_reps), with its numbers. The tracker applies it to the frames
// of the set so far on every frame, so the count on screen, the count in the
// summary and the count in the report of the recording come from one rule.
//
// A repetition is a swing of the arm: up by at least `swing` degrees from its last
// low point, then down again. Nothing in it depends on what comes later, so a
// repetition counts the same whatever follows it.

export const SWING_TARGET_FRAC = 0.3
export const SWING_MIN_DEG = 20
export const SWING_MAX_DEG = 40
export const SWING_DEFAULT_DEG = 30
// Each repetition has a middle band, 35% to 65% of the way from the low point it
// started at to its top: frames above it are "the top", and the times to pass
// through it compare raising with lowering.
export const LOW_FRAC = 0.35
export const HIGH_FRAC = 0.65

/** How far the arm must travel up and down to count as a repetition, given the
 *  target angle of the exercise plan (null: no plan). angles.py swing_for(). */
export function swingFor(targetDeg: number | null): number {
  if (targetDeg === null) return SWING_DEFAULT_DEG
  return Math.min(SWING_MAX_DEG, Math.max(SWING_MIN_DEG, SWING_TARGET_FRAC * targetDeg))
}

/** One repetition, as indices into the angle series. */
export interface Rep {
  /** The last sample below the repetition's low line before the arm rose. */
  start: number
  /** The first sample above its high line. */
  rise: number
  /** The highest sample. */
  peak: number
  /** The last sample above the high line. */
  fall: number
  /** The first sample back below the low line; null if the arm went up again, or
   *  the series ended, before it came that far down. */
  end: number | null
  /** The last sample that belongs to the repetition: `end`, else the low point
   *  before the next repetition, else the last sample of the series. */
  last: number
  /** The series ended before the arm had come down: the repetition in progress. */
  open: boolean
}

/** The repetitions in a series of angles: a rise of at least `swing` from the last
 *  low point, then down by at least `swing` from the top or below the repetition's
 *  low line, whichever happens first. */
export function segmentReps(a: number[], swing = SWING_DEFAULT_DEG): Rep[] {
  if (a.length === 0) return []
  const turns: { valley: number; peak: number; open: boolean }[] = []
  let valley = 0
  let peak: number | null = null
  a.forEach((x, i) => {
    if (peak === null) {
      if (x < a[valley]) valley = i
      else if (x - a[valley] >= swing) peak = i
    } else if (x > a[peak]) {
      peak = i
    } else if (a[peak] - x >= swing || x < a[valley] + LOW_FRAC * (a[peak] - a[valley])) {
      turns.push({ valley, peak, open: false })
      valley = i
      peak = null
    }
  })
  // Where the frames of the last repetition stop: the lowest point after it, or
  // the end of the series when the arm was still up.
  let after = valley
  if (peak !== null) {
    turns.push({ valley, peak, open: true })
    after = a.length - 1
  }
  return turns.map(({ valley: v, peak: p, open }, n) => {
    const limit = n + 1 < turns.length ? turns[n + 1].valley : after
    const low = a[v] + LOW_FRAC * (a[p] - a[v])
    const high = a[v] + HIGH_FRAC * (a[p] - a[v])
    let start = p
    while (a[start] >= low) start -= 1
    let rise = start + 1
    while (a[rise] <= high) rise += 1
    let end: number | null = null
    for (let i = p; i <= limit && end === null; i++) if (a[i] < low) end = i
    const last = end ?? limit
    let fall = last
    while (a[fall] <= high) fall -= 1
    return { start, rise, peak: p, fall, end, last, open }
  })
}

// The arithmetic of the patient dashboard's scene ("First light"), apart from
// the drawing. The scene is 1600 x 900 units; the figure's shoulder is at
// (900, 388) and the arm, 170 long, swings from straight down (0 degrees) up
// and over to straight overhead (180), on the right of the figure.

import type { Exercise, ExercisePlan, RoadmapStage } from '../api/types'

export type Point = readonly [number, number]

export const SHOULDER: Point = [900, 388]
/** The radius of the arc the hand travels, and of the scale drawn along it. */
export const ARC_RADIUS = 170
/** The limit's tick crosses the arc from this radius to the next. */
const TICK_FROM = 157
const TICK_TO = 186
/** Where the limit's label goes when the target's is in its way. */
const TICK_FAR = 226
/** Target and limit closer than this many degrees would print their labels over each other. */
const CLOSE_DEG = 12
const LABEL_HEIGHT = 27

/** One decimal: finer than a scene unit ever shows. */
const r1 = (v: number) => Math.round(v * 10) / 10

/** An angle the scene can show: a whole number of degrees from 0 to 180. */
export const wholeAngle = (deg: number) => Math.min(180, Math.max(0, Math.round(deg)))

/** The point at `deg` and `radius` from the shoulder; 0 degrees is straight down. */
export function polar(deg: number, radius = ARC_RADIUS): Point {
  const a = (deg * Math.PI) / 180
  return [r1(SHOULDER[0] + radius * Math.sin(a)), r1(SHOULDER[1] + radius * Math.cos(a))]
}

/** A pill with words in it, beside a mark on the arc. */
export interface SceneLabel {
  text: string
  /** The pill: its top left corner and its width (it is 27 high). */
  x: number
  y: number
  width: number
  /** Where the words are centred, and their baseline. */
  textX: number
  textY: number
  /** The mark the label belongs to: it shrinks toward this point as the camera closes in. */
  origin: Point
}

function label(text: string, origin: Point, dx: number, dy: number, from: Point = origin): SceneLabel {
  const width = 8 * text.length + 10
  const x = r1(from[0] + dx)
  const y = r1(from[1] + dy)
  return { text, x, y, width, textX: r1(x + width / 2), textY: r1(y + 18.5), origin }
}

export interface SceneOverlay {
  /** Where the measured arc's colours end: the point at the angle reached. */
  arcEnd: Point
  /** The target: a ringed dot on the arc, the far end of its spoke. */
  target: { dot: Point; label: SceneLabel } | null
  /** The limit: a tick across the arc, and the end of its spoke on the arc. */
  limit: { tick: readonly [Point, Point]; spoke: Point; label: SceneLabel } | null
}

/** Everything in the overlay that depends on the patient's numbers. */
export function overlay({ rise, target, limit }: { rise: number; target?: number | null; limit?: number | null }): SceneOverlay {
  const t = target == null ? null : { dot: polar(target), label: label(`Target ${target}°`, polar(target), 16, -26) }
  let l: SceneOverlay['limit'] = null
  if (limit != null) {
    const outer = polar(limit, TICK_TO)
    const close = target != null && Math.abs(limit - target) < CLOSE_DEG
    const words = label(`Limit ${limit}°`, outer, 10, -30, close ? polar(limit, TICK_FAR) : outer)
    // Further out is not always higher (near 90 degrees it is only further right), so the pill is also kept clear above the target's.
    if (close && t) {
      const y = Math.min(words.y, r1(t.label.y - LABEL_HEIGHT - 5))
      words.textY = r1(words.textY + y - words.y)
      words.y = y
    }
    l = { tick: [polar(limit, TICK_FROM), outer], spoke: polar(limit), label: words }
  }
  return { arcEnd: polar(rise), target: t, limit: l }
}

/** How far along the bar under the number a value is, as a CSS length (the bar runs from 0 to 180 degrees). */
export const barAt = (deg: number) => `${r1((Math.min(180, Math.max(0, deg)) / 180) * 100)}%`

/** The exercise the opening and the closing scene show: the first one in the
 *  plan that raises the arm (external rotation turns the forearm, which the
 *  scene cannot show), and flexion when there is none. */
export function sceneExercise(plan: readonly ExercisePlan[] | undefined): Exercise {
  return plan?.find((p) => p.exercise !== 'external_rotation')?.exercise ?? 'flexion'
}

/** A stage with no end is drawn as if it lasted this many weeks. */
const OPEN_STAGE_WEEKS = 12

/** How much of a stage of recovery is behind the patient in week `week`, from 0 to 1. */
export function stageFraction(stage: RoadmapStage, week: number): number {
  const length = (stage.to_week ?? stage.from_week + OPEN_STAGE_WEEKS) - stage.from_week
  if (length <= 0) return 1
  return Math.round(Math.min(1, Math.max(0, (week - stage.from_week) / length)) * 1000) / 1000
}

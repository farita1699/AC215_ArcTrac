import type { Exercise } from '../api/types'
import ExerciseFigure from './ExerciseFigure'
import { useSweep } from './useSweep'

/** The figure of an exercise that shows the movement while `playing`: the arm
 *  lowers to rest and rises again, twice, and then holds still. */
export default function MovingFigure({ exercise, playing, className }: { exercise: Exercise; playing: boolean; className?: string }) {
  const travel = useSweep(playing)
  return <ExerciseFigure exercise={exercise} travel={travel} className={className} />
}

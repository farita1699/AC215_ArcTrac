import { useEffect, useState } from 'react'

/** One lowering and raising of the arm, in milliseconds. */
export const SWEEP_MS = 1800
/** How many times the movement is shown. */
export const SWEEPS = 2

const reducedMotion = () => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** Shows a movement: while `play` is on, the returned share goes from 1 (the arm
 *  raised) down to 0 (at rest) and back, twice, eased at both ends, and then
 *  stays at 1. So it starts and ends on the picture that is there anyway and
 *  nothing jumps. It stays at 1 for someone who asked for reduced motion. */
export function useSweep(play: boolean): number {
  const [travel, setTravel] = useState(1)

  useEffect(() => {
    if (!play || reducedMotion()) return
    let frame = 0
    let start: number | null = null
    const tick = (now: number) => {
      start ??= now
      const turns = (now - start) / SWEEP_MS
      if (turns >= SWEEPS) {
        setTravel(1)
        return
      }
      setTravel((1 + Math.cos(2 * Math.PI * turns)) / 2)
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(frame)
      setTravel(1)
    }
  }, [play])

  return travel
}

import { useCallback, useEffect, useRef, useState } from 'react'

/** Samples a second when a recording is played back: the rate the analysis
 *  reads a recording at (services/cv-pipeline/app/pose.py TARGET_FPS), so the
 *  replay runs at about the speed of the movement. */
export const REPLAY_RATE = 15
/** A longer gap between two screen refreshes counts as this much: coming back
 *  to a tab that was in the background does not skip the rest of the recording,
 *  while a slow screen still plays at the right speed. */
const MAX_STEP_MS = 1000

/** The position in a series of `count` samples that is being looked at, and
 *  playing it back: `toggle` starts and pauses, `seek` goes to a sample and
 *  pauses. Playing stops by itself at the end, and starts over from there. */
export function useReplay(count: number) {
  const [at, setAt] = useState(0)
  const [playing, setPlaying] = useState(false)
  /** The position as a fraction of samples, between screen refreshes. */
  const pos = useRef(0)

  useEffect(() => {
    if (!playing) return
    if (pos.current >= count - 1) pos.current = 0
    let frame = 0
    let last: number | null = null
    const tick = (now: number) => {
      if (last !== null) pos.current += (Math.min(now - last, MAX_STEP_MS) / 1000) * REPLAY_RATE
      last = now
      if (pos.current >= count - 1) {
        pos.current = count - 1
        setAt(count - 1)
        setPlaying(false)
        return
      }
      setAt(Math.floor(pos.current))
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing, count])

  const seek = useCallback((i: number) => {
    pos.current = i
    setAt(i)
    setPlaying(false)
  }, [])
  const toggle = useCallback(() => setPlaying((on) => !on), [])

  return { at, playing, seek, toggle }
}

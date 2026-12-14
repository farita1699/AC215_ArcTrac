import { useEffect, type RefObject } from 'react'

/** How far the arms are raised above level at the top of a page, in degrees:
 *  the upper of the two positions Leonardo drew. */
export const RAISED = 25
/** How far below level they are at the bottom of a long page. */
export const LOWERED = -45

const reducedMotion = () => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** The arms' angle for a share of the way down the page (0 the top, 1 the bottom). */
export function raiseAt(share: number): number {
  return RAISED + (LOWERED - RAISED) * Math.min(1, Math.max(0, share))
}

/** How far down the page the window is. A page shorter than two screens counts
 *  as part of a long one, so a small scroll moves the arms a little and not all
 *  the way. */
export function scrollShare(): number {
  const room = document.documentElement.scrollHeight - window.innerHeight
  return window.scrollY / Math.max(room, window.innerHeight, 1)
}

/** Ties the arms of the background drawing to the page's scrolling: scrolling
 *  down lowers them, scrolling up raises them. The angle is written to the
 *  element as `--raise`, once per screen refresh, so React draws nothing again.
 *  Does nothing while `active` is off or for someone who asked for reduced
 *  motion: the arms then stay raised, as the stylesheet has them. */
export function useScrollRaise(ref: RefObject<HTMLElement | null>, active: boolean): void {
  useEffect(() => {
    const el = ref.current
    if (!active || !el || reducedMotion()) return
    let frame = 0
    const apply = () => {
      frame = 0
      el.style.setProperty('--raise', raiseAt(scrollShare()).toFixed(1))
    }
    const later = () => {
      if (frame === 0) frame = requestAnimationFrame(apply)
    }
    apply()
    window.addEventListener('scroll', later, { passive: true })
    window.addEventListener('resize', later)
    return () => {
      window.removeEventListener('scroll', later)
      window.removeEventListener('resize', later)
      if (frame !== 0) cancelAnimationFrame(frame)
      el.style.removeProperty('--raise')
    }
  }, [ref, active])
}

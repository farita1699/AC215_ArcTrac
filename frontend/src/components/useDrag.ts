import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'

export interface Offset {
  x: number
  y: number
}

interface Box {
  left: number
  top: number
  right: number
  bottom: number
}

/** `want` moved as little as it takes for a box to lie inside `bounds`. `home` is
 *  where the box is with no offset at all. A box larger than the bounds keeps its
 *  top left corner in, which is where its handle is. */
export function keepInside(want: Offset, home: Box, bounds: Box): Offset {
  const fit = (offset: number, start: number, size: number, min: number, max: number) =>
    Math.max(min, Math.min(start + offset, max - size)) - start
  return {
    x: fit(want.x, home.left, home.right - home.left, bounds.left, bounds.right),
    y: fit(want.y, home.top, home.bottom - home.top, bounds.top, bounds.bottom),
  }
}

const STEP_PX = 16
const BIG_STEP_PX = 64
const ARROWS: Partial<Record<string, [number, number]>> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
}

/** Something that floats over its parent and can be moved about inside it: by
 *  dragging its handle (`grip`, with a mouse, a finger or a pen) or with the arrow
 *  keys on a control in it (`onKeyDown`; Shift for larger steps). Put `ref` on the
 *  floating element and shift it by `offset`; it never leaves its parent, also
 *  when the window changes size. An element marked `data-no-drag` inside the
 *  handle (a button, say) does not start a drag. */
export function useDrag<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [offset, setOffset] = useState<Offset>({ x: 0, y: 0 })
  const [dragging, setDragging] = useState(false)
  const at = useRef(offset) // the offset now, for handlers between two renders
  const grab = useRef<{ id: number; x: number; y: number; from: Offset; home: Box; bounds: Box } | null>(null)

  /** Where the element is without its offset, and the room it has. */
  const measure = useCallback(() => {
    const el = ref.current!
    const box = el.getBoundingClientRect()
    const { x, y } = at.current
    return {
      home: { left: box.left - x, top: box.top - y, right: box.right - x, bottom: box.bottom - y },
      bounds: el.parentElement!.getBoundingClientRect(),
    }
  }, [])

  const place = useCallback((next: Offset) => {
    at.current = next
    setOffset(next)
  }, [])

  // The window got smaller, or left full screen: bring it back in.
  useEffect(() => {
    const onResize = () => {
      if (!ref.current) return
      const { home, bounds } = measure()
      place(keepInside(at.current, home, bounds))
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [measure, place])

  const onPointerDown = (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('[data-no-drag]')) return
    // The pointer keeps moving this element also when it gets ahead of it.
    e.currentTarget.setPointerCapture?.(e.pointerId)
    grab.current = { id: e.pointerId, x: e.clientX, y: e.clientY, from: at.current, ...measure() }
    setDragging(true)
  }
  const onPointerMove = (e: PointerEvent<HTMLElement>) => {
    const g = grab.current
    if (!g || g.id !== e.pointerId) return
    place(keepInside({ x: g.from.x + e.clientX - g.x, y: g.from.y + e.clientY - g.y }, g.home, g.bounds))
  }
  const release = (e: PointerEvent<HTMLElement>) => {
    if (grab.current?.id !== e.pointerId) return
    grab.current = null
    setDragging(false)
  }
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const way = ARROWS[e.key]
    if (!way) return
    e.preventDefault()
    const step = e.shiftKey ? BIG_STEP_PX : STEP_PX
    const { home, bounds } = measure()
    place(keepInside({ x: at.current.x + way[0] * step, y: at.current.y + way[1] * step }, home, bounds))
  }

  return {
    ref,
    offset,
    dragging,
    grip: { onPointerDown, onPointerMove, onPointerUp: release, onPointerCancel: release },
    onKeyDown,
  }
}

export type Drag = ReturnType<typeof useDrag>

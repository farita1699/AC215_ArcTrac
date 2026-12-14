import { createContext, useContext, useLayoutEffect } from 'react'

/** How a page tells the signed-in frame (Layout.tsx) that it wants the whole
 *  window. Outside a frame, as in a page's own tests, asking does nothing. */
export const PageFrameContext = createContext<(full: boolean) => void>(() => {})

/** Called by a page that lays itself out from edge to edge, under the
 *  navigation: the frame then gives it no width limit and no padding, and lays
 *  the footer over the end of the page. The frame goes back to normal when the
 *  page is left. Set before the browser paints, so the page never shows padded. */
export function useFullWidth(): void {
  const setFull = useContext(PageFrameContext)
  useLayoutEffect(() => {
    setFull(true)
    return () => setFull(false)
  }, [setFull])
}

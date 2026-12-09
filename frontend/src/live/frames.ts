// "Call me for each new video frame."
//
// The browser's per-frame callback (requestVideoFrameCallback) drives it. That
// callback only fires while the page is being drawn: in testing it went quiet
// in a background tab and in a windowless browser although the video kept
// playing. So a timer takes over whenever the callback has been silent for
// FALLBACK_AFTER_MS, and for good in a browser that does not have the callback.

export const FALLBACK_AFTER_MS = 200
const POLL_MS = 33 // about one camera frame

/** Calls `onFrame` once per new frame of `video`; returns the function that stops it. */
export function onVideoFrames(video: HTMLVideoElement, onFrame: () => void): () => void {
  let stopped = false
  let lastTime = -1
  const supported = typeof video.requestVideoFrameCallback === 'function'
  let lastCallback = supported ? performance.now() : -Infinity

  if (supported) {
    const tick = () => {
      if (stopped) return
      lastCallback = performance.now()
      lastTime = video.currentTime
      onFrame()
      video.requestVideoFrameCallback(tick)
    }
    video.requestVideoFrameCallback(tick)
  }

  const timer = window.setInterval(() => {
    if (performance.now() - lastCallback < FALLBACK_AFTER_MS || video.currentTime === lastTime) return
    lastTime = video.currentTime
    onFrame()
  }, POLL_MS)

  return () => {
    stopped = true
    window.clearInterval(timer)
  }
}

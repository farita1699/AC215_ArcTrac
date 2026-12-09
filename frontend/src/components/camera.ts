// What the two camera views (CameraRecorder, LiveCoach) share: how the camera is
// asked for, what to tell the person when it cannot be had, and how its picture
// is recorded into a clip.

export type Facing = 'user' | 'environment'

export const cameraRequest = (facing: Facing): MediaStreamConstraints => ({
  audio: false,
  video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
})

export function cameraProblem(err: unknown): string {
  const name = err instanceof DOMException ? err.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError')
    return 'The camera is blocked for this site. Allow it in your browser (the camera icon in the address bar), or upload a video file instead.'
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No camera was found on this device. You can upload a video file instead.'
  if (name === 'NotReadableError') return 'The camera is in use by another app. Close that app and try again.'
  return 'The camera could not be started. You can upload a video file instead.'
}

// ---- recording -------------------------------------------------------------------

/** A recording stops by itself here: two minutes is plenty for a set, and keeps the upload small. */
export const MAX_RECORDING_S = 120

// MP4 where the browser can write it (Safari, recent Chrome): every tool reads it.
// WebM otherwise (Firefox).
const TYPES = ['video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']

/** The format to record in: undefined when this browser cannot record at all,
 *  '' when it can but names none of ours (it then picks its own). */
export const pickRecordingType = () =>
  typeof MediaRecorder === 'undefined' ? undefined : (TYPES.find((t) => MediaRecorder.isTypeSupported(t)) ?? '')

/** What a recorder handed over, as a named video file; null when it is empty. */
export function clipFile(chunks: Blob[], type: string): File | null {
  const kind = (type || chunks[0]?.type || 'video/webm').split(';')[0]
  const blob = new Blob(chunks, { type: kind })
  if (blob.size === 0) return null
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  return new File([blob], `arctrac-${stamp}.${kind === 'video/mp4' ? 'mp4' : 'webm'}`, { type: kind })
}

export const startRecorder = (stream: MediaStream, type: string) =>
  new MediaRecorder(stream, type ? { mimeType: type, videoBitsPerSecond: 2_500_000 } : undefined)

export interface ClipRecorder {
  /** Stop and hand over the clip; null when nothing usable was recorded. */
  stop(): Promise<File | null>
  /** Stop and throw the recording away. */
  cancel(): void
}

/** Record a camera stream in the background, for a view that does something
 *  else with the picture meanwhile (live coaching). Null when this browser
 *  cannot record. The recording ends by itself after `maxSeconds` and keeps
 *  what it has. */
export function recordClip(stream: MediaStream, maxSeconds = MAX_RECORDING_S): ClipRecorder | null {
  const type = pickRecordingType()
  if (type === undefined) return null
  const chunks: Blob[] = []
  let recorder: MediaRecorder
  let unwanted = false
  let finished!: (clip: File | null) => void
  const clip = new Promise<File | null>((resolve) => (finished = resolve))
  try {
    recorder = startRecorder(stream, type)
    recorder.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data)
    recorder.onstop = () => finished(unwanted ? null : clipFile(chunks, recorder.mimeType || type))
    recorder.onerror = () => {
      unwanted = true // half a recording is not sent for analysis
      finished(null)
    }
    recorder.start()
  } catch {
    return null
  }
  const halt = () => {
    window.clearTimeout(timer)
    if (recorder.state !== 'inactive') recorder.stop()
  }
  const timer = window.setTimeout(halt, maxSeconds * 1000)
  return {
    stop: () => {
      halt()
      return clip
    },
    cancel: () => {
      unwanted = true
      halt()
    },
  }
}

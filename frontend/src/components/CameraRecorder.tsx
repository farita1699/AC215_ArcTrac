import { useCallback, useEffect, useRef, useState } from 'react'
import { Button, Notice } from './ui'

type Phase = 'off' | 'starting' | 'live' | 'countdown' | 'recording' | 'review'
type Facing = 'user' | 'environment'

const COUNTDOWN_S = 5 // time to step back into the frame
const MAX_S = 120 // a recording stops by itself here

// MP4 where the browser can write it (Safari, recent Chrome): every tool reads it.
// WebM otherwise (Firefox).
const TYPES = ['video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']

const pickType = () =>
  typeof MediaRecorder === 'undefined' ? undefined : (TYPES.find((t) => MediaRecorder.isTypeSupported(t)) ?? '')

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`

function cameraProblem(err: unknown): string {
  const name = err instanceof DOMException ? err.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError')
    return 'The camera is blocked for this site. Allow it in your browser (the camera icon in the address bar), or upload a video file instead.'
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No camera was found on this device. You can upload a video file instead.'
  if (name === 'NotReadableError') return 'The camera is in use by another app. Close that app and try again.'
  return 'The camera could not be started. You can upload a video file instead.'
}

/** Record an exercise with this device's camera: live preview with a framing
 *  guide, a countdown, the recording, then a review with retake. Calls
 *  `onChange` with the finished clip, or null when there is none (yet). */
export default function CameraRecorder({ tip, onChange }: { tip: string; onChange: (clip: File | null) => void }) {
  const [phase, setPhase] = useState<Phase>('off')
  const [stream, setStream] = useState<MediaStream | null>(null)
  const [facing, setFacing] = useState<Facing>('user')
  const [count, setCount] = useState(COUNTDOWN_S)
  const [elapsed, setElapsed] = useState(0)
  const [clipUrl, setClipUrl] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  const preview = useRef<HTMLVideoElement>(null)
  const recorder = useRef<MediaRecorder | null>(null)
  const live = useRef<MediaStream | null>(null) // the same stream, for cleanup outside React's state
  const url = useRef<string | null>(null)

  const supported = typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && pickType() !== undefined

  const stopCamera = useCallback(() => {
    live.current?.getTracks().forEach((t) => t.stop())
    live.current = null
    setStream(null)
  }, [])

  const dropClip = useCallback(() => {
    if (url.current) URL.revokeObjectURL(url.current)
    url.current = null
    setClipUrl(null)
  }, [])

  // Leaving the page turns the camera off and frees the clip.
  useEffect(
    () => () => {
      if (recorder.current && recorder.current.state !== 'inactive') {
        recorder.current.onstop = null
        recorder.current.stop()
      }
      live.current?.getTracks().forEach((t) => t.stop())
      if (url.current) URL.revokeObjectURL(url.current)
    },
    [],
  )

  // Show the stream as soon as both it and the <video> exist.
  useEffect(() => {
    if (preview.current && stream) preview.current.srcObject = stream
  }, [stream, phase])

  const startCamera = async (which: Facing) => {
    setProblem(null)
    setPhase('starting')
    stopCamera()
    try {
      const media = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: which, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
      })
      live.current = media
      setStream(media)
      setFacing(which)
      setPhase('live')
    } catch (err) {
      setProblem(cameraProblem(err))
      setPhase('off')
    }
  }

  const finish = useCallback(
    (chunks: Blob[], type: string) => {
      stopCamera()
      const kind = (type || chunks[0]?.type || 'video/webm').split(';')[0]
      const blob = new Blob(chunks, { type: kind })
      if (blob.size === 0) {
        setProblem('Nothing was recorded. Please try again.')
        setPhase('off')
        return
      }
      const stamp = new Date().toISOString().replace(/[:.]/g, '-')
      const file = new File([blob], `arctrac-${stamp}.${kind === 'video/mp4' ? 'mp4' : 'webm'}`, { type: kind })
      url.current = URL.createObjectURL(blob)
      setClipUrl(url.current)
      setPhase('review')
      onChange(file)
    },
    [onChange, stopCamera],
  )

  const startRecording = useCallback(() => {
    if (!live.current) return
    const type = pickType() ?? ''
    const chunks: Blob[] = []
    try {
      const rec = new MediaRecorder(live.current, type ? { mimeType: type, videoBitsPerSecond: 2_500_000 } : undefined)
      rec.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data)
      rec.onstop = () => finish(chunks, rec.mimeType || type)
      rec.onerror = () => {
        setProblem('The recording stopped unexpectedly. Please try again.')
        stopCamera()
        setPhase('off')
      }
      recorder.current = rec
      rec.start()
      setElapsed(0)
      setPhase('recording')
    } catch {
      setProblem('This browser could not start a recording. You can upload a video file instead.')
      stopCamera()
      setPhase('off')
    }
  }, [finish, stopCamera])

  const stopRecording = useCallback(() => {
    if (recorder.current && recorder.current.state !== 'inactive') recorder.current.stop()
  }, [])

  // Countdown: one tick a second; the tick after "1" starts the recording.
  useEffect(() => {
    if (phase !== 'countdown') return
    const timer = window.setTimeout(() => (count <= 1 ? startRecording() : setCount(count - 1)), 1000)
    return () => window.clearTimeout(timer)
  }, [phase, count, startRecording])

  // Recording clock, with the automatic stop.
  useEffect(() => {
    if (phase !== 'recording') return
    const timer = window.setTimeout(() => (elapsed + 1 >= MAX_S ? stopRecording() : setElapsed(elapsed + 1)), 1000)
    return () => window.clearTimeout(timer)
  }, [phase, elapsed, stopRecording])

  const retake = () => {
    dropClip()
    onChange(null)
    void startCamera(facing)
  }

  if (!supported) {
    return (
      <Notice tone="warn">
        This browser cannot record here (recording needs a recent browser and an https page). Record with your phone's
        camera app and upload the video file instead.
      </Notice>
    )
  }

  const showsCamera = phase === 'live' || phase === 'countdown' || phase === 'recording'

  return (
    <div className="space-y-3">
      {problem && <Notice tone="warn" role="alert">{problem}</Notice>}

      {(phase === 'off' || phase === 'starting') && (
        <div className="flex aspect-video w-full flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-neutral-300 bg-neutral-50 p-4 text-center">
          <p className="max-w-sm text-sm text-neutral-600">
            Prop the device up at about chest height, two to three metres away. The video stays on this device until you
            choose to send it.
          </p>
          <Button onClick={() => void startCamera(facing)} disabled={phase === 'starting'}>
            {phase === 'starting' ? 'Starting the camera…' : 'Turn on the camera'}
          </Button>
        </div>
      )}

      {showsCamera && (
        <div className="relative overflow-hidden rounded-lg bg-black">
          <video
            ref={preview}
            autoPlay
            playsInline
            muted
            className={`aspect-video w-full object-contain ${facing === 'user' ? '-scale-x-100' : ''}`}
          />
          {/* Framing guide: where the head-to-hips view should sit */}
          <div aria-hidden="true" className="pointer-events-none absolute inset-x-[18%] inset-y-[6%] rounded-2xl border-2 border-dashed border-white/70" />
          {phase !== 'recording' && (
            <p className="pointer-events-none absolute inset-x-0 bottom-2 mx-auto w-fit rounded bg-black/60 px-2 py-1 text-xs text-white">
              {tip} Keep head to hips inside the outline.
            </p>
          )}
          {phase === 'countdown' && (
            <div className="absolute inset-0 flex items-center justify-center bg-black/30" role="status" aria-live="assertive">
              <span className="text-7xl font-semibold tabular-nums text-white">{count}</span>
            </div>
          )}
          {phase === 'recording' && (
            <div className="absolute left-2 top-2 flex items-center gap-2 rounded bg-black/60 px-2 py-1 text-xs text-white" role="status">
              <span className="h-2.5 w-2.5 rounded-full bg-red-500" />
              Recording {clock(elapsed)}
            </div>
          )}
        </div>
      )}

      {phase === 'review' && clipUrl && (
        <video src={clipUrl} controls playsInline className="aspect-video w-full rounded-lg bg-black object-contain" />
      )}

      <div className="flex flex-wrap items-center gap-2">
        {phase === 'live' && (
          <>
            <Button onClick={() => { setCount(COUNTDOWN_S); setPhase('countdown') }}>Start recording</Button>
            <Button variant="secondary" onClick={() => void startCamera(facing === 'user' ? 'environment' : 'user')}>
              Switch camera
            </Button>
            <Button variant="quiet" onClick={() => { stopCamera(); setPhase('off') }}>Turn off</Button>
            <span className="text-xs text-neutral-500">Recording starts after a {COUNTDOWN_S} second countdown.</span>
          </>
        )}
        {phase === 'countdown' && <Button variant="secondary" onClick={() => setPhase('live')}>Cancel</Button>}
        {phase === 'recording' && (
          <>
            <Button variant="danger" onClick={stopRecording}>Stop recording</Button>
            <span className="text-xs text-neutral-500">Stops by itself after {clock(MAX_S)}.</span>
          </>
        )}
        {phase === 'review' && (
          <>
            <Button variant="secondary" onClick={retake}>Retake</Button>
            <span className="text-xs text-neutral-500">Watch it back. If your arm is visible the whole time, send it for analysis below.</span>
          </>
        )}
      </div>
    </div>
  )
}

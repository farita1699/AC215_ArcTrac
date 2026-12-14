import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import type { ExercisePlan, LiveSummary, Side } from '../api/types'
import { onVideoFrames } from '../live/frames'
import { otherSide } from '../live/geometry'
import { Announcer } from '../live/announcer'
import { FORM_ORDER, FORM_TITLES, cueMessage, repsNamed, wrongArmWords, type CueTone, type CueWords } from '../live/messages'
import { drawOverlay } from '../live/overlay'
import { hasWebGL, loadPoseTracker, type PoseTracker } from '../live/pose'
import { createSpeaker, rememberVoice, voiceWanted } from '../live/speech'
import { bestPeak, liveSummary } from '../live/summary'
import { paintTrace, pushTrace, type TracePoint } from '../live/trace'
import { LiveTracker, type Cue, type EndReason, type LiveState, type SetupChecks } from '../live/tracker'
import { cameraProblem, cameraRequest, recordClip, type ClipRecorder, type Facing } from './camera'
import Icon from './Icon'
import LivePanel from './LivePanel'
import RepBars from './RepBars'
import { Button, ButtonLink, Notice } from './ui'
import { useDrag } from './useDrag'

/** The colour of the flash for a counted repetition. */
const TICK_RING = { over: 'ring-live-limit', target: 'ring-live-target', short: 'ring-live' } as const

/** The CV service samples uploads at 15 frames a second (pose.py TARGET_FPS);
 *  tracking at the same rate keeps the smoothing, and so the numbers, alike. */
const TRACK_EVERY_MS = 1000 / 15

const NO_TRACKER =
  'Live coaching could not start in this browser. Record with the camera tab or upload a video instead.'
const NO_WEBGL =
  'Live coaching cannot run in this browser: it does not offer the graphics feature (WebGL) that tracking needs. Record with the camera tab or upload a video instead.'
const TRACKER_STOPPED = 'Live coaching stopped unexpectedly. Start it again, or record with the camera tab instead.'

type CheckKey = Exclude<keyof SetupChecks, 'hold'>

/** What the screen shows, rounded: it changes a few times a second, not on every frame. */
interface Hud {
  phase: LiveState['phase']
  cue: Cue
  checks: Record<CheckKey, boolean>
  /** Tenths of the hold that are done. */
  hold: number
  angle: number | null
  reps: number
  /** The top of every finished repetition. */
  peaks: number[]
  targetHits: number
  faults: LiveState['faults']
  /** Whole seconds since the set began. */
  seconds: number
}

const whole = (x: number | null) => (x === null ? null : Math.round(x))

function toHud(s: LiveState, seconds: number): Hud {
  const { person, framed, joints, view, resting, hold } = s.checks
  return {
    phase: s.phase,
    cue: s.cue,
    checks: { person, framed, joints, view, resting },
    hold: Math.floor(hold * 10),
    angle: whole(s.angle),
    reps: s.reps,
    peaks: s.peaks,
    targetHits: s.targetHits,
    faults: s.faults,
    seconds,
  }
}

const sameHud = (a: Hud, b: Hud) => JSON.stringify(a) === JSON.stringify(b)

// On the camera picture, so each has its own solid background.
const toneStyle: Record<CueTone, string> = {
  info: 'bg-black/70 text-white',
  ok: 'bg-teal text-white',
  tip: 'bg-brand text-white',
  warn: 'bg-amber-300 text-amber-950',
  danger: 'bg-red-600 text-white',
}

const stopTracks = (media: MediaStream | null) => media?.getTracks().forEach((t) => t.stop())

/** What the exercise guide says about a coaching point. */
export interface Guidance {
  check: string
  title: string
  cue: string
  /** The short form for the middle of a movement, where the guide has one. */
  live_cue?: string | null
}

const NO_GUIDANCE: Guidance[] = []

const ENDINGS: Record<EndReason, string> = {
  target: 'Set complete',
  pause: 'Set ended after a pause',
  manual: 'Set finished',
  pain: 'Stopped because of pain',
}
/** After a set: what it showed (live estimates), and what to do with its recording. */
function Summary({
  result,
  plan,
  guidance,
  clip,
  onAgain,
  onClose,
}: {
  result: LiveState
  plan: ExercisePlan
  guidance: Guidance[]
  clip: File | null
  onAgain: () => void
  onClose: () => void
}) {
  const { reps, targetHits, faults } = result
  // The repetition the arm was in when the set was stopped is counted, as the report of a recording counts it.
  const shown = result.shownReps ?? reps
  // The numbers as they are stored with a recording, so this panel and the session page read the same.
  const peaks = liveSummary(result, plan).peaks_deg
  const average = peaks.length ? Math.round(peaks.reduce((sum, p) => sum + p, 0) / peaks.length) : null
  const points = FORM_ORDER.filter((check) => faults[check])
  return (
    <div className="space-y-3 rounded-lg border border-line bg-white p-4" role="region" aria-label="Live set summary">
      <h3 className="text-lg font-semibold text-ink">{ENDINGS[result.ended!]}</h3>

      {result.ended === 'pain' && (
        <Notice tone="warn">
          <p>
            Rest your arm. Sharp pain, or pain that does not settle with rest, is worth telling your physical therapist
            or surgeon about, without waiting for your next session.
          </p>
          <div className="mt-2">
            <ButtonLink to="/health" variant="secondary">Log it in a health check-in</ButtonLink>
          </div>
        </Notice>
      )}

      {result.wrongArm && result.side && (
        <Notice tone="warn">
          This set was done with your {result.side} arm, and your profile names the {otherSide(result.side)} shoulder as the
          operated one. Record again with your {otherSide(result.side)} arm, or change the operated shoulder on your{' '}
          <Link to="/profile" className="font-medium underline">profile</Link>.
        </Notice>
      )}

      <p className="font-ui text-sm text-neutral-800">
        <span className="text-2xl font-semibold tabular-nums text-ink">{reps}</span> of {plan.target_reps} repetitions
        {average !== null && (
          <>
            {' · '}best {bestPeak(peaks)}° · average {average}° · target of {plan.target_rom_deg}° reached in {targetHits} of {reps}
          </>
        )}
      </p>
      {reps > shown && (
        <p className="text-sm text-neutral-700">
          The counter showed {shown}. The repetition you were in when the set was stopped is counted too.
        </p>
      )}
      {peaks.length > 0 && (
        <div className="max-w-md">
          <RepBars peaks={peaks} targetDeg={plan.target_rom_deg} limitDeg={plan.max_rom_deg} className="h-20" />
          <p className="mt-1 font-ui text-[0.72rem] text-neutral-500">
            Each bar is one repetition. The dashed line is your target of {plan.target_rom_deg}°
            {plan.max_rom_deg !== null ? `, the dotted line your limit of ${plan.max_rom_deg}°` : ''}.
          </p>
        </div>
      )}

      {points.length > 0 ? (
        <div>
          <h4 className="font-ui text-sm font-semibold text-ink">Worth working on</h4>
          <ul className="mt-1 space-y-1.5 text-sm text-neutral-700">
            {points.map((check) => {
              const guide = guidance.find((g) => g.check === check)
              return (
                <li key={check}>
                  <span className="font-medium text-ink">{guide?.title ?? FORM_TITLES[check]}</span> (in {repsNamed(faults[check]!)}).
                  {guide && <> {guide.cue}</>}
                </li>
              )
            })}
          </ul>
        </div>
      ) : (
        reps > 0 && <p className="text-sm text-neutral-700">No coaching points came up in this set.</p>
      )}

      {clip ? (
        <>
          <Notice tone="info" role="status">
            This set was recorded ({(clip.size / 1_048_576).toFixed(1)} MB) and is still on this device. Choose{' '}
            <strong>Analyse this recording</strong> below to send it for a scored report. The numbers above are live
            estimates; the report measures the recording again.
          </Notice>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={onAgain}>Discard and do another set</Button>
            <Button variant="quiet" onClick={onClose}>Discard and close</Button>
          </div>
        </>
      ) : (
        <>
          <p className="text-xs leading-relaxed text-neutral-500">
            These are live estimates and are not saved. For a scored report, record with the camera tab or upload a video.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={onAgain}>Do another set</Button>
            <Button variant="quiet" onClick={onClose}>Close</Button>
          </div>
        </>
      )}
    </div>
  )
}

/** Live coaching: the patient sees themselves with guide lines for the target
 *  and the limit of their plan, the angle of the arm, a repetition counter and
 *  one instruction at a time, shown large and spoken. It also watches how the
 *  movement is done, and ends the set by itself. The picture is analysed on
 *  this device. The set is recorded on this device too, and `onClip` is given
 *  the clip with what was counted live (or nulls when there is none, or no
 *  longer one), so the page can offer to send it for a scored report. `tip` says
 *  how to stand for this exercise; `guidance` is the exercise guide's advice
 *  for each coaching point. `onActive` is told when the camera picture comes
 *  up and when it goes, so the page can give it the room.
 *
 *  The picture can be put on the whole screen: for someone standing across the
 *  room it is then as large as the device allows. The buttons come with it, in a
 *  bar under the picture, and the live data lies over it in a see-through panel
 *  that can be dragged out of the way or folded up. */
export default function LiveCoach({
  plan,
  tip,
  preferredSide,
  guidance = NO_GUIDANCE,
  onClip,
  onActive,
}: {
  plan: ExercisePlan
  tip: string
  preferredSide?: Side | null
  guidance?: Guidance[]
  onClip?: (clip: File | null, live: LiveSummary | null) => void
  onActive?: (active: boolean) => void
}) {
  const [phase, setPhase] = useState<'off' | 'starting' | 'on' | 'done'>('off')
  const [result, setResult] = useState<LiveState | null>(null)
  const [speaker] = useState(createSpeaker)
  const [voice, setVoice] = useState(voiceWanted)
  const [stream, setStream] = useState<MediaStream | null>(null)
  const [facing, setFacing] = useState<Facing>('user')
  const [problem, setProblem] = useState<string | null>(null)
  const [hud, setHud] = useState<Hud | null>(null)
  const [aspect, setAspect] = useState(16 / 9)
  const [wantsFull, setWantsFull] = useState(false) // the picture on the whole screen, while there is one
  const stage = useRef<HTMLDivElement>(null) // what fills the screen then
  const fullButton = useRef<HTMLButtonElement>(null)
  // The live data panel over the full-screen picture: where it has been dragged to.
  const { ref: floating, offset: floatedBy, grip, onKeyDown: moveByKey, dragging } = useDrag<HTMLDivElement>()

  const video = useRef<HTMLVideoElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const traceCanvas = useRef<HTMLCanvasElement>(null) // the live curve in the data panel
  const history = useRef<TracePoint[]>([]) // the angle over the last seconds, for that curve
  const activeSince = useRef<number | null>(null) // when this set began
  const live = useRef<MediaStream | null>(null) // the same stream, for cleanup outside React's state
  const pose = useRef<PoseTracker | null>(null)
  const tracker = useRef<LiveTracker | null>(null)
  const wake = useRef<WakeLockSentinel | null>(null)
  const lastTracked = useRef(0)
  const mounted = useRef(true)
  const announcer = useRef<Announcer | null>(null)
  const voiceOn = useRef(voice) // for the frame loop, which outlives a render
  const recorder = useRef<ClipRecorder | null>(null)
  const take = useRef(0) // goes up whenever a recording is given up, so a late one is not handed over
  const triedRecording = useRef(false) // one attempt a set: a browser that cannot record is not asked every frame
  const [recording, setRecording] = useState(false)
  const [clip, setClip] = useState<File | null>(null)

  // The guide's own short words for the coaching points, where it has them.
  const words = useMemo<CueWords>(
    () => ({
      ...(preferredSide ? wrongArmWords(preferredSide) : {}),
      ...Object.fromEntries(guidance.flatMap((g) => (g.live_cue ? [[g.check, g.live_cue]] : []))),
    }),
    [guidance, preferredSide],
  )
  const titles = useMemo(() => Object.fromEntries(guidance.map((g) => [g.check, g.title])), [guidance])

  const { target_rom_deg: targetDeg, target_reps: targetReps, max_rom_deg: limitDeg, exercise } = plan
  const mirrored = facing === 'user' // a front camera is shown like a mirror
  const supported = typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia

  const stopCamera = useCallback(() => {
    stopTracks(live.current)
    live.current = null
    setStream(null)
    void wake.current?.release().catch(() => {})
    wake.current = null
  }, [])

  // Leaving the page turns the camera off, frees the model and stops the voice.
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      stopTracks(live.current)
      void wake.current?.release().catch(() => {})
      pose.current?.close()
      pose.current = null
      speaker?.hush()
      recorder.current?.cancel()
    }
  }, [speaker])

  /** Give up the recording: the one being made, and the one of the last set. */
  const dropClip = useCallback(() => {
    take.current += 1
    recorder.current?.cancel()
    recorder.current = null
    triedRecording.current = false
    setRecording(false)
    setClip(null)
    onClip?.(null, null)
  }, [onClip])

  /** Say what this state calls for. It is asked on every state, voice on or
   *  off, so that turning the voice on mid-set does not replay old news. */
  const announce = useCallback(
    (state: LiveState) => {
      const utterance = announcer.current?.next(state, performance.now())
      if (utterance && voiceOn.current) speaker?.say(utterance)
    },
    [speaker],
  )

  /** The set is over: the camera goes off and the summary comes up, with the
   *  recording once the recorder has handed it over. */
  const end = useCallback(
    (state: LiveState) => {
      announce(state)
      const made = recorder.current
      recorder.current = null
      setRecording(false)
      if (made && state.reps > 0) {
        const mine = take.current
        void made.stop().then((file) => {
          if (!file || !mounted.current || take.current !== mine) return
          setClip(file)
          onClip?.(file, liveSummary(state, plan))
        })
      } else {
        made?.cancel() // nothing was counted: there is nothing to analyse
      }
      stopCamera()
      setWantsFull(false) // the summary is read on the page
      setResult(state)
      setPhase('done')
    },
    [announce, stopCamera, onClip, plan],
  )

  const start = async (which: Facing) => {
    setProblem(null)
    // Asked first, so that a browser which cannot track is not asked for its camera.
    if (!pose.current && !hasWebGL()) {
      setProblem(NO_WEBGL)
      return
    }
    setPhase('starting')
    dropClip()
    stopCamera()
    if (voiceOn.current) speaker?.unlock() // while this is still the answer to a tap
    let media: MediaStream
    try {
      media = await navigator.mediaDevices.getUserMedia(cameraRequest(which))
    } catch (err) {
      setProblem(cameraProblem(err))
      setPhase('off')
      return
    }
    try {
      pose.current ??= await loadPoseTracker()
    } catch {
      stopTracks(media)
      setProblem(NO_TRACKER)
      setPhase('off')
      return
    }
    if (!mounted.current) {
      // The page was left while the model was loading.
      stopTracks(media)
      pose.current.close()
      pose.current = null
      return
    }
    live.current = media
    tracker.current = new LiveTracker({ exercise, targetDeg, targetReps, limitDeg, preferredSide })
    announcer.current = new Announcer(targetReps, words)
    announce(tracker.current.state)
    history.current = []
    activeSince.current = null
    setStream(media)
    setFacing(which)
    setHud(toHud(tracker.current.state, 0))
    setResult(null)
    setPhase('on')
    // Keep the screen on: the person is two metres away and not touching it.
    void navigator.wakeLock
      ?.request('screen')
      .then((lock) => {
        wake.current = lock
      })
      .catch(() => {})
  }

  const turnOff = () => {
    dropClip()
    stopCamera()
    speaker?.hush()
    setWantsFull(false)
    setPhase('off')
  }

  /** The Finish button: with something counted it ends the set, otherwise it just turns the camera off. */
  const finish = () => {
    if (tracker.current && tracker.current.state.reps > 0) end(tracker.current.stop('manual'))
    else turnOff()
  }

  const stopForPain = () => {
    if (tracker.current) end(tracker.current.stop('pain'))
  }

  const startOver = () => {
    if (!tracker.current) return
    dropClip() // the next set gets its own recording
    tracker.current.reset()
    announce(tracker.current.state)
    history.current = []
    activeSince.current = null
    setHud(toHud(tracker.current.state, 0))
  }

  const toggleVoice = () => {
    const on = !voice
    voiceOn.current = on
    setVoice(on)
    rememberVoice(on)
    if (on) speaker?.unlock()
    else speaker?.hush()
  }

  /** One video frame: find the person, update the state, redraw the guide lines. */
  const onFrame = useCallback(() => {
    const v = video.current
    const c = canvas.current
    if (!v || !c || !pose.current || !tracker.current || v.videoWidth === 0) return
    const now = performance.now()
    if (now - lastTracked.current < TRACK_EVERY_MS - 4) return // the camera gives 30 a second
    lastTracked.current = now

    let found
    try {
      found = pose.current.detect(v, now)
    } catch {
      // For example a lost graphics context. A fresh start loads the model again.
      pose.current.close()
      pose.current = null
      stopCamera()
      setProblem(TRACKER_STOPPED)
      setWantsFull(false)
      setPhase('off')
      return
    }
    const state = tracker.current.push({ t: now, pose: found, width: v.videoWidth, height: v.videoHeight })
    if (state.phase === 'done') {
      end(state) // the repetitions are done, or nothing has happened for a long while
      return
    }
    announce(state)
    // The set has begun: record it, so that it can be sent for a scored report afterwards.
    if (state.phase === 'active' && !recorder.current && live.current && !triedRecording.current) {
      triedRecording.current = true
      recorder.current = recordClip(live.current)
      setRecording(recorder.current !== null)
    }

    if (c.width !== v.videoWidth || c.height !== v.videoHeight) {
      c.width = v.videoWidth
      c.height = v.videoHeight
      setAspect(v.videoWidth / v.videoHeight)
    }
    const ctx = c.getContext('2d')
    // The picture is often shown smaller than the camera's size; the lines are drawn thicker to match.
    const scale = c.clientWidth > 0 ? c.width / c.clientWidth : 1
    if (ctx) drawOverlay(ctx, c.width, c.height, { pose: found, state, targetDeg, limitDeg, mirrored, scale })

    // The data panel: its curve is drawn here, its numbers go through the HUD.
    pushTrace(history.current, { t: now, angle: state.angle })
    if (traceCanvas.current) paintTrace(traceCanvas.current, history.current, { now, targetDeg, limitDeg })
    if (state.phase === 'active') activeSince.current ??= now
    const seconds = activeSince.current === null ? 0 : Math.floor((now - activeSince.current) / 1000)

    const next = toHud(state, seconds)
    setHud((prev) => (prev && sameHud(prev, next) ? prev : next))
  }, [stopCamera, announce, end, targetDeg, limitDeg, mirrored])

  // Full screen is a way of showing the picture, so it comes and goes with it
  // (and stays through a change of camera, which brings a new picture).
  const full = wantsFull && phase === 'on' && hud !== null

  // Show the stream and follow its frames as soon as both it and the <video> exist.
  // Going to full screen and back moves the picture to another place in the page,
  // which makes a new <video>: it is given the stream again.
  useEffect(() => {
    const v = video.current
    if (phase !== 'on' || !stream || !v) return
    v.srcObject = stream
    return onVideoFrames(v, onFrame)
  }, [phase, stream, onFrame, full])

  // While the picture has the whole screen, the page behind it is out of reach,
  // Escape brings it back, and the browser is asked for its own full screen (no
  // address bar or tabs). A browser that has none, or refuses, still gets the
  // picture over the whole window.
  useEffect(() => {
    if (!full) return
    const page = document.getElementById('root')
    page?.toggleAttribute('inert', true)
    const { overflow } = document.body.style
    document.body.style.overflow = 'hidden'
    void stage.current?.requestFullscreen?.().catch(() => {})
    // Escape in the browser's full screen leaves it without a key event reaching the page.
    const onChange = () => {
      if (!document.fullscreenElement) setWantsFull(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setWantsFull(false)
    }
    document.addEventListener('fullscreenchange', onChange)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('fullscreenchange', onChange)
      document.removeEventListener('keydown', onKey)
      page?.toggleAttribute('inert', false)
      document.body.style.overflow = overflow
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
    }
  }, [full])

  // The button that changed the view is drawn anew with it: the keyboard stays on it.
  const wasFull = useRef(false)
  useEffect(() => {
    if (wasFull.current !== full) fullButton.current?.focus()
    wasFull.current = full
  }, [full])

  // The page makes room for the picture while it is up.
  useEffect(() => {
    onActive?.(phase === 'on')
    return () => onActive?.(false)
  }, [phase, onActive])

  // The person is about to step back from the device: bring the whole picture into view first.
  useEffect(() => {
    if (phase === 'on') video.current?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [phase])

  if (!supported) {
    return (
      <Notice tone="warn">
        This browser cannot use the camera here (it needs a recent browser and an https page). Record with your phone's
        camera app and upload the video file instead.
      </Notice>
    )
  }

  const checklist: [CheckKey, string][] = [
    ['person', 'In the picture'],
    ['framed', 'Head to hips inside the outline'],
    ['joints', 'Shoulder, elbow and hip in view'],
    ['view', exercise === 'flexion' ? 'Standing side-on' : 'Facing the camera'],
    ['resting', 'Arm at your side'],
  ]
  const message = hud ? cueMessage(hud.cue, targetReps, words) : null
  const inSetup = hud?.phase === 'setup'
  const inPosition = hud !== null && checklist.every(([key]) => hud.checks[key])
  // How the repetition just counted went: past the limit, to the target, or short of it.
  const lastPeak = hud?.peaks[hud.peaks.length - 1] ?? 0
  const lastRep = limitDeg !== null && lastPeak >= limitDeg ? 'over' : lastPeak >= targetDeg ? 'target' : 'short'

  // The picture with what sits on it, and the buttons: the same on the page and on the whole screen.
  const picture = hud && (
    <>
      {/* What sits on the picture depends on how wide the picture is (container
          queries): on a small one the numbers shrink and the checklist moves below it. */}
      <div
        className={`@container relative mx-auto ${full ? '' : 'w-full'}`}
        style={full ? { width: `min(100cqw, calc(100cqh * ${aspect}))` } : { maxWidth: `calc(75vh * ${aspect})` }}
      >
        <div className="relative overflow-hidden rounded-lg bg-black" style={{ aspectRatio: String(aspect) }}>
          <video ref={video} autoPlay playsInline muted className={`h-full w-full object-cover ${mirrored ? '-scale-x-100' : ''}`} />
          <canvas ref={canvas} aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full" />

          {/* A repetition was counted: the frame lights up once, green when it reached the target
              and red when it went past the limit. It can be seen from across the room, where the
              numbers cannot. */}
          {hud.reps > 0 && (
            <div
              key={hud.reps}
              aria-hidden="true"
              data-rep-tick={lastRep}
              className={`pointer-events-none absolute inset-0 animate-flash rounded-lg opacity-0 ring-8 ring-inset ${TICK_RING[lastRep]}`}
            />
          )}

          {recording && (
            <div className="absolute left-1/2 top-1.5 flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-black/70 px-2 py-0.5 font-ui text-[0.7rem] font-medium text-white @lg:top-2">
              <span aria-hidden="true" className="h-2 w-2 rounded-full bg-red-500" />
              Recording
            </div>
          )}

          {inSetup ? (
            // Framing guide: where the head-to-hips view should sit
            <div
              aria-hidden="true"
              className={`pointer-events-none absolute inset-x-[18%] inset-y-[6%] rounded-2xl border-2 border-dashed ${inPosition ? 'border-teal' : 'border-white/70'}`}
            />
          ) : (
            <div role="status" aria-label="Repetitions" className="absolute left-1.5 top-1.5 rounded-lg bg-black/70 px-2 py-1 font-ui text-xs text-white @lg:left-2 @lg:top-2 @lg:px-3 @lg:py-1.5 @lg:text-sm @5xl:text-base">
              {/* Drawn afresh for every count, so the number pops each time it goes up. */}
              <span key={hud.reps} className={`inline-block text-xl font-semibold tabular-nums @lg:text-3xl @5xl:text-5xl ${hud.reps > 0 ? 'animate-pop' : ''}`}>
                {hud.reps}
              </span>{' '}
              of {targetReps} reps
            </div>
          )}

          {hud.angle !== null && (
            <div className="absolute right-1.5 top-1.5 rounded-lg bg-black/70 px-2 py-1 text-right font-ui text-white @lg:right-2 @lg:top-2 @lg:px-3 @lg:py-1.5">
              <div className="text-xl font-semibold leading-none tabular-nums @lg:text-3xl @5xl:text-5xl">{hud.angle}°</div>
              <div className="mt-0.5 text-[0.65rem] text-white/80 @lg:text-[0.7rem]">live estimate</div>
            </div>
          )}

          {message && (
            <div className={`absolute inset-x-1.5 bottom-1.5 rounded-lg px-2.5 py-1.5 font-ui text-sm font-semibold @lg:inset-x-2 @lg:bottom-2 @lg:px-3 @lg:py-2 @lg:text-lg @5xl:px-4 @5xl:py-3 @5xl:text-2xl ${toneStyle[message.tone]}`}>
              <p role="status">{message.text}</p>
              {hud.cue === 'hold_still' && (
                <div
                  role="progressbar"
                  aria-label="Holding still"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={hud.hold * 10}
                  className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-white/25"
                >
                  <div className="h-full rounded-full bg-teal transition-[width] duration-100 ease-linear" style={{ width: `${hud.hold * 10}%` }} />
                </div>
              )}
            </div>
          )}
        </div>

        {inSetup && (
          <ul
            aria-label="Getting into position"
            className={
              full
                ? 'absolute left-2 top-2 space-y-0.5 rounded-lg bg-black/70 px-2.5 py-2 font-ui text-xs text-white @5xl:text-sm'
                : 'mt-2 flex flex-wrap gap-x-4 gap-y-1 rounded-lg bg-neutral-900 px-2.5 py-2 font-ui text-xs text-white @lg:absolute @lg:left-2 @lg:top-2 @lg:mt-0 @lg:block @lg:space-y-0.5 @lg:bg-black/70'
            }
          >
            {checklist.map(([key, label]) => (
              <li key={key} className={`flex items-center gap-1.5 ${hud.checks[key] ? '' : 'text-white/75'}`}>
                <span aria-hidden="true" className="inline-flex w-3.5 justify-center">
                  {hud.checks[key] ? <Icon name="check" size={14} /> : <span className="h-1.5 w-1.5 rounded-full bg-white/60" />}
                </span>
                {label}
                <span className="sr-only">{hud.checks[key] ? ': done' : ': not yet'}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  )
  const controls = hud && (
    <div className={full ? 'flex shrink-0 flex-wrap items-center justify-center gap-2 bg-frame px-3 py-2.5' : 'flex flex-wrap items-center gap-2'}>
      <Button variant="danger" onClick={stopForPain} className={full ? '' : 'w-full sm:w-auto'}>
        Stop, I feel pain
      </Button>
      <Button variant="secondary" onClick={finish}>{hud.reps > 0 ? 'Finish set' : 'Turn off'}</Button>
      <Button variant="secondary" onClick={startOver}>Start over</Button>
      <Button variant="secondary" onClick={() => void start(mirrored ? 'environment' : 'user')}>
        Switch camera
      </Button>
      {speaker && (
        // On the dark bar the quiet style would not show.
        <Button variant={full ? 'secondary' : 'quiet'} onClick={toggleVoice} pressed={voice}>
          {voice ? 'Voice on' : 'Voice off'}
        </Button>
      )}
      <Button ref={fullButton} variant="secondary" onClick={() => setWantsFull(!full)}>
        <Icon name={full ? 'shrink' : 'expand'} size={16} />
        {full ? 'Exit full screen' : 'Full screen'}
      </Button>
    </div>
  )

  return (
    <div className="space-y-3">
      {problem && <Notice tone="warn" role="alert">{problem}</Notice>}

      {phase === 'done' && result && (
        <Summary
          result={result}
          plan={plan}
          guidance={guidance}
          clip={clip}
          onAgain={() => void start(facing)}
          onClose={() => {
            dropClip()
            setPhase('off')
          }}
        />
      )}

      {(phase === 'off' || phase === 'starting') && (
        <div className="flex aspect-video max-h-80 w-full flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-neutral-300 bg-neutral-50 p-4 text-center">
          <p className="max-w-md text-sm text-neutral-600">
            Prop the device up at about chest height, two to three metres away. You will see yourself with a line for
            your target of {targetDeg}°{limitDeg !== null ? ` and one for your limit of ${limitDeg}°` : ''}.
            {speaker ? ' Instructions are shown large and spoken, so turn the sound up.' : ''} The picture is analysed
            on this device. The set is recorded on this device too, and sent only if you choose to afterwards.
          </p>
          <Button onClick={() => void start(facing)} disabled={phase === 'starting'}>
            {phase === 'starting' ? 'Starting live coaching…' : 'Start live coaching'}
          </Button>
        </div>
      )}

      {phase === 'on' && hud && !full && (
        // The picture and its buttons, with the live data beside them where there is room and under them where there is not.
        <div className="@container/live">
          <div className="grid items-start gap-3 @4xl/live:grid-cols-[minmax(0,1fr)_17rem]">
            <div className="min-w-0 space-y-3">
              {picture}
              {controls}
              <p className="text-xs leading-relaxed text-neutral-500">
                {tip} The set ends by itself after your {targetReps} repetitions, or after a long pause.{' '}
                {recording
                  ? 'It is being recorded on this device; afterwards you choose whether to send it for a scored report.'
                  : 'For a scored report, record with the camera tab or upload a video.'}
              </p>
            </div>
            <LivePanel data={hud} targetDeg={targetDeg} targetReps={targetReps} limitDeg={limitDeg} titles={titles} trace={traceCanvas} />
          </div>
        </div>
      )}

      {full &&
        // On the body, over everything: nothing around the card it came from can clip it or hold it in place.
        createPortal(
          <div ref={stage} role="dialog" aria-modal="true" aria-label="Live coaching, full screen" className="fixed inset-0 z-[100] flex flex-col bg-black">
            {/* The picture as large as fits, measured against this box (container units). */}
            <div className="relative min-h-0 flex-1 [container-type:size]">
              <div className="grid h-full place-items-center">{picture}</div>
              <div
                ref={floating}
                // At the side, under the angle in the corner. Held by its top, so that folding it leaves its title bar where it is.
                className="absolute right-3 top-24 w-[min(17rem,calc(100%-1.5rem))]"
                style={{ transform: `translate3d(${floatedBy.x}px, ${floatedBy.y}px, 0)` }}
              >
                <LivePanel data={hud} targetDeg={targetDeg} targetReps={targetReps} limitDeg={limitDeg} titles={titles} trace={traceCanvas} float={{ grip, onKeyDown: moveByKey, dragging }} />
              </div>
            </div>
            {controls}
          </div>,
          document.body,
        )}
    </div>
  )
}

// Spike only: how fast does pose tracking run in this browser while the camera
// is being recorded? Answers the go/no-go question for the live coaching mode
// (enough tracked frames per second on a phone) and which model to ship.
// Not part of the app: nothing under src/ imports it, and `npm run build` skips it.

import { FilesetResolver, PoseLandmarker, type NormalizedLandmark } from '@mediapipe/tasks-vision'

type Model = 'full' | 'lite'
type Delegate = 'GPU' | 'CPU'
type Side = 'left' | 'right'

interface Config {
  model: Model
  delegate: Delegate
}

interface Result extends Config {
  ok: boolean
  error?: string
  loadMs?: number // wasm + model fetch and set-up
  firstMs?: number // first inference (shader compile, graph warm-up)
  medianMs?: number
  p95Ms?: number
  maxMs?: number
  trackedPerS?: number
  cameraPerS?: number
  stalls?: number // gaps over STALL_MS between two inferences
  timerFrames?: number // frames the fallback timer had to deliver (see onFrames)
  personShare?: number
  armShare?: number // frames with shoulder, elbow and hip of the moving arm visible
  side?: Side
  peakDeg?: number
  minDeg?: number
  samples?: number
  clipMb?: number
}

const MATRIX: Config[] = [
  { model: 'full', delegate: 'GPU' },
  { model: 'lite', delegate: 'GPU' },
  { model: 'full', delegate: 'CPU' },
  { model: 'lite', delegate: 'CPU' },
]

const TARGET_FPS = 15 // services/cv-pipeline/app/pose.py samples uploads at this rate
const FRAME_BUDGET_MS = 1000 / TARGET_FPS
const WARMUP_MS = 1500
const STALL_MS = 150
const MIN_VISIBILITY = 0.5 // services/cv-pipeline/app/analysis.py
// services/cv-pipeline/app/angles.py
const LANDMARKS: Record<Side, { shoulder: number; elbow: number; wrist: number; hip: number }> = {
  left: { shoulder: 11, elbow: 13, wrist: 15, hip: 23 },
  right: { shoulder: 12, elbow: 14, wrist: 16, hip: 24 },
}
// src/components/CameraRecorder.tsx
const RECORDER_TYPES = ['video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
const RECORDER_BITS = 2_500_000

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const video = el<HTMLVideoElement>('video')
const overlay = el<HTMLCanvasElement>('overlay')
const hud = el<HTMLDivElement>('hud')
const status = el<HTMLParagraphElement>('status')
const rows = el<HTMLTableSectionElement>('rows')
const json = el<HTMLTextAreaElement>('json')
const runButton = el<HTMLButtonElement>('run')
const stopButton = el<HTMLButtonElement>('stop')
const sourceSelect = el<HTMLSelectElement>('source')
const secondsSelect = el<HTMLSelectElement>('seconds')
const recordBox = el<HTMLInputElement>('record')
const capBox = el<HTMLInputElement>('cap')

// ?source=clip&seconds=8&auto=1 starts a run without a tap (for scripted runs);
// ?only=full-GPU,lite-GPU limits it to those runs.
const params = new URLSearchParams(location.search)
const only = params.get('only')?.split(',')
const matrix = only ? MATRIX.filter((c) => only.includes(`${c.model}-${c.delegate}`)) : MATRIX

const results: Result[] = []
let env: Record<string, unknown> = {}
let running = false
let abort = false

const round = (x: number, digits = 1) => Number(x.toFixed(digits))
const name = (c: Config) => `${c.model} ${c.delegate}`

/** Arm elevation in degrees, as elevation_angle() in angles.py: the angle at the
 *  shoulder between the trunk (to the hip) and the upper arm (to the elbow), in pixels. */
function elevation(lm: NormalizedLandmark[], side: Side, w: number, h: number): number | null {
  const i = LANDMARKS[side]
  const joints = [lm[i.shoulder], lm[i.elbow], lm[i.hip]]
  if (joints.some((p) => (p.visibility ?? 0) < MIN_VISIBILITY)) return null
  const [s, e, hip] = joints.map((p) => [p.x * w, p.y * h])
  const trunk = [hip[0] - s[0], hip[1] - s[1]]
  const arm = [e[0] - s[0], e[1] - s[1]]
  const n1 = Math.hypot(trunk[0], trunk[1])
  const n2 = Math.hypot(arm[0], arm[1])
  if (n1 === 0 || n2 === 0) return null
  const cos = (trunk[0] * arm[0] + trunk[1] * arm[1]) / (n1 * n2)
  return (Math.acos(Math.min(1, Math.max(-1, cos))) * 180) / Math.PI
}

function draw(lm: NormalizedLandmark[] | undefined) {
  const w = video.videoWidth
  const h = video.videoHeight
  if (overlay.width !== w || overlay.height !== h) {
    overlay.width = w
    overlay.height = h
  }
  const ctx = overlay.getContext('2d')
  if (!ctx) return
  ctx.clearRect(0, 0, w, h)
  if (!lm) return
  ctx.lineWidth = Math.max(3, w / 200)
  ctx.lineCap = 'round'
  ctx.strokeStyle = '#85b7eb'
  ctx.fillStyle = '#e6f1fb'
  for (const side of ['left', 'right'] as const) {
    const i = LANDMARKS[side]
    for (const chain of [[i.hip, i.shoulder, i.elbow, i.wrist]]) {
      ctx.beginPath()
      chain.forEach((j, k) => (k === 0 ? ctx.moveTo(lm[j].x * w, lm[j].y * h) : ctx.lineTo(lm[j].x * w, lm[j].y * h)))
      ctx.stroke()
      for (const j of chain) {
        ctx.beginPath()
        ctx.arc(lm[j].x * w, lm[j].y * h, ctx.lineWidth, 0, 2 * Math.PI)
        ctx.fill()
      }
    }
  }
}

/** Calls `onFrame` once for each new video frame; returns a function that stops it.
 *
 *  The browser's per-frame callback drives it. That callback only fires while
 *  the page is being drawn: it stopped after a few seconds in headless Chrome
 *  and never fired in a background tab, although the video kept playing. So a
 *  timer takes over whenever the callback has been silent for FALLBACK_AFTER_MS
 *  (and for good in a browser without the callback), and `onFrame` is told. */
const FALLBACK_AFTER_MS = 200
function onFrames(onFrame: (viaTimer: boolean) => void): () => void {
  let stopped = false
  let lastCallback = 'requestVideoFrameCallback' in video ? performance.now() : -Infinity
  let lastTime = -1
  if ('requestVideoFrameCallback' in video) {
    const tick = () => {
      if (stopped) return
      lastCallback = performance.now()
      lastTime = video.currentTime
      onFrame(false)
      video.requestVideoFrameCallback(tick)
    }
    video.requestVideoFrameCallback(tick)
  }
  const timer = window.setInterval(() => {
    const v = video as HTMLVideoElement
    if (stopped || performance.now() - lastCallback < FALLBACK_AFTER_MS || v.currentTime === lastTime) return
    lastTime = v.currentTime
    onFrame(true)
  }, 33)
  return () => {
    stopped = true
    window.clearInterval(timer)
  }
}

function startRecorder(stream: MediaStream | null) {
  if (!stream || typeof MediaRecorder === 'undefined') return null
  const type = RECORDER_TYPES.find((t) => MediaRecorder.isTypeSupported(t))
  const chunks: Blob[] = []
  const rec = new MediaRecorder(stream, type ? { mimeType: type, videoBitsPerSecond: RECORDER_BITS } : undefined)
  rec.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data)
  }
  rec.start()
  return {
    type: rec.mimeType || type || 'browser default',
    stop: () =>
      new Promise<number>((resolve) => {
        rec.onstop = () => resolve(chunks.reduce((bytes, c) => bytes + c.size, 0))
        rec.stop()
      }),
  }
}

async function openSource(kind: string): Promise<MediaStream | null> {
  if (kind === 'clip') {
    video.srcObject = null
    video.src = '/spike-clips/clip.mp4'
    video.loop = true
    await video.play()
    const capture = (video as HTMLVideoElement & { captureStream?: () => MediaStream }).captureStream
    return capture ? capture.call(video) : null
  }
  // The same request as CameraRecorder.tsx.
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: kind === 'camera-environment' ? 'environment' : 'user', width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
  })
  video.removeAttribute('src')
  video.srcObject = stream
  await video.play()
  return stream
}

function closeSource(stream: MediaStream | null) {
  stream?.getTracks().forEach((t) => t.stop())
  video.pause()
  video.srcObject = null
  video.removeAttribute('src')
}

function graphics(): string {
  const gl = document.createElement('canvas').getContext('webgl2')
  if (!gl) return 'no WebGL2'
  const info = gl.getExtension('WEBGL_debug_renderer_info')
  return String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER))
}

async function runOne(cfg: Config, seconds: number, cap: boolean, stream: MediaStream | null, record: boolean): Promise<Result> {
  const loadStart = performance.now()
  const fileset = await FilesetResolver.forVisionTasks('/mediapipe/wasm')
  const landmarker = await PoseLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: `/models/pose_landmarker_${cfg.model}.task`, delegate: cfg.delegate },
    runningMode: 'VIDEO',
    numPoses: 1,
  })
  const loadMs = performance.now() - loadStart
  const recorder = record ? startRecorder(stream) : null
  if (recorder) env.recorderType = recorder.type

  const times: number[] = []
  const angles: Record<Side, number[]> = { left: [], right: [] }
  let firstMs: number | undefined
  let begin = 0
  let measureStart = 0
  let measureEnd = 0
  let lastDetect = 0
  let cameraFrames = 0
  let stalls = 0
  let timerFrames = 0
  let withPerson = 0

  try {
    await new Promise<void>((resolve, reject) => {
      const watchdog = window.setTimeout(
        () => finish(new Error('the video stopped playing')),
        WARMUP_MS + seconds * 1000 + 10_000,
      )
      const stopFrames = onFrames((viaTimer) => {
        try {
          frame(viaTimer)
        } catch (err) {
          finish(err)
        }
      })
      function finish(err?: unknown) {
        window.clearTimeout(watchdog)
        stopFrames()
        if (err) reject(err instanceof Error ? err : new Error(String(err)))
        else resolve()
      }
      function frame(viaTimer: boolean) {
        const now = performance.now()
        if (begin === 0) begin = now
        const measuring = now - begin >= WARMUP_MS
        if (measuring && measureStart === 0) measureStart = now
        if (measuring) cameraFrames++
        if (measuring && viaTimer) timerFrames++
        if (abort || (measuring && now - measureStart >= seconds * 1000)) {
          measureEnd = now
          finish()
          return
        }
        if (cap && lastDetect !== 0 && now - lastDetect < FRAME_BUDGET_MS - 4) return

        const t = performance.now()
        const found = landmarker.detectForVideo(video, t)
        const took = performance.now() - t
        firstMs ??= took
        const lm = found.landmarks[0]
        const deg = { left: null as number | null, right: null as number | null }
        if (lm) {
          deg.left = elevation(lm, 'left', video.videoWidth, video.videoHeight)
          deg.right = elevation(lm, 'right', video.videoWidth, video.videoHeight)
        }
        if (measuring) {
          times.push(took)
          if (lastDetect !== 0 && t - lastDetect > STALL_MS) stalls++
          if (lm) withPerson++
          if (deg.left !== null) angles.left.push(deg.left)
          if (deg.right !== null) angles.right.push(deg.right)
        }
        lastDetect = t
        draw(lm)
        const show = (x: number | null) => (x === null ? ' --' : `${x.toFixed(0).padStart(3)}°`)
        hud.textContent = `${name(cfg)}  ${took.toFixed(0).padStart(3)} ms\nleft ${show(deg.left)}  right ${show(deg.right)}`
      }
    })
  } finally {
    landmarker.close()
  }
  const clipBytes = recorder ? await recorder.stop() : undefined

  if (times.length === 0) throw new Error('no frame was measured')
  const sorted = [...times].sort((a, b) => a - b)
  const elapsedS = (measureEnd - measureStart) / 1000
  const range = (a: number[]) => (a.length ? Math.max(...a) - Math.min(...a) : -1)
  const side: Side = range(angles.left) >= range(angles.right) ? 'left' : 'right' // active_side() in angles.py
  const moved = angles[side]
  return {
    ...cfg,
    ok: true,
    loadMs: round(loadMs, 0),
    firstMs: round(firstMs ?? 0, 0),
    medianMs: round(sorted[Math.floor(sorted.length / 2)]),
    p95Ms: round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))]),
    maxMs: round(sorted[sorted.length - 1]),
    trackedPerS: round(times.length / elapsedS),
    cameraPerS: round(cameraFrames / elapsedS),
    stalls,
    timerFrames,
    personShare: round(withPerson / times.length, 2),
    armShare: round(moved.length / times.length, 2),
    side,
    peakDeg: moved.length ? round(Math.max(...moved)) : undefined,
    minDeg: moved.length ? round(Math.min(...moved)) : undefined,
    samples: times.length,
    clipMb: clipBytes === undefined ? undefined : round(clipBytes / 1_048_576, 2),
  }
}

function render() {
  rows.replaceChildren(
    ...results.map((r) => {
      const tr = document.createElement('tr')
      const cell = (text: string | number | undefined, tone?: 'good' | 'bad') => {
        const td = document.createElement('td')
        td.textContent = text === undefined ? '–' : String(text)
        if (tone) td.className = tone
        tr.append(td)
      }
      cell(name(r))
      if (!r.ok) {
        cell(`failed: ${r.error}`, 'bad')
        ;(tr.lastChild as HTMLTableCellElement).colSpan = 13
        return tr
      }
      cell(r.loadMs)
      cell(r.firstMs)
      cell(r.medianMs)
      cell(r.p95Ms, (r.p95Ms ?? Infinity) <= FRAME_BUDGET_MS ? 'good' : 'bad')
      cell(r.maxMs)
      cell(r.trackedPerS, (r.trackedPerS ?? 0) >= 12 ? 'good' : 'bad')
      cell(r.cameraPerS)
      cell(r.stalls)
      cell(r.timerFrames, r.timerFrames ? 'bad' : undefined)
      cell(r.personShare === undefined ? undefined : Math.round(r.personShare * 100))
      cell(r.armShare === undefined ? undefined : Math.round(r.armShare * 100))
      cell(r.peakDeg)
      cell(r.clipMb)
      return tr
    }),
  )
  json.value = JSON.stringify({ env, results }, null, 1)
}

async function runAll() {
  if (running) return
  running = true
  abort = false
  runButton.disabled = true
  stopButton.disabled = false
  results.length = 0
  const seconds = Number(secondsSelect.value)
  const source = sourceSelect.value
  let stream: MediaStream | null = null
  let lock: { release: () => Promise<void> } | null = null
  try {
    status.textContent = 'Starting the video…'
    stream = await openSource(source)
    lock = (await navigator.wakeLock?.request('screen').catch(() => null)) ?? null
    env = {
      library: '@mediapipe/tasks-vision 1.3.0',
      userAgent: navigator.userAgent,
      cores: navigator.hardwareConcurrency,
      memoryGb: (navigator as Navigator & { deviceMemory?: number }).deviceMemory,
      screen: `${screen.width}x${screen.height} @${devicePixelRatio}`,
      graphics: graphics(),
      source,
      video: `${video.videoWidth}x${video.videoHeight}`,
      secondsPerRun: seconds,
      cappedAt15: capBox.checked,
      recording: recordBox.checked && stream !== null,
      pageVisible: document.visibilityState,
      when: new Date().toISOString(),
    }
    for (const cfg of matrix) {
      if (abort) break
      status.textContent = `Running ${name(cfg)} (${results.length + 1} of ${matrix.length})…`
      try {
        results.push(await runOne(cfg, seconds, capBox.checked, stream, recordBox.checked))
      } catch (err) {
        results.push({ ...cfg, ok: false, error: err instanceof Error ? err.message : String(err) })
      }
      render()
    }
    status.textContent = abort ? 'Stopped.' : 'Done. Use "Copy results" and paste them back.'
  } catch (err) {
    status.textContent = `Could not start: ${err instanceof Error ? err.message : String(err)}`
  } finally {
    closeSource(stream)
    await lock?.release().catch(() => {})
    draw(undefined)
    hud.textContent = ''
    running = false
    runButton.disabled = false
    stopButton.disabled = true
    Object.assign(window, { __spike: { env, results, done: true } })
  }
}

runButton.addEventListener('click', () => void runAll())
stopButton.addEventListener('click', () => {
  abort = true
})
el<HTMLButtonElement>('copy').addEventListener('click', () => {
  json.select()
  void navigator.clipboard?.writeText(json.value).catch(() => {})
})

if (params.has('source')) sourceSelect.value = params.get('source')!
if (params.has('seconds')) secondsSelect.value = params.get('seconds')!
if (params.get('record') === '0') recordBox.checked = false
if (params.get('cap') === '0') capBox.checked = false
if (params.has('auto')) void runAll()

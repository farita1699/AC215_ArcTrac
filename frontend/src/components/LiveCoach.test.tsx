import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentProps } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { onVideoFrames } from '../live/frames'
import type { Pose } from '../live/geometry'
import { drawOverlay } from '../live/overlay'
import { hasWebGL, loadPoseTracker } from '../live/pose'
import { paintTrace } from '../live/trace'
import { DONE_REST_MS, HOLD_MS, PAUSE_END_MS } from '../live/tracker'
import { makePlan } from '../test/fixtures'
import { makePose, type PoseSpec } from '../test/pose'
import LiveCoach from './LiveCoach'

// jsdom has no camera, no pose model, no video frames and no canvas. The model,
// the frame loop and the drawing have their own tests (src/live); here they are
// stand-ins, and the real tracker turns made-up poses into what the screen says.
vi.mock('../live/pose', () => ({ loadPoseTracker: vi.fn(), hasWebGL: vi.fn() }))
vi.mock('../live/frames', () => ({ onVideoFrames: vi.fn() }))
vi.mock('../live/overlay', async (original) => ({ ...(await original<typeof import('../live/overlay')>()), drawOverlay: vi.fn() }))
vi.mock('../live/trace', async (original) => ({ ...(await original<typeof import('../live/trace')>()), paintTrace: vi.fn() }))

const STEP = 1000 / 15 // the rate the app tracks at

const plan = makePlan({ exercise: 'abduction', target_rom_deg: 90, target_reps: 2, max_rom_deg: 120 })

function makeStream() {
  const track = { stop: vi.fn() }
  return { stream: { getTracks: () => [track] } as unknown as MediaStream, track }
}

function makeModel() {
  return { backend: 'GPU' as const, detect: vi.fn<(video: HTMLVideoElement, t: number) => Pose | null>(() => null), close: vi.fn() }
}

const getUserMedia = vi.fn<(constraints: MediaStreamConstraints) => Promise<MediaStream>>()
const videoSize = { width: 1280, height: 720 }
const videoWidth = Object.getOwnPropertyDescriptor(HTMLVideoElement.prototype, 'videoWidth')!
const videoHeight = Object.getOwnPropertyDescriptor(HTMLVideoElement.prototype, 'videoHeight')!

let clock = 0
let camera = makeStream()
let model = makeModel()
/** What the page asked to be called with on every video frame, newest last. */
let frameCallbacks: (() => void)[] = []
const stopFrames = vi.fn()
const context = {} as CanvasRenderingContext2D

beforeEach(() => {
  clock = 0
  camera = makeStream()
  model = makeModel()
  frameCallbacks = []
  videoSize.width = 1280
  videoSize.height = 720
  stopFrames.mockReset()
  getUserMedia.mockReset().mockImplementation(() => Promise.resolve(camera.stream))
  vi.mocked(loadPoseTracker).mockReset().mockImplementation(() => Promise.resolve(model))
  vi.mocked(hasWebGL).mockReset().mockReturnValue(true)
  vi.mocked(drawOverlay).mockReset()
  vi.mocked(paintTrace).mockReset()
  vi.mocked(onVideoFrames)
    .mockReset()
    .mockImplementation((_video, onFrame) => {
      frameCallbacks.push(onFrame)
      return stopFrames
    })
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true })
  Object.defineProperty(HTMLVideoElement.prototype, 'videoWidth', { get: () => videoSize.width, configurable: true })
  Object.defineProperty(HTMLVideoElement.prototype, 'videoHeight', { get: () => videoSize.height, configurable: true })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context)
  vi.spyOn(performance, 'now').mockImplementation(() => clock)
})

afterEach(() => {
  Reflect.deleteProperty(navigator, 'mediaDevices')
  Reflect.deleteProperty(navigator, 'wakeLock')
  Reflect.deleteProperty(window, 'speechSynthesis')
  localStorage.clear()
  FakeRecorder.made = []
  FakeRecorder.stopsByItself = true
  Object.defineProperty(HTMLVideoElement.prototype, 'videoWidth', videoWidth)
  Object.defineProperty(HTMLVideoElement.prototype, 'videoHeight', videoHeight)
})

function show(props: Partial<ComponentProps<typeof LiveCoach>> = {}) {
  // The summary of a set links to the health check-in, so the page needs a router.
  return render(
    <MemoryRouter>
      <LiveCoach plan={plan} tip="Face the camera." {...props} />
    </MemoryRouter>,
  )
}

// Nor can it record. This recorder hands over its data when it is stopped, or,
// with `stopsByItself` off, when the test says so (a browser takes a moment).
class FakeRecorder {
  static made: FakeRecorder[] = []
  static stopsByItself = true
  static isTypeSupported = (type: string) => type === 'video/webm'

  state: 'inactive' | 'recording' = 'inactive'
  mimeType: string
  stream: MediaStream
  ondataavailable: ((event: { data: Blob }) => void) | null = null
  onstop: (() => void) | null = null
  onerror: (() => void) | null = null

  constructor(stream: MediaStream, options?: { mimeType?: string }) {
    this.stream = stream
    this.mimeType = options?.mimeType ?? ''
    FakeRecorder.made.push(this)
  }
  start() {
    this.state = 'recording'
  }
  stop() {
    this.state = 'inactive'
    if (FakeRecorder.stopsByItself) this.handOver()
  }
  handOver() {
    this.ondataavailable?.({ data: new Blob([new Uint8Array(2 * 1_048_576)], { type: 'video/webm' }) })
    this.onstop?.()
  }
}

const giveBrowserARecorder = () => vi.stubGlobal('MediaRecorder', FakeRecorder)

// jsdom cannot speak either. This stands in for the browser's voice and writes down what it said.
class FakeUtterance {
  lang = ''
  volume = 1
  text: string
  constructor(text: string) {
    this.text = text
  }
}

function giveBrowserAVoice() {
  const synth = { pending: false, speak: vi.fn<(utterance: FakeUtterance) => void>(), cancel: vi.fn() }
  vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance)
  Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true })
  /** Everything said aloud so far (the silent unlocking word is left out). */
  const said = () => synth.speak.mock.calls.map(([u]) => u).filter((u) => u.volume > 0).map((u) => u.text)
  return { synth, said }
}

const startButton = () => screen.getByRole('button', { name: 'Start live coaching' })
const checklist = () => screen.getByRole('list', { name: 'Getting into position' })
const counter = () => screen.getByRole('status', { name: 'Repetitions' })
const video = () => document.querySelector('video') as HTMLVideoElement
const canvas = () => document.querySelector('canvas') as HTMLCanvasElement
/** Width over height of the box the picture is shown in. */
const shape = () => parseFloat((video().parentElement as HTMLElement).style.aspectRatio)

/** Start live coaching and wait for the picture. */
async function start(props: Parameters<typeof show>[0] = {}) {
  const view = show(props)
  await userEvent.click(startButton())
  await screen.findByRole('list', { name: 'Getting into position' })
  return view
}

/** One video frame that arrives `after` milliseconds after the one before and shows `pose`. */
function see(pose: Pose | null, after = STEP) {
  clock += after
  model.detect.mockReturnValue(pose)
  act(() => frameCallbacks.at(-1)!())
}

/** The same pose for a while. */
function hold(pose: Pose | null, ms: number) {
  for (let elapsed = 0; elapsed < ms; elapsed += STEP) see(pose)
}

/** The right arm moving steadily from one angle to another, with anything else about the posture. */
function move(from: number, to: number, ms = 1200, extra: PoseSpec = {}) {
  const frames = Math.round(ms / STEP)
  for (let i = 1; i <= frames; i++) see(makePose({ ...extra, right: from + ((to - from) * i) / frames }))
}

/** Stand still with the arms down until the set-up check passes. */
const getReady = () => hold(makePose(), HOLD_MS + 2 * STEP)

/** Raise the right arm to `peak` and stay there. */
function raise(peak: number) {
  move(10, peak)
  hold(makePose({ right: peak }), 400)
}

/** One repetition up to `peak` and back, ending at rest. */
function rep(peak: number) {
  raise(peak)
  move(peak, 10)
  hold(makePose(), 400)
}

/** One repetition to 90° done leaning over. */
function leaningRep() {
  move(10, 90, 1200, { lean: 70 })
  hold(makePose({ right: 90, lean: 70 }), 400)
  move(90, 10, 1200, { lean: 70 })
  hold(makePose(), 400)
}

const summary = () => screen.getByRole('region', { name: 'Live set summary' })
/** What sits on the camera picture. */
const picture = () => within(video().parentElement as HTMLElement)
/** The live data beside it, and one of its figures by its label. */
const panel = () => screen.getByRole('complementary', { name: 'Live data' })
const figure = (label: string) => within(panel()).getByText(label).nextElementSibling
/** The flash over the picture when a repetition is counted. */
const tick = () => document.querySelector('[data-rep-tick]')
/** The coaching points of the summary, without the bars of the repetitions. */
const points = () =>
  within(summary())
    .getAllByRole('listitem')
    .filter((item) => !item.closest('[aria-label="Top of each repetition"]'))
    .map((item) => item.textContent)

describe('telling the page', () => {
  it('says when the picture comes up and when it goes, so the page can make room', async () => {
    const onActive = vi.fn<(active: boolean) => void>()
    const { unmount } = show({ onActive })
    expect(onActive).toHaveBeenLastCalledWith(false)
    await userEvent.click(startButton())
    await screen.findByRole('list', { name: 'Getting into position' })
    expect(onActive).toHaveBeenLastCalledWith(true)

    await userEvent.click(screen.getByRole('button', { name: 'Turn off' }))
    expect(onActive).toHaveBeenLastCalledWith(false)

    await userEvent.click(startButton())
    await screen.findByRole('list', { name: 'Getting into position' })
    onActive.mockClear()
    unmount() // the page is left with the picture up
    expect(onActive).toHaveBeenLastCalledWith(false)
  })
})

describe('in a browser without a camera', () => {
  it('says so and points to uploading a file instead', () => {
    Reflect.deleteProperty(navigator, 'mediaDevices')
    show()
    expect(screen.getByText(/This browser cannot use the camera here/)).toHaveTextContent(
      "Record with your phone's camera app and upload the video file instead.",
    )
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })
})

describe('before it starts', () => {
  it('says what will be shown and that nothing leaves the device', () => {
    show()
    const intro = screen.getByText(/Prop the device up/)
    expect(intro).toHaveTextContent('a line for your target of 90° and one for your limit of 120°.')
    expect(intro).toHaveTextContent('The picture is analysed on this device. The set is recorded on this device too, and sent only if you choose to afterwards.')
    expect(getUserMedia).not.toHaveBeenCalled()
    expect(loadPoseTracker).not.toHaveBeenCalled()
  })

  it('does not mention a limit when the plan has none', () => {
    show({ plan: { ...plan, max_rom_deg: null } })
    const intro = screen.getByText(/Prop the device up/)
    expect(intro).toHaveTextContent('a line for your target of 90°. The picture')
    expect(intro).not.toHaveTextContent('limit')
  })
})

describe('starting', () => {
  it('asks for the front camera without sound and says it is starting', async () => {
    let grant!: (stream: MediaStream) => void
    getUserMedia.mockReturnValue(new Promise((resolve) => (grant = resolve)))
    show()
    await userEvent.click(startButton())

    expect(getUserMedia).toHaveBeenCalledWith({ audio: false, video: expect.objectContaining({ facingMode: 'user' }) })
    expect(screen.getByRole('button', { name: 'Starting live coaching…' })).toBeDisabled()

    await act(async () => grant(camera.stream))
    expect(checklist()).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /live coaching/ })).not.toBeInTheDocument()
  })

  it('shows the camera like a mirror and follows its frames', async () => {
    await start()
    expect(video().srcObject).toBe(camera.stream)
    expect(video()).toHaveClass('-scale-x-100')
    expect(video().muted).toBe(true)
    expect(onVideoFrames).toHaveBeenCalledWith(video(), expect.any(Function))
    // The person steps back next, so the picture is brought into view.
    expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts).toContain(video())
    // This browser (jsdom) cannot record, so the note points to the other two ways.
    expect(screen.getByText(/^Face the camera\. The set ends by itself after your 2 repetitions/)).toHaveTextContent(
      'For a scored report, record with the camera tab or upload a video.',
    )
  })

  it('explains a blocked camera and lets the person try again', async () => {
    getUserMedia.mockRejectedValueOnce(new DOMException('denied', 'NotAllowedError'))
    show()
    await userEvent.click(startButton())
    expect(await screen.findByRole('alert')).toHaveTextContent('The camera is blocked for this site.')
    expect(loadPoseTracker).not.toHaveBeenCalled()

    await userEvent.click(startButton())
    expect(await screen.findByRole('list', { name: 'Getting into position' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('does not ask for the camera in a browser without WebGL', async () => {
    vi.mocked(hasWebGL).mockReturnValue(false)
    show()
    await userEvent.click(startButton())
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Live coaching cannot run in this browser: it does not offer the graphics feature (WebGL) that tracking needs. Record with the camera tab or upload a video instead.',
    )
    expect(navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled()
    expect(loadPoseTracker).not.toHaveBeenCalled()
    expect(startButton()).toBeEnabled()
  })

  it('turns the camera off again when the pose model cannot be loaded', async () => {
    vi.mocked(loadPoseTracker).mockRejectedValueOnce(new Error('no WebAssembly'))
    show()
    await userEvent.click(startButton())
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Live coaching could not start in this browser. Record with the camera tab or upload a video instead.',
    )
    expect(camera.track.stop).toHaveBeenCalled()
    expect(startButton()).toBeEnabled()
  })

  it('keeps the screen awake while it is on, where the browser can', async () => {
    const lock = { release: vi.fn(() => Promise.resolve()) }
    const request = vi.fn(() => Promise.resolve(lock))
    Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true })
    await start()
    expect(request).toHaveBeenCalledWith('screen')

    await userEvent.click(screen.getByRole('button', { name: 'Turn off' }))
    expect(lock.release).toHaveBeenCalled()
  })

  it('carries on when the screen cannot be kept awake', async () => {
    const lock = { release: vi.fn(() => Promise.reject(new Error('already released'))) }
    const request = vi.fn().mockRejectedValueOnce(new Error('battery saver')).mockResolvedValue(lock)
    Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true })
    const { unmount } = await start()
    expect(checklist()).toBeInTheDocument()

    // A second start gets the lock; releasing it fails quietly when the page is left.
    await userEvent.click(screen.getByRole('button', { name: 'Switch camera' }))
    expect(request).toHaveBeenCalledTimes(2)
    unmount()
    expect(lock.release).toHaveBeenCalled()
  })
})

describe('getting into position', () => {
  it('asks the person to step in, with nothing ticked', async () => {
    await start()
    expect(screen.getByText('Step into the picture.')).toHaveAttribute('role', 'status')
    const items = within(checklist()).getAllByRole('listitem')
    expect(items.map((item) => item.textContent)).toEqual([
      'In the picture: not yet',
      'Head to hips inside the outline: not yet',
      'Shoulder, elbow and hip in view: not yet',
      'Facing the camera: not yet',
      'Arm at your side: not yet',
    ])
    expect(screen.queryByText('live estimate')).not.toBeInTheDocument()
    expect(screen.queryByRole('status', { name: 'Repetitions' })).not.toBeInTheDocument()
  })

  it('asks for a side-on view for a forward raise', async () => {
    await start({ plan: { ...plan, exercise: 'flexion' } })
    expect(within(checklist()).getByText(/Standing side-on/)).toBeInTheDocument()
    hold(makePose(), 500)
    expect(screen.getByText('Turn side-on to the camera, with the exercising arm nearest to it.')).toBeInTheDocument()
  })

  it('ticks each check as it passes and says what is still missing', async () => {
    await start()
    see(makePose({ dy: 280 })) // hips below the bottom edge
    expect(screen.getByText('Move back until your head and hips are inside the outline.')).toBeInTheDocument()
    expect(within(checklist()).getByText(/In the picture/)).toHaveTextContent(': done')
    expect(within(checklist()).getByText(/Head to hips/)).toHaveTextContent(': not yet')

    hold(makePose({ right: 80 }), 500)
    expect(screen.getByText('Rest your arm at your side to begin.')).toBeInTheDocument()
    expect(within(checklist()).getByText(/Facing the camera/)).toHaveTextContent(': done')
    expect(within(checklist()).getByText(/Arm at your side/)).toHaveTextContent(': not yet')
  })

  it('shows the hold filling up, then starts the set', async () => {
    await start()
    hold(makePose(), HOLD_MS / 2)
    expect(screen.getByText('Hold still…')).toBeInTheDocument()
    const progress = screen.getByRole('progressbar', { name: 'Holding still' })
    expect(Number(progress.getAttribute('aria-valuenow'))).toBeGreaterThanOrEqual(30)
    expect(Number(progress.getAttribute('aria-valuenow'))).toBeLessThanOrEqual(60)
    expect(within(checklist()).getAllByRole('listitem').every((item) => item.textContent?.endsWith(': done'))).toBe(true)

    hold(makePose(), HOLD_MS)
    expect(screen.getByText('Raise your arm when you are ready.')).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Getting into position' })).not.toBeInTheDocument()
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
    expect(counter()).toHaveTextContent('0 of 2 reps')
  })

  it('shows the angle of the arm as a live estimate', async () => {
    await start()
    hold(makePose({ right: 20, hidden: ['left'] }), 500)
    expect(picture().getByText('20°')).toBeInTheDocument()
    expect(screen.getByText('live estimate')).toBeInTheDocument()
  })

  it("watches the patient's affected arm when both are in view", async () => {
    const { unmount } = await start({ preferredSide: 'left' })
    hold(makePose({ left: 30, right: 10 }), 500)
    expect(picture().getByText('30°')).toBeInTheDocument()
    unmount()

    await start({ preferredSide: 'right' })
    hold(makePose({ left: 30, right: 10 }), 500)
    expect(picture().getByText('10°')).toBeInTheDocument()
  })
})

describe('during the set', () => {
  it('counts each repetition and keeps the last and the best', async () => {
    await start()
    getReady()
    raise(95)
    expect(screen.getByText('Target reached. Lower slowly.')).toBeInTheDocument()
    expect(picture().getByText('95°')).toBeInTheDocument()
    expect(counter()).toHaveTextContent('0 of 2 reps')
    expect(figure('Last')).toHaveTextContent('–')
    expect(figure('Best')).toHaveTextContent('–')

    move(95, 10)
    hold(makePose(), 400)
    expect(counter()).toHaveTextContent('1 of 2 reps')
    expect(figure('Last')).toHaveTextContent('95°')
    expect(figure('Best')).toHaveTextContent('95°')

    rep(70)
    expect(counter()).toHaveTextContent('2 of 2 reps')
    expect(figure('Last')).toHaveTextContent('70°')
    expect(figure('Best')).toHaveTextContent('95°')
    expect(screen.getByText('That is your 2 repetitions. Rest your arm.')).toBeInTheDocument()
  })

  it('gives a tick for every repetition: the count pops and the frame flashes', async () => {
    await start()
    getReady()
    // Nothing is counted yet, so nothing has ticked.
    expect(tick()).toBeNull()
    const zero = within(counter()).getByText('0')
    expect(zero).not.toHaveClass('animate-pop')

    rep(95)
    const first = tick()
    expect(first).toHaveAttribute('data-rep-tick', 'target') // green: it reached the target
    expect(first).toHaveClass('animate-flash', 'ring-live-target', 'pointer-events-none')
    expect(first).toHaveAttribute('aria-hidden', 'true')
    const one = within(counter()).getByText('1')
    expect(one).toHaveClass('animate-pop')
    expect(zero).not.toBeInTheDocument() // the number is drawn afresh, so it pops again

    rep(70)
    const second = tick()
    expect(second).not.toBe(first) // a new flash for the new repetition
    expect(second).toHaveAttribute('data-rep-tick', 'short')
    expect(second).toHaveClass('ring-live')
    expect(document.querySelectorAll('[data-rep-tick]')).toHaveLength(1)
  })

  it('flashes red for a repetition that went past the limit', async () => {
    await start()
    getReady()
    rep(130)
    expect(tick()).toHaveAttribute('data-rep-tick', 'over')
    expect(tick()).toHaveClass('ring-live-limit')
  })

  it('flashes green past the target on a plan without a limit', async () => {
    await start({ plan: { ...plan, max_rom_deg: null } })
    getReady()
    rep(130)
    expect(tick()).toHaveAttribute('data-rep-tick', 'target')
  })

  it('shows the same numbers in the data panel beside the picture', async () => {
    await start()
    expect(screen.getByRole('meter')).toHaveAttribute('aria-valuetext', 'Arm not in view') // nobody in the picture yet
    getReady()
    expect(figure('Reps')).toHaveTextContent('0/2')
    expect(screen.getByText('A bar appears here for each repetition you finish.')).toBeInTheDocument()

    rep(95)
    rep(70)
    expect(figure('Reps')).toHaveTextContent('2/2')
    expect(figure('On target')).toHaveTextContent('1')
    const bars = within(within(panel()).getByRole('list', { name: 'Top of each repetition' })).getAllByRole('listitem')
    expect(bars.map((bar) => bar.querySelector('.sr-only')?.textContent)).toEqual([
      'Repetition 1: 95°, target reached',
      'Repetition 2: 70°',
    ])
    expect(screen.getByRole('meter')).toHaveAttribute('aria-valuenow', '10')
  })

  it('times the set from the moment it begins', async () => {
    await start()
    hold(makePose({ right: 60 }), 3000) // not in position yet: the clock has not started
    expect(figure('Time')).toHaveTextContent('0:00')
    getReady()
    expect(figure('Time')).toHaveTextContent('0:00')
    hold(makePose(), 2100)
    expect(figure('Time')).toHaveTextContent('0:02')

    await userEvent.click(screen.getByRole('button', { name: 'Start over' }))
    expect(figure('Time')).toHaveTextContent('0:00')
  })

  it('draws the angle of the last seconds on the curve of the panel, on every tracked frame', async () => {
    await start()
    expect(paintTrace).not.toHaveBeenCalled()
    hold(makePose({ right: 40, hidden: ['left'] }), 1000)
    const frames = model.detect.mock.calls.length
    expect(frames).toBeGreaterThanOrEqual(15)
    expect(paintTrace).toHaveBeenCalledTimes(frames)
    const [onCanvas, history, view] = vi.mocked(paintTrace).mock.lastCall!
    expect(panel()).toContainElement(onCanvas)
    expect(history).toHaveLength(frames)
    expect(history[history.length - 1].angle).toBeCloseTo(40, 0)
    expect(view).toEqual({ now: clock, targetDeg: 90, limitDeg: 120 })

    // Another set starts with an empty curve.
    await userEvent.click(screen.getByRole('button', { name: 'Start over' }))
    see(makePose())
    expect(vi.mocked(paintTrace).mock.lastCall![1]).toHaveLength(1)
  })

  it("names a coaching point in the panel, in the exercise guide's words", async () => {
    await start({ guidance: [{ check: 'trunk_lean', title: 'Leaning to the side', cue: 'Stay tall.' }] })
    getReady()
    expect(within(panel()).getByText('None so far.')).toBeInTheDocument()
    leaningRep()
    expect(within(panel()).getByText(/Leaning to the side/)).toHaveTextContent('Leaning to the side (rep 1)')
  })

  it('says nothing while a repetition is simply under way', async () => {
    await start()
    getReady()
    rep(95)
    move(10, 60, 800)
    // Only the counter speaks: no instruction banner.
    expect(screen.getAllByRole('status')).toEqual([counter()])
  })

  it('warns near the limit and says to lower past it', async () => {
    await start()
    getReady()
    raise(113)
    expect(screen.getByText('Close to your limit.')).toBeInTheDocument()
    move(113, 126, 400)
    hold(makePose({ right: 126 }), 400)
    expect(screen.getByText('Past your limit. Lower your arm.')).toBeInTheDocument()
  })

  it('asks for the arm back when it goes out of view', async () => {
    await start()
    getReady()
    raise(60)
    hold(makePose({ right: 60, hidden: ['left', 'right'] }), 1000)
    expect(screen.getByText('Keep your arm in view.')).toBeInTheDocument()
    expect(screen.queryByText('live estimate')).not.toBeInTheDocument()
  })

  it('starts over from the set-up check', async () => {
    await start()
    getReady()
    rep(95)
    expect(counter()).toHaveTextContent('1 of 2 reps')

    await userEvent.click(screen.getByRole('button', { name: 'Start over' }))
    expect(checklist()).toBeInTheDocument()
    expect(screen.getByText('Step into the picture.')).toBeInTheDocument()
    expect(figure('Last')).toHaveTextContent('–')
    expect(figure('Reps')).toHaveTextContent('0/2')
    expect(figure('Time')).toHaveTextContent('0:00')

    getReady()
    expect(counter()).toHaveTextContent('0 of 2 reps')
  })
})

describe('following the video', () => {
  it('tracks at fifteen frames a second whatever the camera gives', async () => {
    await start()
    for (let i = 0; i < 30; i++) see(makePose(), 1000 / 30) // one second from a 30-a-second camera
    expect(model.detect).toHaveBeenCalledTimes(15)
    expect(model.detect).toHaveBeenLastCalledWith(video(), clock)
  })

  it('waits until the camera has a picture', async () => {
    await start()
    videoSize.width = 0
    see(makePose())
    expect(model.detect).not.toHaveBeenCalled()
    expect(drawOverlay).not.toHaveBeenCalled()
  })

  it('draws the guide lines over the picture at its own size', async () => {
    await start()
    const pose = makePose()
    see(pose)
    expect(canvas().width).toBe(1280)
    expect(canvas().height).toBe(720)
    expect(drawOverlay).toHaveBeenLastCalledWith(context, 1280, 720, {
      pose,
      state: expect.objectContaining({ phase: 'setup', checks: expect.objectContaining({ person: true }) }),
      targetDeg: 90,
      limitDeg: 120,
      mirrored: true,
      scale: 1,
    })
    expect(shape()).toBeCloseTo(1280 / 720, 3)
  })

  it('tells the drawing how much smaller than the camera picture it is shown', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'clientWidth', 'get').mockReturnValue(320)
    await start()
    see(makePose())
    expect(drawOverlay).toHaveBeenLastCalledWith(context, 1280, 720, expect.objectContaining({ scale: 4 }))
  })

  it('follows a picture that changes shape, as when a phone is turned', async () => {
    await start()
    see(makePose())
    videoSize.width = 720
    videoSize.height = 1280
    see(makePose())
    expect(canvas().width).toBe(720)
    expect(canvas().height).toBe(1280)
    expect(shape()).toBeCloseTo(720 / 1280, 3)
    expect(drawOverlay).toHaveBeenLastCalledWith(context, 720, 1280, expect.anything())
  })

  it('still coaches when the lines cannot be drawn', async () => {
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(null)
    await start()
    see(makePose({ dy: 280 }))
    expect(drawOverlay).not.toHaveBeenCalled()
    expect(screen.getByText('Move back until your head and hips are inside the outline.')).toBeInTheDocument()
  })

  it('stops with an explanation when tracking fails, and loads the model afresh next time', async () => {
    await start()
    const first = model
    first.detect.mockImplementation(() => {
      throw new Error('graphics context lost')
    })
    clock += STEP
    act(() => frameCallbacks.at(-1)!())

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Live coaching stopped unexpectedly. Start it again, or record with the camera tab instead.',
    )
    expect(first.close).toHaveBeenCalled()
    expect(camera.track.stop).toHaveBeenCalled()
    expect(stopFrames).toHaveBeenCalled()

    model = makeModel()
    await userEvent.click(startButton())
    await screen.findByRole('list', { name: 'Getting into position' })
    expect(loadPoseTracker).toHaveBeenCalledTimes(2)
    see(makePose())
    expect(model.detect).toHaveBeenCalledTimes(1)
  })
})

describe('the controls', () => {
  it('switches to the back camera, which is not mirrored, without loading the model again', async () => {
    await start()
    const front = camera
    camera = makeStream()
    await userEvent.click(screen.getByRole('button', { name: 'Switch camera' }))

    expect(getUserMedia).toHaveBeenLastCalledWith({ audio: false, video: expect.objectContaining({ facingMode: 'environment' }) })
    expect(front.track.stop).toHaveBeenCalled()
    expect(video().srcObject).toBe(camera.stream)
    expect(video()).not.toHaveClass('-scale-x-100')
    expect(loadPoseTracker).toHaveBeenCalledTimes(1)

    see(makePose())
    expect(drawOverlay).toHaveBeenLastCalledWith(context, 1280, 720, expect.objectContaining({ mirrored: false }))

    // And back again.
    await userEvent.click(screen.getByRole('button', { name: 'Switch camera' }))
    expect(getUserMedia).toHaveBeenLastCalledWith({ audio: false, video: expect.objectContaining({ facingMode: 'user' }) })
    expect(video()).toHaveClass('-scale-x-100')
  })

  it('begins the set-up check again after a switch', async () => {
    await start()
    getReady()
    expect(counter()).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Switch camera' }))
    expect(checklist()).toBeInTheDocument()
  })

  it('turns the camera off and can be started again', async () => {
    await start()
    const stale = frameCallbacks.at(-1)!
    await userEvent.click(screen.getByRole('button', { name: 'Turn off' }))

    expect(camera.track.stop).toHaveBeenCalled()
    expect(stopFrames).toHaveBeenCalled()
    expect(document.querySelector('video')).toBeNull()
    expect(model.close).not.toHaveBeenCalled() // kept for the next start

    // A frame that was already on its way does nothing.
    clock += STEP
    act(() => stale())
    expect(model.detect).not.toHaveBeenCalled()

    await userEvent.click(startButton())
    await screen.findByRole('list', { name: 'Getting into position' })
    expect(loadPoseTracker).toHaveBeenCalledTimes(1)
  })

  it('turns the camera off and frees the model when the page is left', async () => {
    const { unmount } = await start()
    unmount()
    expect(camera.track.stop).toHaveBeenCalled()
    expect(stopFrames).toHaveBeenCalled()
    expect(model.close).toHaveBeenCalled()
  })

  it('does the same when the page is left while the model is still loading', async () => {
    let loaded!: (tracker: typeof model) => void
    vi.mocked(loadPoseTracker).mockReturnValue(new Promise((resolve) => (loaded = resolve)))
    const { unmount } = show()
    await userEvent.click(startButton())
    unmount()
    expect(camera.track.stop).not.toHaveBeenCalled()

    await act(async () => loaded(model))
    expect(camera.track.stop).toHaveBeenCalled()
    expect(model.close).toHaveBeenCalled()
    expect(onVideoFrames).not.toHaveBeenCalled()
  })
})

describe('how the movement is done', () => {
  it('shows a coaching point while it happens', async () => {
    await start()
    getReady()
    move(10, 80, 1200, { lean: 70 })
    expect(screen.getByText('Stand tall. Keep your body still.')).toHaveAttribute('role', 'status')
  })
})

describe('the end of a set', () => {
  it('comes by itself once the repetitions are done and the arm has rested', async () => {
    await start()
    getReady()
    rep(95)
    rep(80)
    expect(screen.queryByRole('region', { name: 'Live set summary' })).not.toBeInTheDocument()
    hold(makePose(), DONE_REST_MS)

    expect(within(summary()).getByRole('heading', { name: 'Set complete' })).toBeInTheDocument()
    expect(summary()).toHaveTextContent('2 of 2 repetitions · best 95° · average 88° · target of 90° reached in 1 of 2')
    // One bar for each repetition, against the target and the limit of the plan.
    const bars = within(within(summary()).getByRole('list', { name: 'Top of each repetition' })).getAllByRole('listitem')
    expect(bars.map((bar) => bar.querySelector('.sr-only')?.textContent)).toEqual(['Repetition 1: 95°, target reached', 'Repetition 2: 80°'])
    expect(summary()).toHaveTextContent(/Each bar is one repetition\. The dashed line is your target of 90°/)
    expect(summary()).toHaveTextContent('No coaching points came up in this set.')
    expect(summary()).toHaveTextContent('These are live estimates and are not saved.')
    // The camera is off again.
    expect(camera.track.stop).toHaveBeenCalled()
    expect(stopFrames).toHaveBeenCalled()
    expect(document.querySelector('video')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Start live coaching' })).not.toBeInTheDocument()
  })

  it('counts every attempt, and says how many reached the target', async () => {
    await start({ plan: { ...plan, target_reps: 4 } })
    getReady()
    rep(60)
    rep(62)
    rep(115)
    rep(115)
    expect(counter()).toHaveTextContent('4 of 4')
    hold(makePose(), DONE_REST_MS)

    // Two of the four are far below the other two. They are still repetitions.
    expect(within(summary()).getByRole('heading', { name: 'Set complete' })).toBeInTheDocument()
    expect(summary()).toHaveTextContent('4 of 4 repetitions · best 115° · average 88° · target of 90° reached in 2 of 4')
    expect(summary()).not.toHaveTextContent('The counter showed')
  })

  it('counts the repetition the arm was in when the set was stopped', async () => {
    await start({ plan: { ...plan, target_reps: 5 } })
    getReady()
    rep(100)
    raise(100)
    await userEvent.click(screen.getByRole('button', { name: 'Finish set' }))
    expect(summary()).toHaveTextContent('2 of 5 repetitions')
    expect(summary()).toHaveTextContent('The counter showed 1. The repetition you were in when the set was stopped is counted too.')
  })

  it('comes after a long pause part-way through', async () => {
    await start({ plan: { ...plan, target_reps: 5 } })
    getReady()
    rep(95)
    hold(null, PAUSE_END_MS)
    expect(within(summary()).getByRole('heading', { name: 'Set ended after a pause' })).toBeInTheDocument()
    expect(summary()).toHaveTextContent('1 of 5 repetitions')
  })

  it('comes on the Finish button, which is there once something was counted', async () => {
    await start()
    getReady()
    expect(screen.queryByRole('button', { name: 'Finish set' })).not.toBeInTheDocument()
    rep(95)
    await userEvent.click(screen.getByRole('button', { name: 'Finish set' }))
    expect(within(summary()).getByRole('heading', { name: 'Set finished' })).toBeInTheDocument()
    expect(summary()).toHaveTextContent('1 of 2 repetitions · best 95° · average 95° · target of 90° reached in 1 of 1')
  })

  it('lists what is worth working on, in the words of the exercise guide', async () => {
    const guidance = [
      { check: 'trunk_lean', title: 'Body stays upright', cue: 'Do not lean away from the arm.' },
      { check: 'bent_elbow', title: 'Elbow stays straight', cue: 'Keep the arm long.' },
    ]
    await start({ guidance })
    getReady()
    leaningRep()
    await userEvent.click(screen.getByRole('button', { name: 'Finish set' }))
    expect(points()).toEqual(['Body stays upright (in repetition 1). Do not lean away from the arm.'])
    expect(summary()).not.toHaveTextContent('No coaching points')
  })

  it('names the coaching points itself when the guide is not there', async () => {
    await start({ plan: { ...plan, target_reps: 5 } })
    getReady()
    leaningRep()
    leaningRep()
    leaningRep()
    await userEvent.click(screen.getByRole('button', { name: 'Finish set' }))
    expect(within(summary()).getByRole('heading', { name: 'Worth working on' })).toBeInTheDocument()
    expect(points()).toEqual(['Leaning the body (in repetitions 1, 2 and 3).'])
  })

  it('starts another set from the summary', async () => {
    await start()
    getReady()
    rep(95)
    await userEvent.click(screen.getByRole('button', { name: 'Finish set' }))
    camera = makeStream()
    await userEvent.click(screen.getByRole('button', { name: 'Do another set' }))
    await screen.findByRole('list', { name: 'Getting into position' })
    expect(screen.queryByRole('region', { name: 'Live set summary' })).not.toBeInTheDocument()
    expect(getUserMedia).toHaveBeenCalledTimes(2)
    getReady()
    expect(counter()).toHaveTextContent('0 of 2 reps')
  })

  it('closes the summary back to the start', async () => {
    await start()
    getReady()
    rep(95)
    await userEvent.click(screen.getByRole('button', { name: 'Finish set' }))
    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('region', { name: 'Live set summary' })).not.toBeInTheDocument()
    expect(startButton()).toBeEnabled()
  })
})

describe('the pain button', () => {
  it('stops the set at once, with what to do next', async () => {
    await start()
    getReady()
    rep(95)
    raise(60)
    await userEvent.click(screen.getByRole('button', { name: 'Stop, I feel pain' }))

    expect(within(summary()).getByRole('heading', { name: 'Stopped because of pain' })).toBeInTheDocument()
    expect(summary()).toHaveTextContent('Rest your arm. Sharp pain, or pain that does not settle with rest, is worth telling your physical therapist')
    expect(within(summary()).getByRole('link', { name: 'Log it in a health check-in' })).toHaveAttribute('href', '/health')
    // The raise that was stopped is the second repetition.
    expect(summary()).toHaveTextContent('2 of 2 repetitions')
    expect(camera.track.stop).toHaveBeenCalled()
    expect(document.querySelector('video')).toBeNull()
  })

  it('is there before the set has begun, and then has no numbers to show', async () => {
    await start()
    await userEvent.click(screen.getByRole('button', { name: 'Stop, I feel pain' }))
    expect(within(summary()).getByRole('heading', { name: 'Stopped because of pain' })).toBeInTheDocument()
    expect(summary()).toHaveTextContent('0 of 2 repetitions')
    expect(summary()).not.toHaveTextContent('best')
    expect(summary()).not.toHaveTextContent('No coaching points')
  })
})

describe('the voice', () => {
  const voiceButton = () => screen.getByRole('button', { name: /^Voice/ })

  it('is not offered in a browser that cannot speak', async () => {
    await start()
    expect(screen.queryByRole('button', { name: /^Voice/ })).not.toBeInTheDocument()
  })

  it('is announced before starting, where there is one', () => {
    giveBrowserAVoice()
    show()
    expect(screen.getByText(/Prop the device up/)).toHaveTextContent('Instructions are shown large and spoken, so turn the sound up.')
  })

  it('says each instruction and counts the repetitions', async () => {
    const { synth, said } = giveBrowserAVoice()
    await start()
    // A silent word in answer to the tap, for browsers that need one, then the first instruction.
    expect(synth.speak.mock.calls[0][0]).toMatchObject({ text: ' ', volume: 0 })
    expect(said()).toEqual(['Step into the picture.'])

    getReady()
    rep(95)
    expect(said()).toEqual(['Step into the picture.', 'Hold still…', 'Raise your arm when you are ready.', 'Target reached. Lower slowly.', '1.'])
    expect(voiceButton()).toHaveAttribute('aria-pressed', 'true')
    expect(voiceButton()).toHaveTextContent('Voice on')
  })

  it('speaks over itself for the limit', async () => {
    const { synth, said } = giveBrowserAVoice()
    await start()
    getReady()
    raise(126)
    expect(said().at(-1)).toBe('Past your limit. Lower your arm.')
    expect(synth.cancel).toHaveBeenCalled()
  })

  it('can be turned off and on, and remembers the choice', async () => {
    const { synth, said } = giveBrowserAVoice()
    const { unmount } = await start()
    await userEvent.click(voiceButton())
    expect(voiceButton()).toHaveAttribute('aria-pressed', 'false')
    expect(voiceButton()).toHaveTextContent('Voice off')
    expect(synth.cancel).toHaveBeenCalledTimes(1) // it stops mid-sentence

    getReady()
    expect(said()).toEqual(['Step into the picture.'])

    // On again: it carries on from now, without reading out what was missed.
    await userEvent.click(voiceButton())
    rep(95)
    expect(said()).toEqual(['Step into the picture.', 'Target reached. Lower slowly.', '1.'])
    await userEvent.click(voiceButton())
    unmount()

    // The next visit starts silent, and says nothing even to unlock.
    synth.speak.mockClear()
    await start()
    expect(voiceButton()).toHaveTextContent('Voice off')
    expect(synth.speak).not.toHaveBeenCalled()
  })

  it('says that the set is over, and why it stopped', async () => {
    const { synth, said } = giveBrowserAVoice()
    await start()
    getReady()
    rep(95)
    rep(95)
    expect(said().at(-1)).toBe('That is your 2 repetitions. Rest your arm.')
    hold(makePose(), DONE_REST_MS)
    expect(said().at(-1)).toBe('Set finished.')

    await userEvent.click(screen.getByRole('button', { name: 'Do another set' }))
    await screen.findByRole('list', { name: 'Getting into position' })
    synth.cancel.mockClear()
    await userEvent.click(screen.getByRole('button', { name: 'Stop, I feel pain' }))
    expect(said().at(-1)).toBe('Stopped. Rest your arm.')
    expect(synth.cancel).toHaveBeenCalled()
  })

  it('goes quiet when coaching is turned off or the page is left', async () => {
    const { synth } = giveBrowserAVoice()
    const { unmount } = await start()
    await userEvent.click(screen.getByRole('button', { name: 'Turn off' }))
    expect(synth.cancel).toHaveBeenCalledTimes(1)
    unmount()
    expect(synth.cancel).toHaveBeenCalledTimes(2)
  })
})

describe('the recording of a set', () => {
  const onClip = vi.fn<(clip: File | null, live: unknown) => void>()
  beforeEach(() => {
    onClip.mockReset()
    giveBrowserARecorder()
  })
  /** The clip the page was last handed, with what was counted. */
  const handedOver = () => onClip.mock.calls.at(-1)!

  it('starts when the set does, and says so', async () => {
    await start({ onClip })
    hold(makePose(), HOLD_MS / 2)
    expect(FakeRecorder.made).toHaveLength(0) // not while getting into position
    expect(screen.queryByText('Recording')).not.toBeInTheDocument()

    getReady()
    expect(FakeRecorder.made).toHaveLength(1)
    expect(FakeRecorder.made[0]).toMatchObject({ stream: camera.stream, state: 'recording', mimeType: 'video/webm' })
    expect(screen.getByText('Recording')).toBeInTheDocument()
    expect(screen.getByText(/The set ends by itself/)).toHaveTextContent(
      'It is being recorded on this device; afterwards you choose whether to send it for a scored report.',
    )
    rep(95)
    expect(FakeRecorder.made).toHaveLength(1) // one recording for the whole set
  })

  it('is handed to the page when the set ends, with what was counted live', async () => {
    await start({ onClip, preferredSide: 'right' })
    getReady()
    rep(95)
    rep(80)
    await act(async () => hold(makePose(), DONE_REST_MS))

    expect(FakeRecorder.made[0].state).toBe('inactive')
    const [clip, live] = handedOver()
    expect(clip).toBeInstanceOf(File)
    expect(clip!.name).toMatch(/^arctrac-.*\.webm$/)
    expect(clip!.type).toBe('video/webm')
    expect(live).toEqual({
      version: 'live-3',
      ended: 'target',
      reps: 2,
      target_reps: 2,
      target_rom_deg: 90,
      peaks_deg: [95, 80],
      target_hits: 1,
      side: 'right',
      camera_view: 'front',
      faults: {},
    })
    expect(within(summary()).getByRole('status')).toHaveTextContent(
      'This set was recorded (2.0 MB) and is still on this device. Choose Analyse this recording below to send it for a scored report.',
    )
    expect(summary()).not.toHaveTextContent('are not saved')
  })

  it('is discarded when the summary is closed', async () => {
    await start({ onClip })
    getReady()
    rep(95)
    await userEvent.click(screen.getByRole('button', { name: 'Finish set' }))
    expect(handedOver()[0]).toBeInstanceOf(File)

    await userEvent.click(screen.getByRole('button', { name: 'Discard and close' }))
    expect(handedOver()).toEqual([null, null])
    expect(startButton()).toBeEnabled()
  })

  it('is discarded for another set, which gets its own', async () => {
    await start({ onClip })
    getReady()
    rep(95)
    await userEvent.click(screen.getByRole('button', { name: 'Finish set' }))
    await userEvent.click(screen.getByRole('button', { name: 'Discard and do another set' }))
    await screen.findByRole('list', { name: 'Getting into position' })
    expect(handedOver()).toEqual([null, null])

    getReady()
    expect(FakeRecorder.made).toHaveLength(2)
    expect(FakeRecorder.made[1].state).toBe('recording')
  })

  it('starts afresh when the set is started over', async () => {
    await start({ onClip })
    getReady()
    rep(95)
    await userEvent.click(screen.getByRole('button', { name: 'Start over' }))
    expect(FakeRecorder.made[0].state).toBe('inactive')
    expect(screen.queryByText('Recording')).not.toBeInTheDocument()
    expect(onClip.mock.calls.every(([clip]) => clip === null)).toBe(true) // the abandoned one is not handed over

    getReady()
    expect(FakeRecorder.made).toHaveLength(2)
  })

  it('is thrown away when nothing was counted', async () => {
    await start({ onClip })
    getReady()
    await userEvent.click(screen.getByRole('button', { name: 'Stop, I feel pain' }))
    expect(FakeRecorder.made[0].state).toBe('inactive')
    expect(onClip.mock.calls.every(([clip]) => clip === null)).toBe(true)
    expect(summary()).toHaveTextContent('These are live estimates and are not saved.')
  })

  it('is kept when the set was stopped for pain, so the therapist can see it', async () => {
    await start({ onClip })
    getReady()
    rep(95)
    await userEvent.click(screen.getByRole('button', { name: 'Stop, I feel pain' }))
    expect(handedOver()[0]).toBeInstanceOf(File)
    expect(handedOver()[1]).toMatchObject({ ended: 'pain', reps: 1 })
  })

  it('is thrown away when coaching is turned off or the page is left', async () => {
    const { unmount } = await start({ onClip })
    getReady()
    await userEvent.click(screen.getByRole('button', { name: 'Turn off' }))
    expect(FakeRecorder.made[0].state).toBe('inactive')

    await userEvent.click(startButton())
    await screen.findByRole('list', { name: 'Getting into position' })
    getReady()
    expect(FakeRecorder.made[1].state).toBe('recording')
    unmount()
    expect(FakeRecorder.made[1].state).toBe('inactive')
    expect(onClip.mock.calls.every(([clip]) => clip === null)).toBe(true)
  })

  it('does not hand over a recording that arrives after it was given up', async () => {
    FakeRecorder.stopsByItself = false
    await start({ onClip })
    getReady()
    rep(95)
    await userEvent.click(screen.getByRole('button', { name: 'Finish set' }))
    // The recorder has not handed over yet, so the summary has nothing to discard.
    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    await act(async () => FakeRecorder.made[0].handOver())
    expect(onClip.mock.calls.every(([clip]) => clip === null)).toBe(true)
  })

  it('does not hand over a recording that arrives after the page was left', async () => {
    FakeRecorder.stopsByItself = false
    const { unmount } = await start({ onClip })
    getReady()
    rep(95)
    await userEvent.click(screen.getByRole('button', { name: 'Finish set' }))
    const calls = onClip.mock.calls.length
    unmount()
    await act(async () => FakeRecorder.made[0].handOver())
    expect(onClip).toHaveBeenCalledTimes(calls)
  })

  it('is tried once a set in a browser whose recorder fails', async () => {
    const Broken = vi.fn(function () {
      throw new DOMException('no encoder', 'NotSupportedError')
    })
    vi.stubGlobal('MediaRecorder', Object.assign(Broken, { isTypeSupported: () => true }))
    await start({ onClip })
    getReady()
    rep(95)
    expect(Broken).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('Recording')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Finish set' }))
    expect(summary()).toHaveTextContent('For a scored report, record with the camera tab or upload a video.')
  })

  it('works without a page that wants the clip', async () => {
    await start()
    getReady()
    rep(95)
    await userEvent.click(screen.getByRole('button', { name: 'Finish set' }))
    expect(await within(summary()).findByRole('status')).toHaveTextContent('This set was recorded')
  })
})

describe("the exercise guide's own words", () => {
  it('are shown and spoken for a coaching point, in place of the built-in ones', async () => {
    const { said } = giveBrowserAVoice()
    const guidance = [
      { check: 'trunk_lean', title: 'Leaning the body', cue: 'Stand tall with your weight even on both feet.', live_cue: 'Stay upright.' },
      { check: 'bent_elbow', title: 'Changing the elbow position', cue: 'Use the arm position your PT showed you.', live_cue: null },
    ]
    await start({ guidance })
    getReady()
    move(10, 80, 1200, { lean: 70 })
    expect(screen.getByText('Stay upright.')).toHaveAttribute('role', 'status')
    expect(screen.queryByText('Stand tall. Keep your body still.')).not.toBeInTheDocument()
    expect(said()).toContain('Stay upright.')
  })
})

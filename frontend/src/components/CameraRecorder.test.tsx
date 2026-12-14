import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import CameraRecorder from './CameraRecorder'

// jsdom has neither a camera nor a recorder. These stand in for them: a stream
// with one track, and a recorder that hands over its data when it is stopped.
function makeStream() {
  const track = { stop: vi.fn() }
  return { stream: { getTracks: () => [track] } as unknown as MediaStream, track }
}

class FakeRecorder {
  static made: FakeRecorder[] = []
  static supported = ['video/webm']
  static isTypeSupported = (type: string) => FakeRecorder.supported.includes(type)

  state: 'inactive' | 'recording' = 'inactive'
  mimeType: string
  ondataavailable: ((event: { data: Blob }) => void) | null = null
  onstop: (() => void) | null = null
  onerror: (() => void) | null = null
  /** What the recorder hands over when it stops. */
  data: Blob[] = [new Blob(['frames'], { type: 'video/webm' })]

  constructor(_stream: MediaStream, options?: { mimeType?: string }) {
    this.mimeType = options?.mimeType ?? ''
    FakeRecorder.made.push(this)
  }
  start() {
    this.state = 'recording'
  }
  stop() {
    this.state = 'inactive'
    for (const data of this.data) this.ondataavailable?.({ data })
    this.onstop?.()
  }
}

const getUserMedia = vi.fn<(constraints: MediaStreamConstraints) => Promise<MediaStream>>()

function giveBrowserACamera() {
  FakeRecorder.made = []
  FakeRecorder.supported = ['video/webm']
  getUserMedia.mockReset()
  vi.stubGlobal('MediaRecorder', FakeRecorder)
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true })
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:clip')
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
}

function takeCameraAway() {
  Reflect.deleteProperty(navigator, 'mediaDevices')
}

function show() {
  const onChange = vi.fn<(clip: File | null) => void>()
  const view = render(<CameraRecorder tip="Stand side-on to the camera." onChange={onChange} />)
  return { ...view, onChange }
}

describe('in a browser that cannot record', () => {
  it('says so and points to uploading a file instead', () => {
    show()
    expect(screen.getByText(/This browser cannot record here/)).toHaveTextContent(
      "Record with your phone's camera app and upload the video file instead.",
    )
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('says so when there is a camera but no recorder', () => {
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true })
    show()
    expect(screen.getByText(/This browser cannot record here/)).toBeInTheDocument()
    takeCameraAway()
  })
})

describe('turning the camera on', () => {
  beforeEach(giveBrowserACamera)
  afterEach(takeCameraAway)

  it('waits to be asked, and says the video stays on the device', () => {
    show()
    expect(screen.getByRole('button', { name: 'Turn on the camera' })).toBeEnabled()
    expect(screen.getByText(/The video stays on this device until you choose to send it\./)).toBeInTheDocument()
    expect(getUserMedia).not.toHaveBeenCalled()
  })

  it('asks for the front camera, without sound', async () => {
    getUserMedia.mockResolvedValue(makeStream().stream)
    show()
    await userEvent.click(screen.getByRole('button', { name: 'Turn on the camera' }))
    expect(getUserMedia).toHaveBeenCalledWith(
      expect.objectContaining({ audio: false, video: expect.objectContaining({ facingMode: 'user' }) }),
    )
  })

  it('says it is starting while the browser asks for permission', async () => {
    getUserMedia.mockReturnValue(new Promise(() => {}))
    show()
    await userEvent.click(screen.getByRole('button', { name: 'Turn on the camera' }))
    expect(screen.getByRole('button', { name: 'Starting the camera…' })).toBeDisabled()
  })

  it('shows the preview with the framing tip and what can be done next', async () => {
    const { stream } = makeStream()
    getUserMedia.mockResolvedValue(stream)
    const { container } = show()
    await userEvent.click(screen.getByRole('button', { name: 'Turn on the camera' }))

    expect(await screen.findByRole('button', { name: 'Start recording' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Switch camera' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Turn off' })).toBeInTheDocument()
    expect(screen.getByText('Stand side-on to the camera. Keep head to hips inside the outline.')).toBeInTheDocument()
    expect(screen.getByText('Recording starts after a 5 second countdown.')).toBeInTheDocument()
    expect(container.querySelector('video')).toHaveProperty('srcObject', stream)
  })

  it('shows the blocked message when the camera is refused', async () => {
    getUserMedia.mockRejectedValue(new DOMException('Permission denied', 'NotAllowedError'))
    show()
    await userEvent.click(screen.getByRole('button', { name: 'Turn on the camera' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The camera is blocked for this site. Allow it in your browser (the camera icon in the address bar), or upload a video file instead.',
    )
    expect(screen.getByRole('button', { name: 'Turn on the camera' })).toBeEnabled()
  })

  it.each([
    ['SecurityError', 'The camera is blocked for this site.'],
    ['NotFoundError', 'No camera was found on this device. You can upload a video file instead.'],
    ['OverconstrainedError', 'No camera was found on this device.'],
    ['NotReadableError', 'The camera is in use by another app. Close that app and try again.'],
    ['AbortError', 'The camera could not be started. You can upload a video file instead.'],
  ])('explains a %s from the browser', async (name, message) => {
    getUserMedia.mockRejectedValue(new DOMException('', name))
    show()
    await userEvent.click(screen.getByRole('button', { name: 'Turn on the camera' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(message)
  })

  it('explains a failure that is not a browser error at all', async () => {
    getUserMedia.mockRejectedValue(new Error('driver crashed'))
    show()
    await userEvent.click(screen.getByRole('button', { name: 'Turn on the camera' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('The camera could not be started.')
  })

  it('forgets the problem when the camera is tried again', async () => {
    getUserMedia.mockRejectedValueOnce(new DOMException('', 'NotReadableError')).mockResolvedValue(makeStream().stream)
    show()
    await userEvent.click(screen.getByRole('button', { name: 'Turn on the camera' }))
    await screen.findByRole('alert')
    await userEvent.click(screen.getByRole('button', { name: 'Turn on the camera' }))
    expect(await screen.findByRole('button', { name: 'Start recording' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('switches to the other camera and lets go of the first', async () => {
    const front = makeStream()
    getUserMedia.mockResolvedValueOnce(front.stream).mockResolvedValue(makeStream().stream)
    show()
    await userEvent.click(screen.getByRole('button', { name: 'Turn on the camera' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Switch camera' }))

    expect(getUserMedia).toHaveBeenLastCalledWith(
      expect.objectContaining({ video: expect.objectContaining({ facingMode: 'environment' }) }),
    )
    expect(front.track.stop).toHaveBeenCalled()
    // and back again
    await userEvent.click(await screen.findByRole('button', { name: 'Switch camera' }))
    expect(getUserMedia).toHaveBeenLastCalledWith(
      expect.objectContaining({ video: expect.objectContaining({ facingMode: 'user' }) }),
    )
  })

  it('turns the camera off on request', async () => {
    const { stream, track } = makeStream()
    getUserMedia.mockResolvedValue(stream)
    show()
    await userEvent.click(screen.getByRole('button', { name: 'Turn on the camera' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Turn off' }))
    expect(track.stop).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Turn on the camera' })).toBeInTheDocument()
  })

  it('turns the camera off when the page is left', async () => {
    const { stream, track } = makeStream()
    getUserMedia.mockResolvedValue(stream)
    const { unmount } = show()
    await userEvent.click(screen.getByRole('button', { name: 'Turn on the camera' }))
    await screen.findByRole('button', { name: 'Start recording' })
    unmount()
    expect(track.stop).toHaveBeenCalledTimes(1)
  })
})

describe('recording', () => {
  beforeEach(() => {
    giveBrowserACamera()
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
    takeCameraAway()
  })

  // With the clock held still, clicks are fired directly and time is moved by hand,
  // one second at a time: each tick of the component sets up the next one.
  const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
  const seconds = async (n: number) => {
    for (let i = 0; i < n; i++) await act(() => vi.advanceTimersByTimeAsync(1000))
  }
  /** Renders the recorder with the camera already on. */
  async function live() {
    const camera = makeStream()
    getUserMedia.mockResolvedValue(camera.stream)
    const view = show()
    press('Turn on the camera')
    await act(async () => {}) // the camera answers
    return { ...view, camera }
  }
  const recorder = () => FakeRecorder.made[FakeRecorder.made.length - 1]

  it('counts down from five before it starts', async () => {
    await live()
    press('Start recording')
    expect(screen.getByRole('status')).toHaveTextContent('5')
    await seconds(1)
    expect(screen.getByRole('status')).toHaveTextContent('4')
    expect(screen.getByText('4')).toHaveClass('animate-pop') // each number pops as it arrives
    expect(screen.queryByRole('progressbar', { name: 'Recording time used' })).not.toBeInTheDocument()
    await seconds(3)
    expect(screen.getByRole('status')).toHaveTextContent('1')
    expect(FakeRecorder.made).toHaveLength(0)
    await seconds(1)
    expect(screen.getByRole('status')).toHaveTextContent('Recording 0:00')
    expect(recorder().state).toBe('recording')
  })

  it('can be cancelled during the countdown', async () => {
    await live()
    press('Start recording')
    await seconds(2)
    press('Cancel')
    expect(screen.getByRole('button', { name: 'Start recording' })).toBeInTheDocument()
    await seconds(10)
    expect(FakeRecorder.made).toHaveLength(0)

    // A new countdown starts from five again.
    press('Start recording')
    expect(screen.getByRole('status')).toHaveTextContent('5')
  })

  it('shows how long it has been recording, and when it stops by itself', async () => {
    await live()
    press('Start recording')
    await seconds(5)
    await seconds(65)
    expect(screen.getByRole('status')).toHaveTextContent('Recording 1:05')
    // A bar along the foot of the picture shows how much of the two minutes is used.
    const used = screen.getByRole('progressbar', { name: 'Recording time used' })
    expect(used).toHaveAttribute('aria-valuenow', '65')
    expect(used).toHaveAttribute('aria-valuemax', '120')
    expect(parseFloat((used.firstElementChild as HTMLElement).style.width)).toBeCloseTo((65 / 120) * 100)
    expect(screen.getByText('Stops by itself after 2:00.')).toBeInTheDocument()
    // The framing tip would cover the picture while recording.
    expect(screen.queryByText(/Keep head to hips inside the outline/)).not.toBeInTheDocument()
  })

  it('hands over the clip when the recording is stopped, and turns the camera off', async () => {
    const { onChange, camera, container } = await live()
    press('Start recording')
    await seconds(8)
    press('Stop recording')

    expect(onChange).toHaveBeenCalledTimes(1)
    const clip = onChange.mock.calls[0][0] as File
    expect(clip).toBeInstanceOf(File)
    expect(clip.name).toMatch(/^arctrac-.+\.webm$/)
    expect(clip.type).toBe('video/webm')
    expect(clip.size).toBeGreaterThan(0)
    expect(camera.track.stop).toHaveBeenCalled()

    // The clip can be watched back before it is sent.
    expect(container.querySelector('video')).toHaveAttribute('src', 'blob:clip')
    expect(screen.getByRole('button', { name: 'Retake' })).toBeInTheDocument()
    expect(screen.getByText(/Watch it back\./)).toBeInTheDocument()
  })

  it('records MP4 where the browser can', async () => {
    FakeRecorder.supported = ['video/mp4', 'video/webm']
    const { onChange } = await live()
    press('Start recording')
    await seconds(6)
    expect(recorder().mimeType).toBe('video/mp4')
    recorder().data = [new Blob(['frames'], { type: 'video/mp4' })]
    press('Stop recording')
    const clip = onChange.mock.calls[0][0] as File
    expect(clip.name).toMatch(/\.mp4$/)
    expect(clip.type).toBe('video/mp4')
  })

  it('stops by itself after two minutes', async () => {
    const { onChange } = await live()
    press('Start recording')
    await seconds(5)
    await seconds(119)
    expect(onChange).not.toHaveBeenCalled()
    await seconds(1)
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Retake' })).toBeInTheDocument()
  })

  it('throws the clip away and turns the camera back on for a retake', async () => {
    const { onChange } = await live()
    press('Start recording')
    await seconds(6)
    press('Stop recording')
    getUserMedia.mockClear()

    press('Retake')
    await act(async () => {})
    expect(onChange).toHaveBeenLastCalledWith(null)
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:clip')
    expect(getUserMedia).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Start recording' })).toBeInTheDocument()
  })

  it('says so when nothing was recorded', async () => {
    const { onChange } = await live()
    press('Start recording')
    await seconds(6)
    recorder().data = []
    press('Stop recording')
    expect(screen.getByRole('alert')).toHaveTextContent('Nothing was recorded. Please try again.')
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Turn on the camera' })).toBeInTheDocument()
  })

  it('says so when the recording breaks off', async () => {
    const { onChange, camera } = await live()
    press('Start recording')
    await seconds(6)
    act(() => recorder().onerror?.())
    expect(screen.getByRole('alert')).toHaveTextContent('The recording stopped unexpectedly. Please try again.')
    expect(camera.track.stop).toHaveBeenCalled()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('says so when the browser cannot start a recording', async () => {
    vi.stubGlobal(
      'MediaRecorder',
      class extends FakeRecorder {
        constructor(stream: MediaStream, options?: { mimeType?: string }) {
          super(stream, options)
          throw new DOMException('', 'NotSupportedError')
        }
      },
    )
    const { camera } = await live()
    press('Start recording')
    await seconds(5)
    expect(screen.getByRole('alert')).toHaveTextContent(
      'This browser could not start a recording. You can upload a video file instead.',
    )
    expect(camera.track.stop).toHaveBeenCalled()
  })

  it('stops quietly, with no clip, when the page is left during a recording', async () => {
    const { onChange, camera, unmount } = await live()
    press('Start recording')
    await seconds(7)
    unmount()
    expect(recorder().state).toBe('inactive')
    expect(camera.track.stop).toHaveBeenCalled()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('frees the clip when the page is left during the review', async () => {
    const { unmount } = await live()
    press('Start recording')
    await seconds(6)
    press('Stop recording')
    unmount()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:clip')
  })
})

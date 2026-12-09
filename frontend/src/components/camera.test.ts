import { afterEach, describe, expect, it, vi } from 'vitest'
import { MAX_RECORDING_S, clipFile, pickRecordingType, recordClip } from './camera'

// The camera views test the rest of this module through their own tests
// (CameraRecorder.test.tsx, LiveCoach.test.tsx). Here: the background recorder.

class FakeRecorder {
  static made: FakeRecorder[] = []
  static supported = ['video/webm']
  static isTypeSupported = (type: string) => FakeRecorder.supported.includes(type)

  state: 'inactive' | 'recording' = 'inactive'
  mimeType: string
  ondataavailable: ((event: { data: Blob }) => void) | null = null
  onstop: (() => void) | null = null
  onerror: (() => void) | null = null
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

const stream = {} as MediaStream

function giveBrowserARecorder() {
  FakeRecorder.made = []
  FakeRecorder.supported = ['video/webm']
  vi.stubGlobal('MediaRecorder', FakeRecorder)
}

afterEach(() => vi.useRealTimers())

describe('the format of a recording', () => {
  it('is unknown in a browser that cannot record', () => {
    expect(pickRecordingType()).toBeUndefined()
  })

  it('is MP4 where the browser writes it, WebM otherwise, and its own choice failing both', () => {
    giveBrowserARecorder()
    expect(pickRecordingType()).toBe('video/webm')
    FakeRecorder.supported = ['video/webm', 'video/mp4']
    expect(pickRecordingType()).toBe('video/mp4')
    FakeRecorder.supported = []
    expect(pickRecordingType()).toBe('')
  })
})

describe('the file of a clip', () => {
  it('is named by the time and typed by what was recorded', () => {
    const file = clipFile([new Blob(['frames'])], 'video/mp4;codecs=avc1.42E01E')!
    expect(file.name).toMatch(/^arctrac-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.mp4$/)
    expect(file.type).toBe('video/mp4')
  })

  it('takes its type from the data, or WebM, when the recorder names none', () => {
    expect(clipFile([new Blob(['frames'], { type: 'video/mp4' })], '')!.name).toMatch(/\.mp4$/)
    expect(clipFile([new Blob(['frames'])], '')!.type).toBe('video/webm')
  })

  it('is not made from nothing', () => {
    expect(clipFile([], 'video/webm')).toBeNull()
    expect(clipFile([new Blob([])], 'video/webm')).toBeNull()
  })
})

describe('recording in the background', () => {
  it('is not possible in a browser that cannot record', () => {
    expect(recordClip(stream)).toBeNull()
  })

  it('is not possible when the recorder cannot be started', () => {
    giveBrowserARecorder()
    vi.spyOn(FakeRecorder.prototype, 'start').mockImplementation(() => {
      throw new DOMException('no encoder', 'NotSupportedError')
    })
    expect(recordClip(stream)).toBeNull()
  })

  it('starts at once and hands over the clip when stopped', async () => {
    giveBrowserARecorder()
    const recording = recordClip(stream)!
    expect(FakeRecorder.made[0]).toMatchObject({ state: 'recording', mimeType: 'video/webm' })
    const clip = await recording.stop()
    expect(clip!.name).toMatch(/^arctrac-.*\.webm$/)
    expect(clip!.size).toBe(6)
    expect(FakeRecorder.made[0].state).toBe('inactive')
    // Asked again, it has the same clip.
    expect(await recording.stop()).toBe(clip)
  })

  it('lets the browser choose the format when it names none of ours', async () => {
    giveBrowserARecorder()
    FakeRecorder.supported = []
    const clip = await recordClip(stream)!.stop()
    expect(FakeRecorder.made[0].mimeType).toBe('')
    expect(clip!.type).toBe('video/webm') // from the data it handed over
  })

  it('has no clip when nothing was recorded', async () => {
    giveBrowserARecorder()
    const recording = recordClip(stream)!
    FakeRecorder.made[0].data = [new Blob([])]
    expect(await recording.stop()).toBeNull()
  })

  it('has no clip once it was cancelled', async () => {
    giveBrowserARecorder()
    const recording = recordClip(stream)!
    recording.cancel()
    expect(FakeRecorder.made[0].state).toBe('inactive')
    expect(await recording.stop()).toBeNull()
  })

  it('has no clip when the recorder failed part-way', async () => {
    giveBrowserARecorder()
    const recording = recordClip(stream)!
    FakeRecorder.made[0].onerror!()
    expect(await recording.stop()).toBeNull()
  })

  it('stops by itself after two minutes and keeps what it has', async () => {
    vi.useFakeTimers()
    giveBrowserARecorder()
    const recording = recordClip(stream)!
    vi.advanceTimersByTime((MAX_RECORDING_S - 1) * 1000)
    expect(FakeRecorder.made[0].state).toBe('recording')
    vi.advanceTimersByTime(1000)
    expect(FakeRecorder.made[0].state).toBe('inactive')
    expect((await recording.stop())!.size).toBe(6)
  })

  it('does not stop a second time when the limit passes after it was stopped', async () => {
    vi.useFakeTimers()
    giveBrowserARecorder()
    const stop = vi.spyOn(FakeRecorder.prototype, 'stop')
    const recording = recordClip(stream, 10)!
    await recording.stop()
    vi.advanceTimersByTime(20_000)
    expect(stop).toHaveBeenCalledTimes(1)
  })
})

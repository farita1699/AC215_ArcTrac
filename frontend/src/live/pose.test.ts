import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MODEL_PATH, WASM_PATH, hasWebGL, loadPoseTracker } from './pose'

// The real library needs WebAssembly, WebGL and a 9 MB model. These stand in
// for it: a landmarker that answers with whatever the test put in `found`.
const mediapipe = vi.hoisted(() => {
  const landmarker = { detectForVideo: vi.fn(), close: vi.fn() }
  return {
    landmarker,
    forVisionTasks: vi.fn(async (_path: string) => 'the fileset'),
    createFromOptions: vi.fn(async (_fileset: unknown, _options: { baseOptions: { delegate: string } }) => landmarker),
  }
})

vi.mock('@mediapipe/tasks-vision', () => ({
  FilesetResolver: { forVisionTasks: mediapipe.forVisionTasks },
  PoseLandmarker: { createFromOptions: mediapipe.createFromOptions },
}))

const video = { videoWidth: 1280, videoHeight: 720 } as HTMLVideoElement

/** What the browser's canvas can do: the kinds of context it hands out (jsdom has none). */
function browserDraws(...kinds: string[]) {
  return vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(((kind: string) => (kinds.includes(kind) ? {} : null)) as never)
}

beforeEach(() => {
  browserDraws('webgl2', 'webgl')
  mediapipe.forVisionTasks.mockClear()
  mediapipe.createFromOptions.mockReset()
  mediapipe.createFromOptions.mockResolvedValue(mediapipe.landmarker)
  mediapipe.landmarker.detectForVideo.mockReset()
  mediapipe.landmarker.close.mockReset()
})

describe('loading the pose tracker', () => {
  it("loads the runtime and the model from the app's own files, for video, one person, on the graphics chip", async () => {
    const tracker = await loadPoseTracker()
    expect(mediapipe.forVisionTasks).toHaveBeenCalledWith(WASM_PATH)
    expect(mediapipe.createFromOptions).toHaveBeenCalledExactlyOnceWith('the fileset', {
      baseOptions: { modelAssetPath: MODEL_PATH, delegate: 'GPU' },
      runningMode: 'VIDEO',
      numPoses: 1,
    })
    expect(tracker.backend).toBe('GPU')
    expect(WASM_PATH).toBe('/mediapipe/wasm')
    expect(MODEL_PATH).toBe('/models/pose_landmarker_full.task')
  })

  it('falls back to the processor when the graphics chip cannot be used', async () => {
    mediapipe.createFromOptions.mockRejectedValueOnce(new Error('no WebGL'))
    const tracker = await loadPoseTracker()
    expect(tracker.backend).toBe('CPU')
    expect(mediapipe.createFromOptions.mock.calls.map(([, options]) => options.baseOptions.delegate)).toEqual(['GPU', 'CPU'])
  })

  it('fails when neither works', async () => {
    mediapipe.createFromOptions.mockRejectedValue(new Error('model not found'))
    await expect(loadPoseTracker()).rejects.toThrow('model not found')
  })
})

describe('detecting', () => {
  it('gives the landmarks in pixels of the video frame', async () => {
    mediapipe.landmarker.detectForVideo.mockReturnValue({
      landmarks: [
        [
          { x: 0.5, y: 0.25, z: 0, visibility: 0.9 },
          { x: 0.1, y: 1, z: 0 }, // a model without a visibility score
        ],
      ],
    })
    const tracker = await loadPoseTracker()
    expect(tracker.detect(video, 1234)).toEqual([
      { x: 640, y: 180, visibility: 0.9 },
      { x: 128, y: 720, visibility: 0 },
    ])
    expect(mediapipe.landmarker.detectForVideo).toHaveBeenCalledWith(video, 1234)
  })

  it('gives null when nobody is in the frame', async () => {
    mediapipe.landmarker.detectForVideo.mockReturnValue({ landmarks: [] })
    expect((await loadPoseTracker()).detect(video, 1)).toBeNull()
  })

  it('closes the landmarker', async () => {
    const tracker = await loadPoseTracker()
    tracker.close()
    expect(mediapipe.landmarker.close).toHaveBeenCalledOnce()
  })
})

describe('a browser without WebGL', () => {
  it('is known by its canvas', () => {
    expect(hasWebGL()).toBe(true)
    browserDraws('webgl')
    expect(hasWebGL()).toBe(true) // the older kind is enough
    browserDraws('2d')
    expect(hasWebGL()).toBe(false)
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(hasWebGL()).toBe(false)
  })

  it('is turned away before anything is downloaded', async () => {
    // The model would load and then fail on its first camera frame.
    browserDraws('2d')
    await expect(loadPoseTracker()).rejects.toThrow('no WebGL')
    expect(mediapipe.forVisionTasks).not.toHaveBeenCalled()
    expect(mediapipe.createFromOptions).not.toHaveBeenCalled()
  })
})

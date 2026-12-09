// MediaPipe Pose Landmarker in the browser: the same model family the CV service
// runs on uploads (services/cv-pipeline/app/pose.py), here on the camera picture
// while it is live. The frames are analysed on this device and go nowhere.
//
// The runtime and the model are served by the app itself, from public/
// (scripts/pose-assets.mjs puts them there). The library is imported on demand,
// so only people who open live coaching download it.

import type { Pose } from './geometry'

export const WASM_PATH = '/mediapipe/wasm'
export const MODEL_PATH = '/models/pose_landmarker_full.task'

export interface PoseTracker {
  /** Where the model runs: the graphics chip, or the processor when that is not available. */
  backend: 'GPU' | 'CPU'
  /** The person in the video's current frame, in pixels of that frame, or null
   *  when nobody is found. `t` is in milliseconds and must grow from call to call. */
  detect(video: HTMLVideoElement, t: number): Pose | null
  close(): void
}

/** Whether this browser can draw with WebGL. The library puts every camera frame
 *  into a WebGL texture before the model reads it, also when the model itself
 *  runs on the processor. Without WebGL the model loads and then fails on its
 *  first frame, so this is asked before anything is downloaded. */
export function hasWebGL(): boolean {
  const canvas = document.createElement('canvas')
  try {
    return Boolean(canvas.getContext('webgl2') ?? canvas.getContext('webgl'))
  } catch {
    return false
  }
}

/** Rejects when the browser cannot run it: no WebGL, no WebAssembly, or the files did not arrive. */
export async function loadPoseTracker(): Promise<PoseTracker> {
  if (!hasWebGL()) throw new Error('This browser has no WebGL, which the pose model needs to read the camera picture.')
  const { FilesetResolver, PoseLandmarker } = await import('@mediapipe/tasks-vision')
  const fileset = await FilesetResolver.forVisionTasks(WASM_PATH)
  const create = (delegate: 'GPU' | 'CPU') =>
    PoseLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: MODEL_PATH, delegate },
      runningMode: 'VIDEO',
      numPoses: 1,
    })

  let backend: 'GPU' | 'CPU' = 'GPU'
  let landmarker: Awaited<ReturnType<typeof create>>
  try {
    landmarker = await create('GPU')
  } catch {
    backend = 'CPU'
    landmarker = await create('CPU')
  }

  return {
    backend,
    detect(video, t) {
      const found = landmarker.detectForVideo(video, t).landmarks[0]
      if (!found) return null
      // Normalised coordinates must become pixels before any angle is taken, or
      // a 16:9 frame squashes the angle (angles.py).
      const { videoWidth: w, videoHeight: h } = video
      return found.map((p) => ({ x: p.x * w, y: p.y * h, visibility: p.visibility ?? 0 }))
    },
    close: () => landmarker.close(),
  }
}

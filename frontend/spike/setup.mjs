// Spike only: put the files the browser needs where the Vite dev server serves them.
//   node spike/setup.mjs [path/to/test-clip.mp4]
// Copies the MediaPipe WASM runtime from node_modules and the pose models from
// the repository's models/ folder (DVC) into spike/public/, which only the spike
// server serves (spike/vite.config.ts). The folder is git-ignored, and the app's
// own build never sees it.

import { cpSync, existsSync, mkdirSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const frontend = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const mb = (path) => `${(statSync(path).size / 1_048_576).toFixed(1)} MB`

const wasmFrom = join(frontend, 'node_modules/@mediapipe/tasks-vision/wasm')
const wasmTo = join(frontend, 'spike/public/mediapipe/wasm')
mkdirSync(wasmTo, { recursive: true })
cpSync(wasmFrom, wasmTo, { recursive: true })
console.log(`wasm runtime -> spike/public/mediapipe/wasm (${mb(join(wasmTo, 'vision_wasm_internal.wasm'))})`)

const modelsTo = join(frontend, 'spike/public/models')
mkdirSync(modelsTo, { recursive: true })
for (const size of ['lite', 'full']) {
  const name = `pose_landmarker_${size}.task`
  const from = join(frontend, '../models', name)
  if (!existsSync(from)) {
    console.error(`missing ../models/${name}: run "dvc pull models/${name}.dvc" in the repository root`)
    process.exitCode = 1
    continue
  }
  cpSync(from, join(modelsTo, name))
  console.log(`${name} -> spike/public/models (${mb(from)})`)
}

const clip = process.argv[2]
if (clip) {
  const clipsTo = join(frontend, 'spike/public/spike-clips')
  mkdirSync(clipsTo, { recursive: true })
  cpSync(resolve(clip), join(clipsTo, 'clip.mp4'))
  console.log(`test clip -> spike/public/spike-clips/clip.mp4 (${mb(resolve(clip))})`)
}

// Puts the two things the live coaching mode loads in the browser into public/,
// from where the dev server and the production build serve them:
//
//   public/mediapipe/wasm/   the MediaPipe runtime, copied from node_modules so it
//                            always matches the installed @mediapipe/tasks-vision
//   public/models/           the Pose Landmarker model, the same file the CV service
//                            uses (services/cv-pipeline/Dockerfile: full, float16,
//                            release 1), so the browser and the server measure alike
//
// Runs before `npm run dev` and `npm run build`. Both folders are git-ignored.
// The model is copied from the repository's models/ folder when it is there
// (DVC), otherwise downloaded; either way its SHA-256 must match. With
// --optional a model that cannot be fetched is a warning, not an error: the app
// still starts and only live coaching is unavailable.

import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const MODEL = 'pose_landmarker_full.task'
const MODEL_URL = `https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/${MODEL}`
const MODEL_SHA256 = '5134a3aad27a58b93da0088d431f366da362b44e3ccfbe3462b3827a839011b1'
// forVisionTasks(basePath) loads exactly these two files.
const WASM_FILES = ['vision_wasm_internal.js', 'vision_wasm_internal.wasm']

const frontend = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const optional = process.argv.includes('--optional')
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

const wasmTo = join(frontend, 'public/mediapipe/wasm')
mkdirSync(wasmTo, { recursive: true })
for (const file of WASM_FILES) {
  copyFileSync(join(frontend, 'node_modules/@mediapipe/tasks-vision/wasm', file), join(wasmTo, file))
}

async function model() {
  const target = join(frontend, 'public/models', MODEL)
  if (existsSync(target) && sha256(readFileSync(target)) === MODEL_SHA256) return 'already in place'
  mkdirSync(dirname(target), { recursive: true })

  const local = join(frontend, '../models', MODEL)
  if (existsSync(local) && sha256(readFileSync(local)) === MODEL_SHA256) {
    copyFileSync(local, target)
    return 'copied from models/'
  }

  const response = await fetch(MODEL_URL)
  if (!response.ok) throw new Error(`${MODEL_URL} answered ${response.status}`)
  const bytes = Buffer.from(await response.arrayBuffer())
  if (sha256(bytes) !== MODEL_SHA256) throw new Error(`the downloaded ${MODEL} does not have the expected SHA-256`)
  writeFileSync(target, bytes)
  return 'downloaded'
}

try {
  console.log(`pose assets: runtime copied, model ${await model()}`)
} catch (err) {
  const reason = err instanceof Error ? err.message : String(err)
  if (!optional) {
    console.error(`pose assets: could not get the pose model: ${reason}`)
    process.exit(1)
  }
  console.warn(`pose assets: no pose model (${reason}). Live coaching will not start until it is there.`)
}

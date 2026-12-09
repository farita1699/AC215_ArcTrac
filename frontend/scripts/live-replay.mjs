// Runs recordings' landmarks through the live tracker, outside a browser:
//   node scripts/live-replay.mjs <folder>
// For every <name>.json in the folder (a Recording, see src/live/replay.ts) it
// writes <name>.live.json next to it. services/cv-pipeline/eval/live_agreement.py
// uses this to compare live coaching with the CV service on the same landmarks.
//
// The tracker is TypeScript, so it is bundled first (with Vite, into a temporary
// folder) and the bundle is imported.

import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'vite'

const frontend = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const folder = process.argv[2]
if (!folder) {
  console.error('usage: node scripts/live-replay.mjs <folder of recordings>')
  process.exit(2)
}

const out = mkdtempSync(join(tmpdir(), 'arctrac-live-replay-'))
try {
  await build({
    root: frontend,
    configFile: false,
    logLevel: 'error',
    build: {
      ssr: join(frontend, 'src/live/replay.ts'),
      outDir: out,
      emptyOutDir: false,
      rollupOptions: { output: { format: 'esm', entryFileNames: 'replay.mjs' } },
    },
  })
  const { replay } = await import(pathToFileURL(join(out, 'replay.mjs')).href)
  const names = readdirSync(folder).filter((n) => n.endsWith('.json') && !n.endsWith('.live.json')).sort()
  for (const name of names) {
    const recording = JSON.parse(readFileSync(join(folder, name), 'utf8'))
    writeFileSync(join(folder, name.replace(/\.json$/, '.live.json')), JSON.stringify(replay(recording)))
  }
  console.log(`live replay: ${names.length} recording(s)`)
} finally {
  rmSync(out, { recursive: true, force: true })
}

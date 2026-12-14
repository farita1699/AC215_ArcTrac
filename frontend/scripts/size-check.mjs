// The speed budget: fails when the production build sends the browser more
// than it is allowed to. Run it after `npm run build` (npm run size); CI does.
//
// What counts is the size on the wire, so every file is measured gzipped, the
// way the gateway and Cloud Run serve it. The budgets sit a little above what
// the build is today: a change that adds a heavy dependency fails here and has
// to be looked at, while ordinary work on a page does not.
//
//   the app itself   index-*.js, loaded on every page (React, the router, the
//                    data layer and the shell of the app)
//   live coaching    vision_bundle-*.js (MediaPipe) and Record-*.js, loaded
//                    only on the Record page
//   the dashboard    Dashboard-*.js, with the code that draws the exercise as a
//                    turning figure of points (src/components/motion), about
//                    6 kB that no other page needs
//   every other page its own small file, loaded when the page is opened
//   the background   vitruvian-*.webp, the only pictures the app loads: the
//                    drawing's body and its two arms
//
// The charts are drawn by the app (src/components/LineChart.tsx). A chart
// library would be a file of about 100 kB here, which "another page" forbids.

import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'

const ASSETS = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'assets')

/** Budgets in kB, gzipped. The first rule whose pattern matches a file applies. */
const BUDGETS = [
  { what: 'the app itself', pattern: /^index-.*\.js$/, kb: 110 },
  { what: 'pose tracking (MediaPipe)', pattern: /^vision_bundle-.*\.js$/, kb: 50 },
  { what: 'the Record page', pattern: /^Record-.*\.js$/, kb: 20 },
  { what: 'the Dashboard page', pattern: /^Dashboard-.*\.js$/, kb: 12 },
  { what: 'another page or part', pattern: /\.js$/, kb: 6 },
  { what: 'the styles', pattern: /\.css$/, kb: 22 },
  { what: 'the background drawing', pattern: /^vitruvian-.*\.webp$/, kb: 85 },
]
/** All script together: what someone who opens every page has downloaded.
 *  Raised from 215 for full-screen live coaching (the floating, draggable data
 *  panel and its layout add about 2 kB to the Record page). */
const ALL_SCRIPT_KB = 220

if (!existsSync(ASSETS)) {
  console.error('size-check: there is no build in dist/. Run `npm run build` first.')
  process.exit(1)
}

const kb = (bytes) => bytes / 1000
const rows = readdirSync(ASSETS)
  .map((file) => ({ file, rule: BUDGETS.find((b) => b.pattern.test(file)) }))
  .filter((row) => row.rule)
  .map(({ file, rule }) => {
    const size = kb(gzipSync(readFileSync(join(ASSETS, file))).length)
    return { file, what: rule.what, size, budget: rule.kb, over: size > rule.kb }
  })
  .sort((a, b) => b.size - a.size)

const script = rows.filter((row) => row.file.endsWith('.js')).reduce((sum, row) => sum + row.size, 0)
rows.push({ file: 'all script together', what: '', size: script, budget: ALL_SCRIPT_KB, over: script > ALL_SCRIPT_KB })

// The big files and anything over its budget are listed; the many small pages are counted.
const shown = rows.filter((row) => row.over || row.size >= 3 || row.what === '')
const small = rows.length - shown.length
const line = (row) => `| ${row.file} | ${row.what} | ${row.size.toFixed(1)} | ${row.budget} | ${row.over ? 'over' : 'ok'} |`
const table = [
  '| File | What it is | kB gzipped | Budget | |',
  '|---|---|---:|---:|---|',
  ...shown.map(line),
  `| ${small} smaller files | each within its budget | | | ok |`,
].join('\n')

console.log(table)
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Frontend bundle size\n\n${table}\n`)

const over = rows.filter((row) => row.over)
if (over.length > 0) {
  console.error(`\nsize-check: over budget: ${over.map((row) => row.file).join(', ')}.`)
  console.error('Make it smaller, load it only where it is needed, or raise the budget in scripts/size-check.mjs and say why.')
  process.exit(1)
}
console.log('\nsize-check: everything is within its budget.')

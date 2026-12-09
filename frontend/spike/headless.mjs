// Spike only: run the benchmark page in this computer's Google Chrome without
// a window, and print the results as JSON. Needs `npm run spike` running and
// `npm ci` done in e2e/ (Playwright comes from there).
//
//   node spike/headless.mjs                       the test clip (spike/public/spike-clips/clip.mp4)
//   node spike/headless.mjs --camera feed.y4m     Chrome's fake camera playing that file.
//                                                 Without a window the feed stays on its first
//                                                 frame, so this times the model but not a
//                                                 recorder with real work; the clip run does both.
//   options: --seconds 8|30|120   --only full-GPU,lite-GPU   --no-record   --uncapped   --headed
//
// A fake-camera feed: ffmpeg -i clip.mp4 -t 14 -vf scale=1280:720 -r 30 -pix_fmt yuv420p feed.y4m

import { createRequire } from 'node:module'
import { resolve } from 'node:path'

const require = createRequire(new URL('../../e2e/package.json', import.meta.url))
const { chromium } = require('@playwright/test')

const args = process.argv.slice(2)
const value = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined)
const camera = value('--camera')
const seconds = value('--seconds') ?? '8'
const base = value('--url') ?? 'http://localhost:5174'

const query = new URLSearchParams({ source: camera ? 'camera-user' : 'clip', seconds, auto: '1' })
if (args.includes('--no-record')) query.set('record', '0')
if (args.includes('--uncapped')) query.set('cap', '0')
if (value('--only')) query.set('only', value('--only'))

const browser = await chromium.launch({
  channel: 'chrome',
  headless: !args.includes('--headed'),
  args: camera
    ? ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${resolve(camera)}`]
    : ['--autoplay-policy=no-user-gesture-required'],
})
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  page.on('pageerror', (err) => console.error('page error:', err.message))
  await page.goto(`${base}/spike/?${query}`)
  await page.waitForFunction(() => window.__spike?.done, null, { timeout: (Number(seconds) + 30) * 4 * 1000 + 30_000 })
  const out = await page.evaluate(() => ({ status: document.getElementById('status').textContent, ...window.__spike }))
  console.log(JSON.stringify(out, null, 1))
} finally {
  await browser.close()
}

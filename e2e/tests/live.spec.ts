import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { openFromMenu, registerPatient, setTargets } from './helpers'

// Live coaching against the running stack. The browser gets a camera that is not
// one: this project starts Chromium with its built-in fake device (see
// playwright.config.ts), a test pattern with nobody in it. That is enough to
// check everything up to the person: the camera opens, the pose model and its
// runtime arrive from the gateway and run, and the set-up check asks for someone.
//
// The repository keeps no video files, so the test with a person in the picture
// runs only when it is given one:
//
//   E2E_LIVE_CLIP=/path/to/clip.mp4 npx playwright test live
//
// The clip must show one person facing the camera who stands still for two
// seconds and then raises an arm sideways at least E2E_LIVE_REPS times (default
// 3), for example an abduction recording of REHAB24-6.

const MODEL = '/models/pose_landmarker_full.task'
const LOADING_MS = 90_000 // 24 MB of model and runtime, then compiling it

async function openLiveCoaching(page: Page, reps: number) {
  await registerPatient(page)
  await openFromMenu(page, 'Profile and targets')
  await setTargets(page, 'Abduction', { angle: 90, reps })
  await openFromMenu(page, 'Record an exercise')
  await page.getByRole('button', { name: new RegExp(`target 90° × ${reps} reps`) }).click()
  await page.getByRole('tab', { name: 'Live coaching' }).click()
}

test('live coaching opens the camera, loads the pose model and asks for someone to step in', async ({ page }) => {
  test.setTimeout(150_000)
  const uploads: string[] = []
  page.on('request', (r) => {
    if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/v1/sessions') uploads.push(r.url())
  })

  await openLiveCoaching(page, 5)
  await expect(page.getByText(/sent only if you choose to afterwards/)).toBeVisible()

  const model = page.waitForResponse((r) => new URL(r.url()).pathname === MODEL, { timeout: LOADING_MS })
  await page.getByRole('button', { name: 'Start live coaching' }).click()

  // The model comes from the app's own origin, to be kept and checked, not fetched again each time.
  const served = await model
  expect(served.status()).toBe(200)
  expect(served.headers()['cache-control']).toBe('no-cache')
  expect(served.headers()['etag']).toMatch(/^"[0-9a-f]{32}"$/)

  // It runs: the set-up check is up, and with nobody in the picture it says so.
  const checklist = page.getByRole('list', { name: 'Getting into position' })
  await expect(checklist).toBeVisible({ timeout: LOADING_MS })
  await expect(page.getByRole('status').filter({ hasText: 'Step into the picture.' })).toBeVisible({ timeout: 20_000 })
  await expect(checklist.getByRole('listitem')).toHaveCount(5)
  await expect(page.locator('video')).toHaveJSProperty('paused', false)
  // Nothing is being recorded before the set-up check has passed.
  await expect(page.getByText('Recording', { exact: true })).toBeHidden()

  // A browser that already has the model is told to keep it.
  const again = await page.request.get(MODEL, { headers: { 'if-none-match': served.headers()['etag'] } })
  expect(again.status()).toBe(304)

  await page.getByRole('button', { name: 'Turn off' }).click()
  await expect(page.getByRole('button', { name: 'Start live coaching' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Analyse this recording' })).toBeHidden()
  expect(uploads).toEqual([])
})

test('a coached set is recorded, sent and reported with the live numbers beside it', async ({ page }) => {
  const clip = process.env.E2E_LIVE_CLIP
  test.skip(!clip, 'needs a video of a person: set E2E_LIVE_CLIP (the repository keeps no video files)')
  test.setTimeout(300_000)
  const reps = Number(process.env.E2E_LIVE_REPS ?? 3)

  // The clip plays in the page and is handed to the app as its camera. This
  // stand-in needs graphics acceleration: drawn in software, Chromium records
  // black frames from it, and the service then finds nobody in the recording.
  await page.route('**/__live-clip.mp4', (route) => route.fulfill({ body: readFileSync(clip!), contentType: 'video/mp4' }))
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const video = document.createElement('video')
      video.src = '/__live-clip.mp4'
      video.muted = true
      video.loop = true
      video.playsInline = true
      video.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0.01;pointer-events:none'
      document.body.append(video)
      await video.play()
      ;(window as unknown as { __liveClip: HTMLVideoElement }).__liveClip = video
      return (video as HTMLVideoElement & { captureStream(): MediaStream }).captureStream()
    }
  })

  await openLiveCoaching(page, reps)
  await page.getByRole('button', { name: 'Start live coaching' }).click()
  await expect(page.getByRole('list', { name: 'Getting into position' })).toBeVisible({ timeout: LOADING_MS })

  // The set-up check passes, the recording starts, and the repetitions are counted.
  await expect(page.getByText('Recording', { exact: true })).toBeVisible({ timeout: 60_000 })
  await expect(page.getByRole('status', { name: 'Repetitions' })).toContainText(`${reps} of ${reps}`, { timeout: 120_000 })
  // The person in the clip would go on: hold the picture still, as someone who has finished.
  await page.evaluate(() => (window as unknown as { __liveClip: HTMLVideoElement }).__liveClip.pause())

  const summary = page.getByRole('region', { name: 'Live set summary' })
  await expect(summary.getByRole('heading', { name: 'Set complete' })).toBeVisible({ timeout: 30_000 })
  await expect(summary).toContainText(`${reps} of ${reps} repetitions`)
  await expect(summary).toContainText(/This set was recorded \(\d+(\.\d)? MB\) and is still on this device/)
  const best = Number(/best (\d+)°/.exec(await summary.innerText())![1])

  await page.getByRole('button', { name: 'Analyse this recording' }).click()
  await expect(page).toHaveURL(/\/sessions\/\d+$/)

  // The backend stored the clip and the live summary; the CV service measured the clip again.
  const measured = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Measurements' }) })
  await expect(measured).toBeVisible({ timeout: 120_000 })
  const live = page.locator('section').filter({ has: page.getByRole('heading', { name: 'During the recording: live coaching' }) })
  await expect(live).toContainText(`${reps} of ${reps} repetitions counted, best ${best}°`)
  await expect(live).toContainText('The set was completed.')
  await expect(live).toContainText('Live estimates from the device that made the recording.')

  // Two measurements of the same movement, one live and one from the recording.
  const stat = async (label: string) => Number(/[\d.]+/.exec(await measured.getByText(label, { exact: true }).locator('..').innerText())![0])
  expect(Math.abs((await stat('Repetitions')) - reps)).toBeLessThanOrEqual(1)
  expect(Math.abs((await stat('Peak angle')) - best)).toBeLessThanOrEqual(5)
})

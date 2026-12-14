import { expect, test } from '@playwright/test'
import { makeClip, openFromMenu, registerPatient, setTargets } from './helpers'

test('targets entered on the profile reach the dashboard and the record page', async ({ page }) => {
  await registerPatient(page, { surgeryWeeksAgo: 9 })
  await expect(page.getByText('No exercise targets are set yet')).toBeVisible()

  await openFromMenu(page, 'Profile and targets')
  await setTargets(page, 'Flexion', { angle: 120, reps: 10, limit: 140 })
  await expect(page.getByRole('listitem').filter({ hasText: 'Flexion' }).filter({ hasText: '120°' })).toBeVisible()

  await openFromMenu(page, 'Dashboard')
  await expect(page.getByText('No exercise targets are set yet')).toBeHidden()
  await expect(page.getByText('Target angle').locator('..')).toContainText('120')

  await openFromMenu(page, 'Record an exercise')
  const flexion = page.getByRole('button', { name: /target 120° × 10 reps · do not exceed 140°/ })
  await expect(flexion).toBeEnabled()
  // Exercises without targets cannot be recorded.
  await expect(page.getByRole('button', { name: /No targets set/ })).toHaveCount(3)
  for (const other of await page.getByRole('button', { name: /No targets set/ }).all()) {
    await expect(other).toBeDisabled()
  }
})

test('an uploaded clip goes through the pipeline and is turned back by the quality check', async ({ page }) => {
  await registerPatient(page)
  await openFromMenu(page, 'Profile and targets')
  await setTargets(page, 'Abduction', { angle: 90, reps: 8 })

  await openFromMenu(page, 'Record an exercise')
  await page.getByRole('button', { name: /target 90° × 8 reps/ }).click()
  await page.getByRole('tab', { name: 'Upload a video file' }).click()
  await page.getByLabel('Video file').setInputFiles({
    name: 'no-person.webm',
    mimeType: 'video/webm',
    buffer: await makeClip(page),
  })
  await page.getByRole('button', { name: 'Analyse this recording' }).click()

  // Backend stores the clip, the CV service finds no person in it, and the
  // session page reports that instead of a measurement.
  await expect(page).toHaveURL(/\/sessions\/\d+$/)
  await expect(page.getByRole('heading', { name: 'This recording needs a retake' })).toBeVisible({ timeout: 45_000 })
  await expect(page.getByRole('link', { name: 'Record again' })).toBeVisible()

  await openFromMenu(page, 'Sessions')
  await expect(page.getByRole('row').filter({ hasText: 'Abduction' })).toHaveCount(1)
})

test('a health check-in is saved and listed', async ({ page }) => {
  await registerPatient(page)
  await openFromMenu(page, 'Health check-in')

  const note = `Stiff after sleeping ${Date.now()}`
  await page.getByRole('slider').fill('3')
  await page.getByLabel(/^Notes/).fill(note)
  await page.getByRole('button', { name: 'Save check-in' }).click()

  const previous = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Previous check-ins' }) })
  await expect(previous.getByText(note)).toBeVisible()
  await expect(previous.getByText('Pain 3/10')).toBeVisible()
})

test('the assistant answers a question and the conversation is kept', async ({ page }) => {
  await registerPatient(page, { surgeryWeeksAgo: 5 })
  // The assistant is a panel that opens over any page, from the button in the corner
  // (the dashboard has a second button that opens the same panel).
  const openAssistant = () => page.getByRole('button', { name: 'Ask the assistant' }).first().click()
  await openAssistant()

  const question = 'How long is the sling usually worn after surgery?'
  await page.getByLabel('Your question').fill(question)
  await page.getByLabel('Your question').press('Enter')

  const answers = page.getByRole('listitem').filter({ hasText: 'Assistant:' })
  await expect(answers.first()).toBeVisible({ timeout: 45_000 })
  // More than the screen-reader prefix: the reply has text of its own.
  expect((await answers.first().innerText()).length).toBeGreaterThan(40)

  await page.reload()
  await openAssistant()
  await expect(page.getByRole('listitem').filter({ hasText: question })).toBeVisible()
  await expect(answers.first()).toBeVisible()
})

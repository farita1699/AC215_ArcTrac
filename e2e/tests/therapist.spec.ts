import { expect, test } from '@playwright/test'
import { openFromMenu, registerPatient, registerTherapist, setTargets } from './helpers'

test('a therapist links a patient, sets targets, and the patient sees them', async ({ browser }) => {
  // Two browsers, as two people would have.
  const ptContext = await browser.newContext()
  const patientContext = await browser.newContext()
  const pt = await ptContext.newPage()
  const patientPage = await patientContext.newPage()

  const therapist = await registerTherapist(pt)
  await expect(pt.getByText(/No patients/i)).toBeVisible()

  await openFromMenu(pt, 'Profile')
  const card = pt.locator('section').filter({ has: pt.getByRole('heading', { name: 'Your link code' }) })
  const code = (await card.locator('.font-mono').innerText()).trim()
  expect(code).toMatch(/^[A-Z2-9]{8}$/)

  const patient = await registerPatient(patientPage, { surgeryWeeksAgo: 6, linkCode: code })
  await openFromMenu(patientPage, 'Profile and targets')
  await expect(patientPage.getByText(`${therapist.name} sets these targets`)).toBeVisible()
  // A linked patient cannot edit the targets.
  await expect(patientPage.getByRole('button', { name: 'Add targets' })).toHaveCount(0)

  await openFromMenu(pt, 'Patients')
  await pt.getByRole('link', { name: patient.name }).click()
  await expect(pt.getByRole('heading', { name: patient.name })).toBeVisible()
  await setTargets(pt, 'Scaption', { angle: 100, reps: 12, limit: 120 })

  await patientPage.reload()
  const row = patientPage.getByRole('listitem').filter({ hasText: 'Scaption' })
  await expect(row).toContainText('100°')
  await openFromMenu(patientPage, 'Record an exercise')
  await expect(patientPage.getByRole('button', { name: /target 100° × 12 reps · do not exceed 120°/ })).toBeEnabled()

  // Another therapist does not see this patient.
  const otherContext = await browser.newContext()
  const other = await otherContext.newPage()
  await registerTherapist(other)
  await expect(other.getByRole('link', { name: patient.name })).toHaveCount(0)

  await Promise.all([ptContext.close(), patientContext.close(), otherContext.close()])
})

test('a wrong link code is refused at registration', async ({ page }) => {
  await page.goto('/register')
  await page.getByLabel(/^Your name/).fill('Pat Wrongcode')
  await page.getByLabel(/^Username/).fill(`e2e-wrong-${Date.now().toString(36)}`)
  await page.getByLabel(/^Password(?! again)/).fill('not-used-elsewhere-1')
  await page.getByLabel(/^Password again/).fill('not-used-elsewhere-1')
  await page.getByLabel(/^Therapist link code/).fill('ZZZZZZZZ')
  await page.getByRole('button', { name: 'Create account' }).click()

  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page).toHaveURL(/\/register$/)
})

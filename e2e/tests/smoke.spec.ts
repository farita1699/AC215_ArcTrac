import { expect, test } from '@playwright/test'
import { openFromMenu, registerPatient, signOut } from './helpers'

// The shortest path through the app. It also runs at phone width (see the
// "phone" project in playwright.config.ts).

test('a visitor is sent to the sign-in page', async ({ page }) => {
  await page.goto('/')
  await expect(page).toHaveURL(/\/login$/)
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Create an account' })).toBeVisible()
})

test('a new patient registers, looks around and signs out', async ({ page }) => {
  const account = await registerPatient(page, { surgeryWeeksAgo: 7 })

  // The dashboard places the patient on the roadmap from the surgery date.
  await expect(page.getByText('Week 7 since surgery')).toBeVisible()
  await expect(page.getByText(/You are here: week 7/)).toBeVisible()
  await expect(page.getByText('No exercise targets are set yet')).toBeVisible()

  await openFromMenu(page, 'Exercise guide')
  await expect(page.getByRole('heading', { name: 'Exercise guide', exact: true })).toBeVisible()
  for (const view of ['How to do it', 'Recording it', 'What ArcTrac looks at']) {
    await expect(page.getByRole('heading', { name: view })).toHaveCount(4) // one per exercise
  }

  await openFromMenu(page, 'Official handbooks')
  await expect(page.getByRole('heading', { name: 'Official handbooks' })).toBeVisible()
  await expect(page.getByRole('link').filter({ hasText: /./ }).first()).toBeVisible()

  await openFromMenu(page, 'Profile and targets')
  await expect(page.getByText(`Signed in as ${account.username}`)).toBeVisible()

  await signOut(page)
  // The session is gone: a protected page leads back to sign-in.
  await page.goto('/sessions')
  await expect(page).toHaveURL(/\/login$/)
})

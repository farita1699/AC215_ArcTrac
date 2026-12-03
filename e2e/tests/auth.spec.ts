import { expect, test } from '@playwright/test'
import { newAccount, PASSWORD, registerPatient, signIn, signOut } from './helpers'

test('signing in needs the right password', async ({ page }) => {
  const account = await registerPatient(page)
  await signOut(page)

  await signIn(page, account.username, `${PASSWORD}-wrong`)
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page).toHaveURL(/\/login$/)

  await signIn(page, account.username)
  await expect(page.getByRole('heading', { name: `Hello, ${account.name}` })).toBeVisible()
})

test('the session survives a reload and ends on sign-out', async ({ page }) => {
  const account = await registerPatient(page)
  await page.reload()
  await expect(page.getByRole('heading', { name: `Hello, ${account.name}` })).toBeVisible()

  await signOut(page)
  const me = await page.request.get('/api/v1/auth/me')
  expect(me.status()).toBe(401)
})

test('a username can only be taken once', async ({ page }) => {
  const account = await registerPatient(page)
  await signOut(page)

  await page.goto('/register')
  await page.getByLabel(/^Your name/).fill('Someone Else')
  await page.getByLabel(/^Username/).fill(account.username)
  await page.getByLabel(/^Password(?! again)/).fill(PASSWORD)
  await page.getByLabel(/^Password again/).fill(PASSWORD)
  await page.getByRole('button', { name: 'Create account' }).click()

  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page).toHaveURL(/\/register$/)
})

test('registration refuses two different passwords', async ({ page }) => {
  const account = newAccount('patient')
  await page.goto('/register')
  await page.getByLabel(/^Your name/).fill(account.name)
  await page.getByLabel(/^Username/).fill(account.username)
  await page.getByLabel(/^Password(?! again)/).fill(PASSWORD)
  await page.getByLabel(/^Password again/).fill(`${PASSWORD}x`)
  await page.getByRole('button', { name: 'Create account' }).click()

  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page).toHaveURL(/\/register$/)
})

test('a patient cannot open the therapist pages', async ({ page }) => {
  await registerPatient(page)
  await page.goto('/pt')
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible()
  const list = await page.request.get('/api/v1/therapist/patients')
  expect(list.status()).toBe(403)
})

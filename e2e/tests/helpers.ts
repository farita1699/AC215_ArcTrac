import { randomBytes } from 'node:crypto'
import { expect, type Page } from '@playwright/test'

/** One random password for every account a run creates. Nothing is stored. */
export const PASSWORD = randomBytes(12).toString('base64url')

export type Account = { name: string; username: string }

let counter = 0

/** A name and username no earlier run can have used. */
export function newAccount(kind: 'patient' | 'pt'): Account {
  const tag = `${Date.now().toString(36)}${randomBytes(3).toString('hex')}${counter++}`
  return {
    name: kind === 'pt' ? `Dr Test ${tag.slice(-5)}` : `Pat Test ${tag.slice(-5)}`,
    username: `e2e-${kind}-${tag}`,
  }
}

/** yyyy-mm-dd for a date this many weeks ago, as a date input wants it. Three days
 *  into that week, so the week number is the same in every time zone. */
export function weeksAgo(weeks: number): string {
  const d = new Date(Date.now() - (weeks * 7 + 3) * 24 * 3600 * 1000)
  return d.toISOString().slice(0, 10)
}

async function fillAccountFields(page: Page, account: Account) {
  await page.getByLabel(/^Your name/).fill(account.name)
  await page.getByLabel(/^Username/).fill(account.username)
  await page.getByLabel(/^Password(?! again)/).fill(PASSWORD)
  await page.getByLabel(/^Password again/).fill(PASSWORD)
}

/** Creates a patient account through the registration page and lands on the dashboard. */
export async function registerPatient(
  page: Page,
  opts: { surgeryWeeksAgo?: number; linkCode?: string } = {},
): Promise<Account> {
  const account = newAccount('patient')
  await page.goto('/register')
  await expect(page.getByRole('heading', { name: 'Create an account' })).toBeVisible()
  await fillAccountFields(page, account)
  if (opts.surgeryWeeksAgo != null) await page.getByLabel(/^Surgery date/).fill(weeksAgo(opts.surgeryWeeksAgo))
  if (opts.linkCode) await page.getByLabel(/^Therapist link code/).fill(opts.linkCode)
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page.getByRole('heading', { name: `Hello, ${account.name}` })).toBeVisible()
  return account
}

/** Creates a therapist account and lands on the patient list. */
export async function registerTherapist(page: Page): Promise<Account> {
  const account = newAccount('pt')
  await page.goto('/register')
  await page.getByText('Physical therapist', { exact: true }).click()
  await fillAccountFields(page, account)
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page.getByRole('heading', { name: 'Patients', exact: true })).toBeVisible()
  return account
}

export async function signIn(page: Page, username: string, password = PASSWORD) {
  await page.goto('/login')
  await page.getByLabel(/^Username/).fill(username)
  await page.getByLabel(/^Password/).fill(password)
  await page.getByRole('button', { name: 'Sign in' }).click()
}

/** Opens a page from the navigation at the top of the window. At phone width
 *  every link is behind the Menu button. On a wide window a link is either in
 *  the bar itself or in the menu of one of its groups ("Learn", "Reference"),
 *  which is opened to reach it. */
export async function openFromMenu(page: Page, label: string) {
  // The bar is there once the signed-in frame is; before that, nothing below can tell which layout it is.
  await expect(page.getByRole('link', { name: 'ArcTrac home' })).toBeVisible()
  const nav = page.getByRole('navigation', { name: 'Main' })
  const link = nav.getByRole('link', { name: label, exact: true })
  const menu = page.getByRole('button', { name: /menu/i })
  if (await menu.isVisible()) {
    await menu.click()
  } else if (!(await link.isVisible())) {
    // Open the menu of each group in turn until the link shows. Opening one closes the one before.
    const groups = nav.locator('button[aria-expanded]')
    const count = await groups.count()
    for (let i = 0; i < count && !(await link.isVisible()); i++) await groups.nth(i).click()
  }
  await link.click()
}

export async function signOut(page: Page) {
  const menu = page.getByRole('button', { name: /menu/i })
  if (await menu.isVisible()) await menu.click()
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible()
}

/** Sets the targets for one exercise in the plan editor on the page (profile or
 *  the therapist's patient page). `exercise` is the label shown, e.g. "Flexion". */
export async function setTargets(
  page: Page,
  exercise: string,
  targets: { angle: number; reps: number; limit?: number },
) {
  const row = page.getByRole('listitem').filter({ hasText: exercise }).filter({ hasText: 'No targets set' })
  await row.getByRole('button', { name: 'Add targets' }).click()
  await expect(page.getByRole('button', { name: 'Save targets' })).toBeVisible()
  await page.getByLabel(/^Target angle/).fill(String(targets.angle))
  await page.getByLabel(/^Repetitions/).fill(String(targets.reps))
  if (targets.limit != null) await page.getByLabel(/^Do not exceed/).fill(String(targets.limit))
  await page.getByRole('button', { name: 'Save targets' }).click()
  await expect(page.getByRole('button', { name: 'Save targets' })).toBeHidden()
}

/** A two-second clip of a moving bar, recorded in the browser from a canvas. No
 *  person is in it, so the quality check must turn it back. Made here because the
 *  repository keeps no video files. */
export async function makeClip(page: Page): Promise<Buffer> {
  const base64 = await page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = 320
    canvas.height = 240
    const ctx = canvas.getContext('2d')!
    const recorder = new MediaRecorder(canvas.captureStream(15), { mimeType: 'video/webm' })
    const parts: Blob[] = []
    recorder.ondataavailable = (e) => parts.push(e.data)
    const stopped = new Promise((resolve) => (recorder.onstop = resolve))
    recorder.start()
    const start = performance.now()
    await new Promise<void>((resolve) => {
      const draw = () => {
        const t = performance.now() - start
        ctx.fillStyle = '#dfe6ee'
        ctx.fillRect(0, 0, 320, 240)
        ctx.fillStyle = '#2671cf'
        ctx.fillRect((t / 8) % 300, 100, 20, 40)
        if (t < 2000) setTimeout(draw, 50)
        else resolve()
      }
      draw()
    })
    recorder.stop()
    await stopped
    const bytes = new Uint8Array(await new Blob(parts).arrayBuffer())
    let binary = ''
    for (const b of bytes) binary += String.fromCharCode(b)
    return btoa(binary)
  })
  return Buffer.from(base64, 'base64')
}

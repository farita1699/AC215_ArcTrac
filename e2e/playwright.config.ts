import { defineConfig, devices } from '@playwright/test'

// The tests drive a real browser against a stack that is already running:
// `docker compose up --build --wait` (or `make up`) serves it at http://localhost:3000.
// Point E2E_BASE_URL somewhere else to test another copy, for example the Vite
// dev server at http://localhost:5173.
const baseURL = process.env.E2E_BASE_URL ?? 'http://localhost:3000'
// E2E_BROWSER_CHANNEL=chrome runs the tests in the Chrome already installed on
// this machine instead of the Chromium that `npx playwright install` downloads.
const channel = process.env.E2E_BROWSER_CHANNEL || undefined

export default defineConfig({
  testDir: './tests',
  // Every test registers its own accounts, so tests do not depend on each other
  // or on what is already in the database.
  fullyParallel: true,
  workers: process.env.CI ? 2 : undefined,
  retries: process.env.CI ? 1 : 0,
  forbidOnly: !!process.env.CI,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI
    ? [['github'], ['list'], ['html', { open: 'never' }]]
    : [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL,
    channel,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    locale: 'en-US',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] }, testIgnore: /live\.spec\.ts/ },
    // The same flows at phone width, where the navigation is behind a Menu button.
    { name: 'phone', use: { ...devices['Pixel 7'] }, testMatch: /smoke\.spec\.ts/ },
    // Live coaching needs a camera. Chromium's fake device stands in for one (a
    // test pattern, nobody in it) and its permission prompt is answered for us.
    // The pose model reads each frame through WebGL: on a machine without a
    // graphics card (a CI runner) the last flag lets Chromium draw it in software.
    {
      name: 'live',
      testMatch: /live\.spec\.ts/,
      use: {
        ...devices['Desktop Chrome'],
        permissions: ['camera'],
        launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--enable-unsafe-swiftshader'] },
      },
    },
  ],
})

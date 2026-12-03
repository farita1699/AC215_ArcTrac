import { defineConfig, devices } from '@playwright/test'

// The tests drive a real browser against a stack that is already running:
// `docker compose up --build --wait` (or `make up`) serves it at http://localhost:3000.
// Point E2E_BASE_URL somewhere else to test another copy, for example the Vite
// dev server at http://localhost:5173.
const baseURL = process.env.E2E_BASE_URL ?? 'http://localhost:3000'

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
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    locale: 'en-US',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    // The same flows at phone width, where the sidebar becomes a menu.
    { name: 'phone', use: { ...devices['Pixel 7'] }, testMatch: /smoke\.spec\.ts/ },
  ],
})

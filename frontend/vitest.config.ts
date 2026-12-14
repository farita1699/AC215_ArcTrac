import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// Unit and component tests (npm test, npm run coverage). Kept apart from
// vite.config.ts so the dev server and the production build are not touched.
export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['./src/test/setup.tsx'],
    // A fixed zone west of UTC: dates in the tests read the same on every
    // machine, and a calendar day read as UTC midnight would show as the day before.
    env: { TZ: 'America/New_York' },
    restoreMocks: true,
    unstubGlobals: true,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      // The motion engine only draws on a canvas, which jsdom does not have: the
      // test setup hands it a stand-in, so there is nothing drawn to check.
      exclude: [
        'src/main.tsx',
        'src/api/types.ts',
        'src/**/*.test.{ts,tsx}',
        'src/test/**',
        'src/components/motion/engine.ts',
      ],
      reporter: ['text', 'json-summary', 'lcov'],
      reportsDirectory: './coverage',
      // A few points under what the suite reaches (about 99% of lines and 96% of
      // branches), so a change that leaves new code untested fails the run
      // while a small refactor does not.
      thresholds: { statements: 96, branches: 92, functions: 95, lines: 96 },
    },
  },
})

import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, expect, vi } from 'vitest'

// jsdom cannot say what the person prefers. The tests run as for someone who
// asked for reduced motion: nothing moves by itself, so a page changes only
// when a test does something (useSweep.test.ts turns motion on for itself).
window.matchMedia = ((query: string) => ({ matches: query.includes('prefers-reduced-motion'), media: query })) as typeof window.matchMedia

// jsdom has no layout, so it does not scroll.
window.scrollTo = vi.fn()
Element.prototype.scrollIntoView = vi.fn()

// jsdom cannot draw: a canvas has no context (rather than jsdom's "not implemented"
// error on every call). Tests that draw spy on getContext themselves.
HTMLCanvasElement.prototype.getContext = (() => null) as typeof HTMLCanvasElement.prototype.getContext

// No test talks to a real server. A request that gets as far as fetch means an
// api method was left unmocked: the test fails and names the address.
const unmockedFetch = vi.fn((input: RequestInfo | URL) => Promise.reject(new Error(`Unmocked request to ${String(input)}`)))
globalThis.fetch = unmockedFetch

afterEach(() => {
  cleanup()
  const unmocked = unmockedFetch.mock.calls.map(([input]) => String(input))
  unmockedFetch.mockClear()
  expect(unmocked, 'requests that reached fetch without a mock').toEqual([])
})

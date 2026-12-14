import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import type { ComponentProps } from 'react'
import type { ResponsiveContainer } from 'recharts'
import { afterEach, expect, vi } from 'vitest'

// Recharts' ResponsiveContainer measures its parent, and in jsdom nothing has a
// size, so it would draw no chart at all. A fixed size makes the charts render.
vi.mock('recharts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('recharts')>()
  return {
    ...actual,
    ResponsiveContainer: ({ children }: Pick<ComponentProps<typeof ResponsiveContainer>, 'children'>) => (
      <actual.ResponsiveContainer width={800} height={300}>
        {children}
      </actual.ResponsiveContainer>
    ),
  }
})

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

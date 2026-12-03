import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactElement } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { vi } from 'vitest'
import { AuthContext, type AuthState } from '../auth/context'

/** An auth state for components that call `useAuth`, with spies for the actions. */
export function fakeAuth(over: Partial<AuthState> = {}): AuthState {
  return {
    account: null,
    loading: false,
    error: null,
    retry: vi.fn(),
    signIn: vi.fn(async () => {}),
    register: vi.fn(async () => {}),
    signOut: vi.fn(async () => {}),
    ...over,
  }
}

interface Options {
  /** The address the app is at. */
  route?: string
  /** What `useAuth` answers. Left out, there is no auth context above the component. */
  auth?: AuthState
}

/** Renders with what every page needs around it: a query client that does not
 *  retry (a failed request shows its error at once) and a router held in memory. */
export function renderApp(ui: ReactElement, { route = '/', auth }: Options = {}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const user = userEvent.setup()
  const view = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[route]}>
        {auth ? <AuthContext.Provider value={auth}>{ui}</AuthContext.Provider> : ui}
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return { ...view, user, queryClient }
}

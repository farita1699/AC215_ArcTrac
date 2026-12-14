import { screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import App from './App'
import { ApiError, api } from './api/client'
import type { AuthState } from './auth/context'
import {
  guide,
  makeAdherence,
  makePatient,
  makePlan,
  makeRoadmap,
  makeSession,
  makeSummary,
  patientAccount,
  therapistAccount,
} from './test/fixtures'
import { fakeAuth, renderApp } from './test/render'

// The signed-in pages are loaded on demand; the first one of a run can take a moment.
const SOON = { timeout: 10_000 }

/** The server's answers for the pages these tests land on. */
function serve() {
  vi.spyOn(api, 'me').mockResolvedValue(makePatient())
  vi.spyOn(api, 'plan').mockResolvedValue([makePlan()])
  vi.spyOn(api, 'adherence').mockResolvedValue(makeAdherence())
  vi.spyOn(api, 'roadmap').mockResolvedValue(makeRoadmap())
  vi.spyOn(api, 'sessions').mockResolvedValue([makeSummary()])
  vi.spyOn(api, 'progress').mockResolvedValue({ points: [] })
  vi.spyOn(api, 'healthUpdates').mockResolvedValue([])
  vi.spyOn(api, 'session').mockResolvedValue(makeSession({ exercise: 'scaption' }))
  vi.spyOn(api, 'chatMessages').mockResolvedValue([])
  vi.spyOn(api, 'exerciseGuide').mockResolvedValue(guide)
  vi.spyOn(api, 'news').mockResolvedValue({ items: [], topics: [], refreshed_at: null, refreshing: false })
  vi.spyOn(api, 'handbooks').mockResolvedValue({ handbooks: [] })
  vi.spyOn(api, 'library').mockResolvedValue({ sources: [] })
  vi.spyOn(api, 'ptPatients').mockResolvedValue([])
  vi.spyOn(api, 'ptPatient').mockResolvedValue({
    patient: makePatient(),
    plan: [],
    health_updates: [],
    sessions: [],
    adherence: makeAdherence(),
  })
  vi.spyOn(api, 'ptProgress').mockResolvedValue({ points: [] })
  vi.spyOn(api, 'ptSession').mockResolvedValue(makeSession({ exercise: 'abduction' }))
}

function show(route: string, auth: Partial<AuthState>) {
  serve()
  const state = fakeAuth(auth)
  return { ...renderApp(<App />, { route, auth: state }), auth: state }
}

// The navigation of a wide window, in the pill at the top. Its first links are
// always there; those of a group are in the page while the group's menu is open.
const menu = () => screen.getAllByRole('navigation', { name: 'Main' })[0]
/** Every link of the navigation, as the sheet behind the Menu button lists them. The sheet is left open. */
async function menuLinks(user: ReturnType<typeof show>['user']) {
  await user.click(screen.getByRole('button', { name: 'Menu' }))
  const sheet = screen.getAllByRole('navigation', { name: 'Main' })[1]
  return within(sheet).getAllByRole('link').map((link) => link.textContent)
}

describe('before the app knows who is signed in', () => {
  it('says it is loading', () => {
    show('/', { loading: true })
    expect(screen.getByText('Loading ArcTrac…')).toBeInTheDocument()
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Welcome back' })).not.toBeInTheDocument()
  })

  it('says when the server cannot be reached, and tries again on request', async () => {
    const { user, auth } = show('/', { error: new ApiError(0, 'Could not reach ArcTrac. Check your connection and try again.') })
    expect(screen.getByRole('heading', { name: 'ArcTrac is not reachable' })).toBeInTheDocument()
    expect(screen.getByText('Could not reach ArcTrac. Check your connection and try again.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(auth.retry).toHaveBeenCalledTimes(1)
  })
})

describe('signed out', () => {
  it.each(['/', '/sessions/3', '/pt', '/nowhere'])('sends %s to the sign-in page', (route) => {
    show(route, { account: null })
    expect(screen.getByRole('heading', { level: 1, name: 'Welcome back' })).toBeInTheDocument()
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
  })

  it('shows the page for creating an account', () => {
    show('/register', { account: null })
    expect(screen.getByRole('heading', { level: 1, name: 'Create an account' })).toBeInTheDocument()
  })

  it('goes from signing in to creating an account and back', async () => {
    const { user } = show('/login', { account: null })
    await user.click(screen.getByRole('link', { name: 'Create an account' }))
    expect(screen.getByRole('heading', { level: 1, name: 'Create an account' })).toBeInTheDocument()
    await user.click(screen.getByRole('link', { name: 'Sign in' }))
    expect(screen.getByRole('heading', { level: 1, name: 'Welcome back' })).toBeInTheDocument()
  })
})

describe('a patient', () => {
  it('sees the patient navigation and lands on the dashboard', async () => {
    const { user } = show('/', { account: patientAccount })
    expect(await menuLinks(user)).toEqual([
      'Dashboard',
      'Record an exercise',
      'Sessions',
      'Health check-in',
      'Ask the assistant',
      'Exercise guide',
      'Recovery technology',
      'Official handbooks',
      'Profile and targets',
    ])
    expect(await screen.findByRole('heading', { level: 1, name: 'Hello, Maria Lopez' }, SOON)).toBeInTheDocument()
    expect(within(menu()).getByRole('link', { name: 'Dashboard' })).toHaveAttribute('aria-current', 'page')
  })

  it.each([
    ['/record', 'Record an exercise'],
    ['/sessions', 'Sessions'],
    ['/sessions/7', /^Scaption · /],
    ['/health', 'Health check-in'],
    ['/chat', 'Ask the assistant'],
    ['/guide', 'Exercise guide'],
    ['/news', 'Recovery technology'],
    ['/handbook', 'Official handbooks'],
    ['/profile', 'Profile and targets'],
  ])('finds the page at %s', async (route, title) => {
    show(route, { account: patientAccount })
    expect(await screen.findByRole('heading', { level: 1, name: title }, SOON)).toBeInTheDocument()
  })

  it('has no way to the therapist pages', async () => {
    const { user } = show('/pt', { account: patientAccount })
    expect(await menuLinks(user)).not.toContain('Patients')
    expect(screen.queryByRole('link', { name: 'Patients' })).not.toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to the start page' })).toHaveAttribute('href', '/')
  })

  it.each(['/login', '/register'])('is sent from %s to the dashboard', async (route) => {
    show(route, { account: patientAccount })
    expect(await screen.findByRole('heading', { level: 1, name: 'Hello, Maria Lopez' }, SOON)).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Welcome back' })).not.toBeInTheDocument()
  })

  it('moves between pages through the navigation', async () => {
    const { user } = show('/', { account: patientAccount })
    await screen.findByRole('heading', { level: 1, name: 'Hello, Maria Lopez' }, SOON)
    await user.click(within(menu()).getByRole('link', { name: 'Health check-in' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Health check-in' }, SOON)).toBeInTheDocument()
    expect(within(menu()).getByRole('link', { name: 'Health check-in' })).toHaveAttribute('aria-current', 'page')

    await user.click(within(menu()).getByRole('link', { name: 'Sessions' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Sessions' }, SOON)).toBeInTheDocument()
  })
})

describe('a physical therapist', () => {
  it('sees the therapist navigation and lands on the patient list', async () => {
    const { user } = show('/', { account: therapistAccount })
    // "/" sends a therapist on to the patient list; a menu opened before that would close with the move.
    expect(await screen.findByRole('heading', { level: 1, name: 'Patients' }, SOON)).toBeInTheDocument()
    expect(await menuLinks(user)).toEqual(['Patients', 'Exercise guide', 'Recovery technology', 'Official handbooks', 'Profile'])
    expect(within(menu()).getByRole('link', { name: 'Patients' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByText('Physical therapist · dr.chen')).toBeInTheDocument()
  })

  it.each(['/login', '/register'])('is sent from %s to the patient list', async (route) => {
    show(route, { account: therapistAccount })
    expect(await screen.findByRole('heading', { level: 1, name: 'Patients' }, SOON)).toBeInTheDocument()
  })

  it.each([
    ['/pt', 'Patients'],
    ['/pt/patients/5', 'Maria Lopez'],
    ['/pt/patients/5/sessions/9', /^Abduction · /],
    ['/guide', 'Exercise guide'],
    ['/news', 'Recovery technology'],
    ['/handbook', 'Official handbooks'],
    ['/profile', 'Profile'],
  ])('finds the page at %s', async (route, title) => {
    show(route, { account: therapistAccount })
    expect(await screen.findByRole('heading', { level: 1, name: title }, SOON)).toBeInTheDocument()
  })

  it.each(['/record', '/sessions', '/health', '/chat'])('has no patient page at %s', async (route) => {
    show(route, { account: therapistAccount })
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to the start page' })).toHaveAttribute('href', '/pt')
  })

  it('reaches the profile, which shows the link code', async () => {
    const { user } = show('/pt', { account: therapistAccount })
    await screen.findByRole('heading', { level: 1, name: 'Patients' }, SOON)
    await user.click(within(menu()).getByRole('link', { name: 'Profile' }))
    expect(await screen.findByRole('heading', { name: 'Your link code' }, SOON)).toBeInTheDocument()
  })
})

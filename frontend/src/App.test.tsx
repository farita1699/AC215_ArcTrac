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

const menu = () => screen.getAllByRole('navigation', { name: 'Main' })[0]
const menuLinks = () => within(menu()).getAllByRole('link').map((link) => link.textContent)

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

  it('goes from signing in to resetting a forgotten password and back', async () => {
    const { user } = show('/login', { account: null })
    await user.click(screen.getByRole('link', { name: 'Forgot password?' }))
    expect(screen.getByRole('heading', { level: 1, name: 'Reset your password' })).toBeInTheDocument()
    await user.click(screen.getByRole('link', { name: 'Sign in' }))
    expect(screen.getByRole('heading', { level: 1, name: 'Welcome back' })).toBeInTheDocument()
  })

  it('opens a reset link without being signed in', () => {
    show('/reset-password?token=abc123', { account: null })
    expect(screen.getByRole('heading', { level: 1, name: 'Choose a new password' })).toBeInTheDocument()
  })
})

describe('a patient', () => {
  it('sees the patient navigation and lands on the dashboard', async () => {
    show('/', { account: patientAccount })
    expect(menuLinks()).toEqual([
      'Dashboard',
      'Record an exercise',
      'Sessions',
      'Health check-in',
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
    ['/guide', 'Exercise guide'],
    ['/news', 'Recovery technology'],
    ['/handbook', 'Official handbooks'],
    ['/profile', 'Profile and targets'],
  ])('finds the page at %s', async (route, title) => {
    show(route, { account: patientAccount })
    expect(await screen.findByRole('heading', { level: 1, name: title }, SOON)).toBeInTheDocument()
  })

  it('has no way to the therapist pages', async () => {
    show('/pt', { account: patientAccount })
    expect(within(menu()).queryByRole('link', { name: 'Patients' })).not.toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to the start page' })).toHaveAttribute('href', '/')
  })

  it.each(['/login', '/register', '/forgot-password', '/reset-password?token=abc123'])('is sent from %s to the dashboard', async (route) => {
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

describe("the patient's assistant", () => {
  /** The button in the corner of the page (the dashboard has a second one in its greeting). */
  const corner = () => screen.getAllByRole('button', { name: 'Ask the assistant' }).find((b) => b.hasAttribute('aria-expanded'))

  it('waits in the corner of every page, and is not a page of its own', async () => {
    show('/health', { account: patientAccount })
    await screen.findByRole('heading', { level: 1, name: 'Health check-in' }, SOON)
    expect(corner()).toHaveAttribute('aria-expanded', 'false')
    // It carries the ArcTrac figure, which waves when the pointer or the keyboard is on the button.
    expect(corner()).toHaveClass('group')
    expect(corner()!.querySelector('svg [data-forearm]')).toHaveClass('group-hover:animate-wave', 'group-focus-visible:animate-wave')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument() // nothing is loaded until it opens
    expect(api.chatMessages).not.toHaveBeenCalled()
  })

  it('opens over the page and stays open while the patient moves between pages', async () => {
    const { user } = show('/', { account: patientAccount })
    await screen.findByRole('heading', { level: 1, name: 'Hello, Maria Lopez' }, SOON)
    await user.click(corner()!)

    const panel = screen.getByRole('dialog', { name: 'ArcTrac assistant' })
    expect(await within(panel).findByText('What would you like to know?')).toBeInTheDocument()
    expect(within(panel).getByRole('textbox', { name: 'Your question' })).toHaveFocus()
    expect(corner()).toBeUndefined() // the panel takes the button's place

    await user.type(within(panel).getByRole('textbox', { name: 'Your question' }), 'Is swelling normal?')
    await user.click(within(menu()).getByRole('link', { name: 'Sessions' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Sessions' }, SOON)).toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: 'ArcTrac assistant' })).toBeVisible()
    expect(screen.getByRole('textbox', { name: 'Your question' })).toHaveValue('Is swelling normal?')
  })

  it('is put away with its close button or Escape, keeping the draft, and gives focus back', async () => {
    const { user } = show('/sessions', { account: patientAccount })
    await screen.findByRole('heading', { level: 1, name: 'Sessions' }, SOON)
    await user.click(corner()!)
    await user.type(await screen.findByRole('textbox', { name: 'Your question' }), 'A draft')

    await user.click(screen.getByRole('button', { name: 'Close the assistant' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(corner()).toHaveFocus()

    await user.click(corner()!)
    expect(screen.getByRole('textbox', { name: 'Your question' })).toHaveValue('A draft')
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(corner()).toHaveFocus()
  })

  it('opens from the button in the greeting of the dashboard', async () => {
    const { user } = show('/', { account: patientAccount })
    await screen.findByRole('heading', { level: 1, name: 'Hello, Maria Lopez' }, SOON)
    const greeting = screen.getAllByRole('button', { name: 'Ask the assistant' }).find((b) => !b.hasAttribute('aria-expanded'))
    await user.click(greeting!)
    expect(screen.getByRole('dialog', { name: 'ArcTrac assistant' })).toBeVisible()
  })

  it('has no page at the old address', async () => {
    show('/chat', { account: patientAccount })
    expect(await screen.findByRole('heading', { name: 'Page not found' }, SOON)).toBeInTheDocument()
  })
})

describe('a physical therapist', () => {
  it('sees the therapist navigation and lands on the patient list', async () => {
    show('/', { account: therapistAccount })
    expect(menuLinks()).toEqual(['Patients', 'Exercise guide', 'Recovery technology', 'Official handbooks', 'Profile'])
    expect(await screen.findByRole('heading', { level: 1, name: 'Patients' }, SOON)).toBeInTheDocument()
    expect(within(menu()).getByRole('link', { name: 'Patients' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByText('Physical therapist · dr.chen')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Ask the assistant' })).not.toBeInTheDocument()
  })

  it.each(['/login', '/register', '/forgot-password', '/reset-password?token=abc123'])('is sent from %s to the patient list', async (route) => {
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

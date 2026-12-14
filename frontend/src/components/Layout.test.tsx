import { screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { patientAccount, therapistAccount } from '../test/fixtures'
import { fakeAuth, renderApp } from '../test/render'
import Layout, { type NavGroup } from './Layout'

const nav: NavGroup[] = [
  {
    items: [
      { to: '/', label: 'Dashboard', icon: 'home', end: true },
      { to: '/sessions', label: 'Sessions', icon: 'sessions' },
    ],
  },
  { title: 'Learn', items: [{ to: '/guide', label: 'Exercise guide', icon: 'guide' }] },
]

function show({ route = '/', auth = fakeAuth({ account: patientAccount }) } = {}) {
  return { auth, ...renderApp(<Layout nav={nav} home="/"><p>Page content</p></Layout>, { route, auth }) }
}

// jsdom applies no stylesheet, so the sidebar and the phone's top bar are both
// there. Until the phone menu is opened, the only navigation is the sidebar's.
const sidebar = () => screen.getAllByRole('navigation', { name: 'Main' })[0]

describe('navigation', () => {
  it('lists the links of every group under its title', () => {
    show()
    expect(within(sidebar()).getByRole('link', { name: 'Dashboard' })).toHaveAttribute('href', '/')
    expect(within(sidebar()).getByRole('link', { name: 'Sessions' })).toHaveAttribute('href', '/sessions')
    expect(within(sidebar()).getByRole('link', { name: 'Exercise guide' })).toHaveAttribute('href', '/guide')
    expect(within(sidebar()).getByText('Learn')).toBeInTheDocument()
  })

  it('marks the link of the page the user is on', () => {
    show({ route: '/sessions' })
    expect(within(sidebar()).getByRole('link', { name: 'Sessions' })).toHaveAttribute('aria-current', 'page')
    // The start page is only current at exactly "/".
    expect(within(sidebar()).getByRole('link', { name: 'Dashboard' })).not.toHaveAttribute('aria-current')
  })

  it('moves the mark when another link is followed', async () => {
    const { user } = show()
    expect(within(sidebar()).getByRole('link', { name: 'Dashboard' })).toHaveAttribute('aria-current', 'page')
    await user.click(within(sidebar()).getByRole('link', { name: 'Exercise guide' }))
    expect(within(sidebar()).getByRole('link', { name: 'Exercise guide' })).toHaveAttribute('aria-current', 'page')
    expect(within(sidebar()).getByRole('link', { name: 'Dashboard' })).not.toHaveAttribute('aria-current')
  })

  it('links the logo to the start page', () => {
    show()
    for (const logo of screen.getAllByRole('link', { name: 'ArcTrac home' })) expect(logo).toHaveAttribute('href', '/')
  })

  it('starts every new page at its top', async () => {
    const scrollTo = vi.mocked(window.scrollTo)
    scrollTo.mockClear()
    const { user } = show()
    expect(scrollTo).toHaveBeenCalledTimes(1)
    await user.click(within(sidebar()).getByRole('link', { name: 'Sessions' }))
    expect(scrollTo).toHaveBeenCalledTimes(2)
    expect(scrollTo).toHaveBeenLastCalledWith(0, 0)
  })

  it('leaves the scrolling to a link that names a place on the page', () => {
    const scrollTo = vi.mocked(window.scrollTo)
    scrollTo.mockClear()
    show({ route: '/guide#scaption' })
    expect(scrollTo).not.toHaveBeenCalled()
  })
})

describe('the page frame', () => {
  it('puts the page in the main region, with a link that skips to it', () => {
    show()
    expect(within(screen.getByRole('main')).getByText('Page content')).toBeInTheDocument()
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main')
    expect(screen.getByRole('link', { name: 'Skip to content' })).toHaveAttribute('href', '#main')
  })

  it('has a background drawing behind the page that takes no clicks and is not read out', () => {
    const { container } = show()
    const drawing = container.querySelector('div.fixed') as HTMLElement
    expect(drawing).toHaveAttribute('aria-hidden', 'true')
    expect(drawing).toHaveClass('pointer-events-none', '-z-10')
    expect(screen.getByRole('main')).not.toContainElement(drawing)
  })

  it('says in the footer that ArcTrac is not clinical advice', () => {
    show()
    expect(screen.getByRole('contentinfo')).toHaveTextContent(
      'ArcTrac is a research prototype and not a substitute for clinical advice.',
    )
  })
})

describe('the account box', () => {
  it('shows the name, role and username of a patient', () => {
    show()
    expect(screen.getByText('Maria Lopez')).toBeInTheDocument()
    expect(screen.getByText('Patient · maria')).toBeInTheDocument()
    expect(screen.getByText('ML')).toBeInTheDocument()
  })

  it('shows a therapist as one, and leaves a title out of the initials', () => {
    show({ auth: fakeAuth({ account: therapistAccount }) })
    expect(screen.getByText('Dr. Alex Chen')).toBeInTheDocument()
    expect(screen.getByText('Physical therapist · dr.chen')).toBeInTheDocument()
    expect(screen.getByText('AC')).toBeInTheDocument()
  })

  it('uses at most two initials', () => {
    show({ auth: fakeAuth({ account: { ...patientAccount, display_name: 'Ana Maria de la Cruz' } }) })
    expect(screen.getByText('AM')).toBeInTheDocument()
  })

  it('falls back to the first character for a name without words', () => {
    show({ auth: fakeAuth({ account: { ...patientAccount, display_name: '007' } }) })
    expect(screen.getByText('0')).toBeInTheDocument()
  })

  it('signs out, and says so while it happens', async () => {
    const { user, auth } = show()
    await user.click(screen.getByRole('button', { name: 'Sign out' }))
    expect(auth.signOut).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Signing out…' })).toBeDisabled()
  })

  it('is not shown when nobody is signed in', () => {
    show({ auth: fakeAuth() })
    expect(screen.queryByRole('button', { name: 'Sign out' })).not.toBeInTheDocument()
  })
})

describe('the phone menu', () => {
  it('is closed at first', () => {
    show()
    expect(screen.getByRole('button', { name: 'Menu' })).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getAllByRole('navigation', { name: 'Main' })).toHaveLength(1)
  })

  it('opens with the navigation and the account box, and closes again', async () => {
    const { user } = show()
    await user.click(screen.getByRole('button', { name: 'Menu' }))

    const toggle = screen.getByRole('button', { name: 'Close' })
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    const [, menu] = screen.getAllByRole('navigation', { name: 'Main' })
    expect(menu.closest('#mobile-menu')).toBeInTheDocument()
    expect(toggle).toHaveAttribute('aria-controls', 'mobile-menu')
    expect(within(menu).getByRole('link', { name: 'Sessions' })).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Sign out' })).toHaveLength(2)

    await user.click(toggle)
    expect(screen.getByRole('button', { name: 'Menu' })).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getAllByRole('navigation', { name: 'Main' })).toHaveLength(1)
  })

  it('closes when one of its links is followed', async () => {
    const { user } = show()
    await user.click(screen.getByRole('button', { name: 'Menu' }))
    const [, menu] = screen.getAllByRole('navigation', { name: 'Main' })
    await user.click(within(menu).getByRole('link', { name: 'Sessions' }))

    expect(screen.getByRole('button', { name: 'Menu' })).toBeInTheDocument()
    expect(screen.getAllByRole('navigation', { name: 'Main' })).toHaveLength(1)
    expect(within(sidebar()).getByRole('link', { name: 'Sessions' })).toHaveAttribute('aria-current', 'page')
  })
})

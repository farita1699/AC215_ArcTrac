import { fireEvent, screen, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { Route, Routes, useLocation } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { patientAccount, therapistAccount } from '../test/fixtures'
import { fakeAuth, renderApp } from '../test/render'
import Layout, { type NavGroup } from './Layout'
import { useFullWidth } from './pageFrame'

const nav: NavGroup[] = [
  {
    items: [
      { to: '/', label: 'Dashboard', icon: 'home', end: true },
      { to: '/sessions', label: 'Sessions', icon: 'sessions' },
    ],
  },
  {
    title: 'Learn',
    items: [
      { to: '/guide', label: 'Exercise guide', icon: 'guide' },
      { to: '/news', label: 'Recovery technology', icon: 'news' },
    ],
  },
  { title: 'Account', items: [{ to: '/profile', label: 'Profile', icon: 'profile' }] },
]

/** A page that says where the app is. */
function Where() {
  return <p>Page at {useLocation().pathname}</p>
}

interface Options {
  route?: string
  auth?: ReturnType<typeof fakeAuth>
  page?: ReactNode
}

function show({ route = '/', auth = fakeAuth({ account: patientAccount }), page = <Where /> }: Options = {}) {
  return { auth, ...renderApp(<Layout nav={nav} home="/">{page}</Layout>, { route, auth }) }
}

// jsdom applies no stylesheet, so the wide window's links and the narrow
// window's Menu button are both there. The pill's navigation comes first; the
// sheet's is in the page only while the sheet is open.
const navigations = () => screen.getAllByRole('navigation', { name: 'Main' })
const pill = () => navigations()[0]
const sheet = () => navigations()[1]
const group = (title: string) => within(pill()).getByRole('button', { name: title })
const menuButton = () => screen.getByRole('button', { name: 'Menu' })

describe('the links in the pill', () => {
  it('shows the links of the first group, and a closed menu for a group with a title', () => {
    show()
    expect(within(pill()).getByRole('link', { name: 'Dashboard' })).toHaveAttribute('href', '/')
    expect(within(pill()).getByRole('link', { name: 'Sessions' })).toHaveAttribute('href', '/sessions')
    expect(group('Learn')).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('link', { name: 'Exercise guide' })).not.toBeInTheDocument()
  })

  it('marks the link of the page the user is on', () => {
    show({ route: '/sessions' })
    expect(within(pill()).getByRole('link', { name: 'Sessions' })).toHaveAttribute('aria-current', 'page')
    // The start page is only current at exactly "/".
    expect(within(pill()).getByRole('link', { name: 'Dashboard' })).not.toHaveAttribute('aria-current')
  })

  it('moves the mark when another link is followed', async () => {
    const { user } = show()
    expect(within(pill()).getByRole('link', { name: 'Dashboard' })).toHaveAttribute('aria-current', 'page')
    await user.click(within(pill()).getByRole('link', { name: 'Sessions' }))
    expect(screen.getByText('Page at /sessions')).toBeInTheDocument()
    expect(within(pill()).getByRole('link', { name: 'Sessions' })).toHaveAttribute('aria-current', 'page')
    expect(within(pill()).getByRole('link', { name: 'Dashboard' })).not.toHaveAttribute('aria-current')
  })

  it('links the logo to the start page', () => {
    show({ route: '/sessions' })
    expect(screen.getByRole('link', { name: 'ArcTrac home' })).toHaveAttribute('href', '/')
  })

  it('starts every new page at its top', async () => {
    const scrollTo = vi.mocked(window.scrollTo)
    scrollTo.mockClear()
    const { user } = show()
    expect(scrollTo).toHaveBeenCalledTimes(1)
    await user.click(within(pill()).getByRole('link', { name: 'Sessions' }))
    expect(scrollTo).toHaveBeenCalledTimes(2)
    expect(scrollTo).toHaveBeenLastCalledWith(0, 0)
  })
})

describe('the menu of a group', () => {
  it('opens with the links of the group, and closes when its button is pressed again', async () => {
    const { user } = show()
    await user.click(group('Learn'))

    expect(group('Learn')).toHaveAttribute('aria-expanded', 'true')
    const guide = within(pill()).getByRole('link', { name: 'Exercise guide' })
    expect(guide).toHaveAttribute('href', '/guide')
    expect(within(pill()).getByRole('link', { name: 'Recovery technology' })).toHaveAttribute('href', '/news')
    // The button names the list it opened.
    expect(guide.parentElement).toHaveAttribute('id', group('Learn').getAttribute('aria-controls'))

    await user.click(group('Learn'))
    expect(group('Learn')).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('link', { name: 'Exercise guide' })).not.toBeInTheDocument()
  })

  it('closes on Escape and hands the focus back to its button', async () => {
    const { user } = show()
    await user.click(group('Learn'))
    await user.tab()
    expect(screen.getByRole('link', { name: 'Exercise guide' })).toHaveFocus()

    await user.keyboard('{Escape}')
    expect(screen.queryByRole('link', { name: 'Exercise guide' })).not.toBeInTheDocument()
    expect(group('Learn')).toHaveFocus()
  })

  it('stays open for any other key', async () => {
    const { user } = show()
    await user.click(group('Learn'))
    await user.keyboard('a{ArrowDown}')
    expect(group('Learn')).toHaveAttribute('aria-expanded', 'true')
  })

  it('closes on a press anywhere outside it, and not on one inside it', async () => {
    const { user } = show()
    await user.click(group('Learn'))
    fireEvent.pointerDown(screen.getByRole('link', { name: 'Exercise guide' }))
    expect(group('Learn')).toHaveAttribute('aria-expanded', 'true')

    await user.click(screen.getByText('Page at /'))
    expect(group('Learn')).toHaveAttribute('aria-expanded', 'false')

    // A press that lands on no element at all, such as the window's edge.
    await user.click(group('Learn'))
    fireEvent.pointerDown(document)
    expect(group('Learn')).toHaveAttribute('aria-expanded', 'false')
  })

  it('closes after one of its links is followed', async () => {
    const { user } = show()
    await user.click(group('Learn'))
    await user.click(screen.getByRole('link', { name: 'Exercise guide' }))

    expect(screen.getByText('Page at /guide')).toBeInTheDocument()
    expect(group('Learn')).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('link', { name: 'Exercise guide' })).not.toBeInTheDocument()
  })

  it('closes when the Menu button is used instead', async () => {
    const { user } = show()
    await user.click(group('Learn'))
    await user.click(menuButton())
    expect(group('Learn')).toHaveAttribute('aria-expanded', 'false')
    expect(menuButton()).toHaveAttribute('aria-expanded', 'true')
  })
})

describe('the Menu button of a narrow window', () => {
  it('is closed at first, and is the only button named after a menu', () => {
    show()
    expect(menuButton()).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getAllByRole('button', { name: /menu/i })).toHaveLength(1)
    expect(navigations()).toHaveLength(1)
  })

  it('opens a sheet with every group under its title, the account and Sign out, and closes again', async () => {
    const { user } = show()
    await user.click(menuButton())

    expect(menuButton()).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getAllByRole('button', { name: /menu/i })).toHaveLength(1)
    expect(sheet().parentElement).toHaveAttribute('id', menuButton().getAttribute('aria-controls'))
    expect(within(sheet()).getAllByRole('link').map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['Dashboard', '/'],
      ['Sessions', '/sessions'],
      ['Exercise guide', '/guide'],
      ['Recovery technology', '/news'],
      ['Profile', '/profile'],
    ])
    expect(within(sheet()).getByText('Learn')).toBeInTheDocument()
    expect(within(sheet()).getByText('Account')).toBeInTheDocument()
    expect(within(sheet()).getByRole('link', { name: 'Dashboard' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByText('Maria Lopez')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Sign out' })).toHaveLength(2)

    await user.click(menuButton())
    expect(menuButton()).toHaveAttribute('aria-expanded', 'false')
    expect(navigations()).toHaveLength(1)
    expect(screen.queryByText('Maria Lopez')).not.toBeInTheDocument()
  })

  it('closes when one of its links is followed', async () => {
    const { user } = show()
    await user.click(menuButton())
    await user.click(within(sheet()).getByRole('link', { name: 'Recovery technology' }))

    expect(screen.getByText('Page at /news')).toBeInTheDocument()
    expect(menuButton()).toHaveAttribute('aria-expanded', 'false')
    expect(navigations()).toHaveLength(1)
  })

  it('closes on Escape and hands the focus back to the button', async () => {
    const { user } = show()
    await user.click(menuButton())
    await user.tab()
    await user.keyboard('{Escape}')
    expect(navigations()).toHaveLength(1)
    expect(menuButton()).toHaveFocus()
  })

  it('closes on a press outside it', async () => {
    const { user } = show()
    await user.click(menuButton())
    fireEvent.pointerDown(screen.getByText('Maria Lopez'))
    expect(menuButton()).toHaveAttribute('aria-expanded', 'true')
    await user.click(screen.getByText('Page at /'))
    expect(menuButton()).toHaveAttribute('aria-expanded', 'false')
  })
})

describe('the account', () => {
  it('has its link in the pill as a chip with the initials', () => {
    show({ route: '/profile' })
    const chip = within(pill()).getByRole('link', { name: 'Profile' })
    expect(chip).toHaveAttribute('href', '/profile')
    expect(chip).toHaveAttribute('aria-current', 'page')
    expect(chip).toHaveAttribute('title', 'Maria Lopez')
    expect(within(chip).getByText('ML')).toBeInTheDocument()
  })

  it('shows the name, role and username of a patient in the sheet', async () => {
    const { user } = show()
    await user.click(menuButton())
    expect(screen.getByText('Maria Lopez')).toBeInTheDocument()
    expect(screen.getByText('Patient · maria')).toBeInTheDocument()
    expect(screen.getAllByText('ML')).toHaveLength(2)
  })

  it('shows a therapist as one, and leaves a title out of the initials', async () => {
    const { user } = show({ auth: fakeAuth({ account: therapistAccount }) })
    expect(screen.getByText('AC')).toBeInTheDocument()
    await user.click(menuButton())
    expect(screen.getByText('Dr. Alex Chen')).toBeInTheDocument()
    expect(screen.getByText('Physical therapist · dr.chen')).toBeInTheDocument()
  })

  it('uses at most two initials', () => {
    show({ auth: fakeAuth({ account: { ...patientAccount, display_name: 'Ana Maria de la Cruz' } }) })
    expect(screen.getByText('AM')).toBeInTheDocument()
  })

  it('falls back to the first character for a name without words', () => {
    show({ auth: fakeAuth({ account: { ...patientAccount, display_name: '007' } }) })
    expect(screen.getByText('0')).toBeInTheDocument()
  })

  it('signs out from the pill, and says so while it happens', async () => {
    const { user, auth } = show()
    await user.click(screen.getByRole('button', { name: 'Sign out' }))
    expect(auth.signOut).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Signing out…' })).toBeDisabled()
  })

  it('signs out from the sheet, and says so while it happens', async () => {
    const { user, auth } = show()
    await user.click(menuButton())
    await user.click(screen.getAllByRole('button', { name: 'Sign out' })[1])
    expect(auth.signOut).toHaveBeenCalledTimes(1)
    const leaving = screen.getAllByRole('button', { name: 'Signing out…' })
    expect(leaving).toHaveLength(2)
    for (const button of leaving) expect(button).toBeDisabled()
    expect(leaving[1]).toHaveTextContent('Signing out…')
  })

  it('is not shown when nobody is signed in', async () => {
    const { user } = show({ auth: fakeAuth() })
    expect(screen.queryByRole('button', { name: 'Sign out' })).not.toBeInTheDocument()
    await user.click(menuButton())
    expect(within(sheet()).getByRole('link', { name: 'Profile' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Sign out' })).not.toBeInTheDocument()
    expect(screen.queryByText(/^Patient · /)).not.toBeInTheDocument()
  })
})

describe('the page frame', () => {
  it('puts the page in the main region, with a link that skips to it', () => {
    show()
    expect(within(screen.getByRole('main')).getByText('Page at /')).toBeInTheDocument()
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main')
    expect(screen.getByRole('link', { name: 'Skip to content' })).toHaveAttribute('href', '#main')
  })

  it('keeps the page within a column, with the footer after it', () => {
    show()
    expect(screen.getByRole('main')).toHaveClass('sh-main')
    expect(screen.getByRole('contentinfo')).not.toHaveClass('sh-foot-over')
  })

  it('gives the whole window to a page that asks for it, and takes it back when the page is left', async () => {
    function Wide() {
      useFullWidth()
      return <p>Wide page</p>
    }
    const { user } = show({
      page: (
        <Routes>
          <Route path="/" element={<Wide />} />
          <Route path="*" element={<Where />} />
        </Routes>
      ),
    })
    expect(screen.getByRole('main')).toHaveClass('sh-main-full')
    expect(screen.getByRole('main')).not.toHaveClass('sh-main')
    // The footer lies over the end of such a page.
    expect(screen.getByRole('contentinfo')).toHaveClass('sh-foot', 'sh-foot-over')

    await user.click(within(pill()).getByRole('link', { name: 'Sessions' }))
    expect(screen.getByText('Page at /sessions')).toBeInTheDocument()
    expect(screen.getByRole('main')).toHaveClass('sh-main')
    expect(screen.getByRole('contentinfo')).not.toHaveClass('sh-foot-over')
  })

  it('does nothing for a page that asks outside a frame', () => {
    function Wide() {
      useFullWidth()
      return <p>Wide page</p>
    }
    renderApp(<Wide />)
    expect(screen.getByText('Wide page')).toBeInTheDocument()
  })

  it('says in the footer that ArcTrac is not clinical advice', () => {
    show()
    expect(screen.getByRole('contentinfo')).toHaveTextContent(
      'ArcTrac is a research prototype and not a substitute for clinical advice.',
    )
  })
})

import { useEffect, useState, type ReactNode } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { useAuth } from '../auth/context'
import ArcMotif from './ArcMotif'
import Icon, { type IconName } from './Icon'
import Logo from './Logo'
import VitruvianFigure from './VitruvianFigure'

export interface NavGroup {
  title?: string
  items: { to: string; label: string; icon: IconName; end?: boolean }[]
}

function NavList({ groups, onNavigate }: { groups: NavGroup[]; onNavigate?: () => void }) {
  return (
    <nav aria-label="Main" className="space-y-6">
      {groups.map((group, i) => (
        <div key={group.title ?? i}>
          {group.title && (
            <div className="px-3 pb-1.5 font-ui text-[0.74rem] font-semibold text-white/45">{group.title}</div>
          )}
          <ul className="space-y-0.5">
            {group.items.map((item) => (
              <li key={item.to}>
                <NavLink
                  to={item.to}
                  end={item.end}
                  onClick={onNavigate}
                  className={({ isActive }) =>
                    `group relative flex items-center gap-3 rounded-lg px-3 py-2 text-[0.95rem] no-underline transition-colors ${
                      isActive
                        ? 'bg-white/12 font-semibold text-white before:absolute before:inset-y-2 before:-left-4 before:w-[3px] before:rounded-r before:bg-brand-light'
                        : 'text-white/75 hover:bg-white/8 hover:text-white'
                    }`
                  }
                >
                  {({ isActive }) => (
                    <>
                      <Icon name={item.icon} className={isActive ? 'text-brand-light' : 'text-white/50 group-hover:text-white/80'} />
                      {item.label}
                    </>
                  )}
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  )
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter((part) => /^\p{L}/u.test(part) && !part.endsWith('.')) // not "Dr."
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('') || name.slice(0, 1).toUpperCase()

function AccountBox() {
  const { account, signOut } = useAuth()
  const [leaving, setLeaving] = useState(false)
  if (!account) return null
  return (
    <div className="border-t border-frame-line pt-4">
      <div className="flex items-center gap-3 px-2">
        <span
          aria-hidden="true"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/12 font-ui text-[0.8rem] font-semibold text-white ring-1 ring-white/20"
        >
          {initials(account.display_name)}
        </span>
        <div className="min-w-0">
          <div className="truncate text-[0.95rem] font-semibold text-white">{account.display_name}</div>
          <div className="truncate font-ui text-[0.72rem] text-white/55">
            {account.role === 'therapist' ? 'Physical therapist' : 'Patient'} · {account.username}
          </div>
        </div>
      </div>
      <button
        type="button"
        disabled={leaving}
        onClick={() => {
          setLeaving(true)
          void signOut()
        }}
        className="mt-3 flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left font-sans text-[0.95rem] text-white/75 transition-colors hover:bg-white/8 hover:text-white disabled:opacity-50"
      >
        <Icon name="signout" className="text-white/50" />
        {leaving ? 'Signing out…' : 'Sign out'}
      </button>
    </div>
  )
}

/** The signed-in frame: a sidebar on wide screens, a top bar with a menu on phones. */
export default function Layout({ nav, home, children }: { nav: NavGroup[]; home: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const { pathname, hash } = useLocation()
  useEffect(() => {
    if (!hash) window.scrollTo(0, 0) // a new page starts at its top, unless the link names a place on it
  }, [pathname, hash])

  return (
    <div className="min-h-screen lg:flex">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded-lg focus:bg-white focus:px-3 focus:py-2 focus:shadow-raised">
        Skip to content
      </a>

      {/* Wide screens: fixed sidebar */}
      <aside className="hidden w-64 shrink-0 bg-frame lg:block">
        <div className="sticky top-0 h-screen overflow-hidden">
          <ArcMotif className="pointer-events-none absolute bottom-[7.5rem] -left-4 w-[18rem] opacity-45" />
          <div className="relative flex h-full flex-col gap-7 overflow-y-auto px-4 py-6">
            <Link to={home} className="px-2 no-underline" aria-label="ArcTrac home">
              <Logo onDark />
            </Link>
            <div className="flex-1">
              <NavList groups={nav} />
            </div>
            <AccountBox />
          </div>
        </div>
      </aside>

      {/* Phones: top bar and a menu that opens under it */}
      <header className="sticky top-0 z-30 bg-frame lg:hidden">
        <div className="flex items-center justify-between px-4 py-2.5">
          <Link to={home} className="no-underline" aria-label="ArcTrac home">
            <Logo size={28} onDark />
          </Link>
          <button
            type="button"
            aria-expanded={open}
            aria-controls="mobile-menu"
            onClick={() => setOpen((v) => !v)}
            className="inline-flex items-center gap-2 rounded-lg border border-white/25 px-3 py-1.5 text-[0.8rem] font-semibold text-white hover:bg-white/10"
          >
            <Icon name={open ? 'close' : 'menu'} size={16} />
            {open ? 'Close' : 'Menu'}
          </button>
        </div>
        {open && (
          <div id="mobile-menu" className="max-h-[calc(100vh-3.5rem)] space-y-5 overflow-y-auto border-t border-frame-line bg-frame px-3 py-4 shadow-raised">
            <NavList groups={nav} onNavigate={() => setOpen(false)} />
            <AccountBox />
          </div>
        )}
      </header>

      <div className="relative isolate flex min-w-0 flex-1 flex-col">
        {/* The page's background drawing: it stays in place while the page scrolls over it, and moves its arms with the scrolling. */}
        <VitruvianFigure moving className="pointer-events-none fixed left-1/2 top-1/2 -z-10 h-[min(96vh,62rem)] w-auto max-w-none -translate-x-1/2 -translate-y-1/2 opacity-20 lg:left-[calc(50%+8rem)]" />
        <main id="main" className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          {children}
        </main>
        <footer className="px-4 pb-24 pt-2 text-center text-xs text-neutral-500 sm:pb-6">
          ArcTrac is a research prototype and not a substitute for clinical advice.
        </footer>
      </div>
    </div>
  )
}

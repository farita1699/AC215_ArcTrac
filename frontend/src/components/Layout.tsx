import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { useAuth } from '../auth/context'
import type { IconName } from './Icon'
import { LogoMark } from './Logo'
import { PageFrameContext } from './pageFrame'
import './shell.css'

export interface NavGroup {
  title?: string
  items: { to: string; label: string; icon: IconName; end?: boolean }[]
}
type NavItem = NavGroup['items'][number]

/** The title of the group whose link is the account chip at the right of the pill. */
const ACCOUNT = 'Account'

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter((part) => /^\p{L}/u.test(part) && !part.endsWith('.')) // not "Dr."
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('') || name.slice(0, 1).toUpperCase()

const Chevron = () => (
  <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5 8l5 5 5-5" />
  </svg>
)

/** The signed-in frame: a navigation pill that floats over the top of the page,
 *  and the footer. On a wide window the pill holds the links of the first group,
 *  a small menu for each titled group, the account's link as a chip and Sign
 *  out; below 1020px it holds one Menu button, and the sheet that opens lists
 *  everything. A page can ask for the whole window (pageFrame.ts). */
export default function Layout({ nav, home, children }: { nav: NavGroup[]; home: string; children: ReactNode }) {
  const { account, signOut } = useAuth()
  const { pathname } = useLocation()
  /** The menu that was opened, and the page it was opened on: a group's title,
   *  or "sheet" for the Menu button's. It counts as open only on that page, so
   *  every way of leaving the page (a link, Back) closes it. */
  const [menu, setMenu] = useState<{ name: string; at: string } | null>(null)
  const open = menu?.at === pathname ? menu.name : null
  const close = () => setMenu(null)
  const [leaving, setLeaving] = useState(false)
  const [full, setFull] = useState(false)
  /** The button that opened the menu, so that Escape can hand the focus back. */
  const opener = useRef<HTMLButtonElement | null>(null)
  const ids = useId()

  useEffect(() => {
    window.scrollTo(0, 0) // a new page starts at its top
  }, [pathname])

  // An open menu closes on Escape and on a click anywhere outside it.
  useEffect(() => {
    if (open === null) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setMenu(null)
      opener.current?.focus()
    }
    const onDown = (e: Event) => {
      if (!(e.target instanceof Element) || !e.target.closest('[data-open-menu]')) setMenu(null)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onDown)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onDown)
    }
  }, [open])

  const toggle = (name: string, button: HTMLButtonElement) => {
    opener.current = button
    setMenu(open === name ? null : { name, at: pathname })
  }
  const leave = () => {
    setLeaving(true)
    void signOut()
  }
  const link = (item: NavItem) => (
    <NavLink key={item.to} to={item.to} end={item.end} onClick={close}>
      {item.label}
    </NavLink>
  )

  const badge = account && (
    <span className="sh-av" aria-hidden="true">
      {initials(account.display_name)}
    </span>
  )

  return (
    <div className="flex min-h-screen flex-col">
      <a href="#main" className="sh-skip">
        Skip to content
      </a>

      <header className="sh-bar">
        <div className="sh-pill">
          <Link to={home} className="sh-logo" aria-label="ArcTrac home">
            <LogoMark size={30} />
            <span>
              <b>Arc</b>Trac
            </span>
          </Link>

          {/* Wide windows */}
          <nav className="sh-links" aria-label="Main">
            {nav.map((group, g) => {
              if (!group.title) return group.items.map(link)
              if (group.title === ACCOUNT) {
                return group.items.map((item) => (
                  <NavLink key={item.to} to={item.to} end={item.end} className="sh-chip" aria-label={item.label} title={account?.display_name}>
                    {badge}
                    <span className="sh-chip-t" aria-hidden="true">
                      {item.label}
                    </span>
                  </NavLink>
                ))
              }
              const shown = open === group.title
              return (
                <div key={group.title} className="sh-group" data-open-menu={shown || undefined}>
                  <button type="button" aria-expanded={shown} aria-controls={`${ids}g${g}`} onClick={(e) => toggle(group.title!, e.currentTarget)}>
                    {group.title}
                    <Chevron />
                  </button>
                  {shown && (
                    <div id={`${ids}g${g}`} className="sh-pop">
                      {group.items.map(link)}
                    </div>
                  )}
                </div>
              )
            })}
            {account && (
              <button type="button" className="sh-out" disabled={leaving} onClick={leave} aria-label={leaving ? 'Signing out…' : 'Sign out'} title="Sign out">
                <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M10 5H6a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h4" />
                  <path d="M14 8l4 4-4 4M18 12H9" />
                </svg>
              </button>
            )}
          </nav>

          {/* Narrow windows: one button, and a sheet with everything in it */}
          <div className="sh-menu" data-open-menu={open === 'sheet' || undefined}>
            <button type="button" aria-expanded={open === 'sheet'} aria-controls={`${ids}sheet`} onClick={(e) => toggle('sheet', e.currentTarget)}>
              Menu
            </button>
            {open === 'sheet' && (
              <div id={`${ids}sheet`} className="sh-sheet">
                <nav aria-label="Main">
                  {nav.map((group, g) => (
                    <div key={group.title ?? g}>
                      {group.title && <div className="sh-sheet-h">{group.title}</div>}
                      {group.items.map(link)}
                    </div>
                  ))}
                </nav>
                {account && (
                  <>
                    <div className="sh-acct">
                      {badge}
                      <div>
                        <div className="sh-acct-n">{account.display_name}</div>
                        <div className="sh-acct-s">
                          {account.role === 'therapist' ? 'Physical therapist' : 'Patient'} · {account.username}
                        </div>
                      </div>
                    </div>
                    <button type="button" className="sh-signout" disabled={leaving} onClick={leave}>
                      {leaving ? 'Signing out…' : 'Sign out'}
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </header>

      <PageFrameContext.Provider value={setFull}>
        <main id="main" className={full ? 'sh-main-full' : 'sh-main'}>
          {children}
        </main>
      </PageFrameContext.Provider>
      <footer className={full ? 'sh-foot sh-foot-over' : 'sh-foot'}>
        <span>ArcTrac is a research prototype and not a substitute for clinical advice.</span>
      </footer>
    </div>
  )
}

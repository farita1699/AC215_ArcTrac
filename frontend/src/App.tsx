import { NavLink, Route, Routes } from 'react-router-dom'
import Dashboard from './pages/Dashboard'
import Record from './pages/Record'
import Sessions from './pages/Sessions'
import SessionDetail from './pages/SessionDetail'
import Health from './pages/Health'

const nav = [
  { to: '/', label: 'Dashboard' },
  { to: '/record', label: 'Record' },
  { to: '/sessions', label: 'Sessions' },
  { to: '/health', label: 'Health' },
]

export default function App() {
  return (
    <div className="min-h-screen flex flex-col">
      <header className="border-b border-neutral-200 bg-white">
        <div className="mx-auto max-w-4xl px-4 py-3 flex items-center gap-6">
          <span className="font-semibold tracking-tight text-lg">ArcTrac</span>
          <nav className="flex gap-4 text-sm">
            {nav.map((n) => (
              <NavLink
                key={n.to}
                to={n.to}
                end={n.to === '/'}
                className={({ isActive }) =>
                  isActive ? 'font-medium text-[var(--series-1)]' : 'text-neutral-600 hover:text-black'
                }
              >
                {n.label}
              </NavLink>
            ))}
          </nav>
        </div>
      </header>
      <main className="mx-auto w-full max-w-4xl px-4 py-6 flex-1">
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/record" element={<Record />} />
          <Route path="/sessions" element={<Sessions />} />
          <Route path="/sessions/:id" element={<SessionDetail />} />
          <Route path="/health" element={<Health />} />
        </Routes>
      </main>
      <footer className="text-xs text-neutral-500 text-center py-4">
        ArcTrac is a research prototype and not a substitute for clinical advice.
      </footer>
    </div>
  )
}

import { Suspense, lazy, type ReactNode } from 'react'
import { Link, Navigate, Route, Routes } from 'react-router-dom'
import AssistantDock from './assistant/AssistantDock'
import { useAuth } from './auth/context'
import Layout, { type NavGroup } from './components/Layout'
import { Button, Loading } from './components/ui'
import ForgotPassword from './pages/ForgotPassword'
import Login from './pages/Login'
import Register from './pages/Register'
import ResetPassword from './pages/ResetPassword'

// Signed-in pages load on demand, so the sign-in page stays small (no charts).
const Dashboard = lazy(() => import('./pages/Dashboard'))
const Guide = lazy(() => import('./pages/Guide'))
const Handbook = lazy(() => import('./pages/Handbook'))
const Health = lazy(() => import('./pages/Health'))
const News = lazy(() => import('./pages/News'))
const PatientDetail = lazy(() => import('./pages/pt/PatientDetail'))
const PatientSession = lazy(() => import('./pages/pt/PatientSession'))
const Patients = lazy(() => import('./pages/pt/Patients'))
const Profile = lazy(() => import('./pages/Profile'))
const Record = lazy(() => import('./pages/Record'))
const SessionDetail = lazy(() => import('./pages/SessionDetail'))
const Sessions = lazy(() => import('./pages/Sessions'))

const PATIENT_NAV: NavGroup[] = [
  {
    items: [
      { to: '/', label: 'Dashboard', icon: 'home', end: true },
      { to: '/record', label: 'Record an exercise', icon: 'record' },
      { to: '/sessions', label: 'Sessions', icon: 'sessions' },
      { to: '/health', label: 'Health check-in', icon: 'health' },
    ],
  },
  {
    title: 'Learn',
    items: [
      { to: '/guide', label: 'Exercise guide', icon: 'guide' },
      { to: '/news', label: 'Recovery technology', icon: 'news' },
      { to: '/handbook', label: 'Official handbooks', icon: 'handbook' },
    ],
  },
  { title: 'Account', items: [{ to: '/profile', label: 'Profile and targets', icon: 'profile' }] },
]

const THERAPIST_NAV: NavGroup[] = [
  { items: [{ to: '/pt', label: 'Patients', icon: 'patients' }] },
  {
    title: 'Reference',
    items: [
      { to: '/guide', label: 'Exercise guide', icon: 'guide' },
      { to: '/news', label: 'Recovery technology', icon: 'news' },
      { to: '/handbook', label: 'Official handbooks', icon: 'handbook' },
    ],
  },
  { title: 'Account', items: [{ to: '/profile', label: 'Profile', icon: 'profile' }] },
]

/** The pages for someone who is not signed in. Signed in, they lead to the start page;
 *  a password is then changed on the profile, not with a reset link. */
const SIGNED_OUT_PATHS = ['/login', '/register', '/forgot-password', '/reset-password']

function Centered({ children }: { children: ReactNode }) {
  return <div className="flex min-h-screen flex-col items-center justify-center gap-3 px-4 text-center">{children}</div>
}

function NotFound({ home }: { home: string }) {
  return (
    <div className="space-y-2">
      <h1 className="text-[2.3rem] font-normal">Page not found</h1>
      <p className="text-sm text-neutral-600">
        There is nothing at this address. <Link to={home} className="text-brand-strong">Back to the start page</Link>
      </p>
    </div>
  )
}

export default function App() {
  const { account, loading, error, retry } = useAuth()

  if (loading) return <Centered><p className="text-sm text-neutral-500">Loading ArcTrac…</p></Centered>
  if (error) {
    return (
      <Centered>
        <h1 className="text-lg font-semibold">ArcTrac is not reachable</h1>
        <p className="max-w-sm text-sm text-neutral-600">{error.message}</p>
        <Button onClick={retry}>Try again</Button>
      </Centered>
    )
  }

  if (!account) {
    return (
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    )
  }

  if (account.role === 'therapist') {
    return (
      <Layout nav={THERAPIST_NAV} home="/pt">
        <Suspense fallback={<Loading />}>
        <Routes>
          <Route path="/pt" element={<Patients />} />
          <Route path="/pt/patients/:id" element={<PatientDetail />} />
          <Route path="/pt/patients/:id/sessions/:sid" element={<PatientSession />} />
          <Route path="/guide" element={<Guide />} />
          <Route path="/news" element={<News />} />
          <Route path="/handbook" element={<Handbook />} />
          <Route path="/profile" element={<Profile />} />
          {['/', ...SIGNED_OUT_PATHS].map((p) => (
            <Route key={p} path={p} element={<Navigate to="/pt" replace />} />
          ))}
          <Route path="*" element={<NotFound home="/pt" />} />
        </Routes>
        </Suspense>
      </Layout>
    )
  }

  // The assistant is not a page: it waits in the corner of every patient page.
  return (
    <AssistantDock>
    <Layout nav={PATIENT_NAV} home="/">
      <Suspense fallback={<Loading />}>
      <Routes>
        <Route path="/" element={<Dashboard />} />
        <Route path="/record" element={<Record />} />
        <Route path="/sessions" element={<Sessions />} />
        <Route path="/sessions/:id" element={<SessionDetail />} />
        <Route path="/health" element={<Health />} />
        <Route path="/guide" element={<Guide />} />
        <Route path="/news" element={<News />} />
        <Route path="/handbook" element={<Handbook />} />
        <Route path="/profile" element={<Profile />} />
        {SIGNED_OUT_PATHS.map((p) => (
          <Route key={p} path={p} element={<Navigate to="/" replace />} />
        ))}
        <Route path="*" element={<NotFound home="/" />} />
      </Routes>
      </Suspense>
    </Layout>
    </AssistantDock>
  )
}

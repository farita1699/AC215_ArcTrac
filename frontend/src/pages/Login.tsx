import { useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../auth/context'
import ArcMotif from '../components/ArcMotif'
import Icon from '../components/Icon'
import Logo from '../components/Logo'
import VitruvianFigure from '../components/VitruvianFigure'
import { inputClass } from '../components/format'
import { Button, ErrorText, Field } from '../components/ui'

const POINTS = [
  'Record an exercise with the camera of your phone or laptop.',
  'See the angle you reached against the targets your therapist set.',
  'Ask questions and read answers that name their sources.',
]

/** The frame both sign-in pages share: what ArcTrac is on a dark panel, with the
 *  form beside it (under it on a phone). */
export function AuthFrame({ title, intro, children, footer }: { title: string; intro: string; children: ReactNode; footer: ReactNode }) {
  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <div className="relative overflow-hidden bg-frame px-6 py-8 text-white sm:px-10 lg:flex lg:flex-col lg:justify-between lg:px-14 lg:py-12">
        <ArcMotif className="pointer-events-none absolute -bottom-28 -left-12 hidden w-[24rem] lg:block" />
        <div className="relative">
          <Logo size={40} onDark />
        </div>
        <div className="relative mt-6 max-w-md lg:-mt-24">
          <p className="text-[1.9rem] font-semibold leading-[1.15] tracking-tight sm:text-[2.4rem]">
            Shoulder recovery you can <em className="text-brand-light">measure</em>.
          </p>
          <p className="mt-4 text-[1.05rem] leading-relaxed text-white/75">
            Home rehabilitation after rotator cuff repair, with your physical therapist kept in the picture.
          </p>
          <ul className="mt-6 hidden space-y-3 text-[0.98rem] text-white/85 sm:block">
            {POINTS.map((point) => (
              <li key={point} className="flex gap-3">
                <Icon name="check" size={18} className="mt-1 text-brand-light" />
                {point}
              </li>
            ))}
          </ul>
        </div>
        <div className="hidden lg:block" />
      </div>

      <div className="relative flex flex-col items-center justify-center overflow-hidden px-4 py-10 sm:px-8">
        <VitruvianFigure className="pointer-events-none absolute left-1/2 top-1/2 h-[min(96vh,62rem)] w-auto max-w-none -translate-x-1/2 -translate-y-1/2 opacity-20" />
        <div className="relative w-full max-w-md">
          <h1 className="text-[2rem] font-semibold leading-tight tracking-tight text-ink">{title}</h1>
          <p className="mt-1.5 text-base text-neutral-600">{intro}</p>
          <div className="mt-6 rounded-2xl border border-line bg-white/85 p-6 shadow-card sm:p-7">{children}</div>
          <p className="mt-5 text-center text-[0.95rem] text-neutral-600">{footer}</p>
          <p className="mt-8 text-center font-ui text-xs text-neutral-500">
            ArcTrac is a research prototype and not a substitute for clinical advice.
          </p>
        </div>
      </div>
    </div>
  )
}

export default function Login() {
  const { signIn } = useAuth()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await signIn(username, password) // the app shows the signed-in pages by itself
    } catch (err) {
      setError(err)
      setBusy(false)
    }
  }

  return (
    <AuthFrame
      title="Welcome back"
      intro="Sign in to carry on with your recovery."
      footer={
        <>
          New to ArcTrac? <Link to="/register" className="font-medium text-brand-strong">Create an account</Link>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4">
        <Field label="Username">
          <input
            className={inputClass}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            required
            autoFocus
          />
        </Field>
        <div>
          <Field label="Password">
            <input
              className={inputClass}
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              required
            />
          </Field>
          {/* Outside the Field, which is a <label>: a link inside a label is not valid
              HTML. Under the password, where people look for it, and so before Sign in
              when tabbing. */}
          <p className="mt-2 text-right font-ui text-[0.82rem]">
            <Link to="/forgot-password" className="font-medium text-brand-strong">
              Forgot password?
            </Link>
          </p>
        </div>
        <ErrorText error={error} />
        <Button type="submit" disabled={busy} className="w-full py-2.5">
          {busy ? 'Signing in…' : 'Sign in'}
        </Button>
      </form>
    </AuthFrame>
  )
}

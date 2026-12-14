import { useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { RESET_LINK_HOURS, confirmPasswordReset } from '../auth/passwordReset'
import { inputClass, plural } from '../components/format'
import { Button, ButtonLink, ErrorText, Field, Notice } from '../components/ui'
import { AuthFrame } from './Login'

/** The shortest password the page sends. The input's minLength stops a short one in
 *  the browser too, but the page checks it itself so nothing short is ever sent. */
const MIN_LENGTH = 8

const signInInstead = (
  <>
    Remembered it? <Link to="/login" className="font-medium text-brand-strong">Sign in</Link>
  </>
)

/** Where the link in a reset email leads: /reset-password?token=... */
export default function ResetPassword() {
  const [params] = useSearchParams()
  const token = params.get('token') ?? ''
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [done, setDone] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (password.length < MIN_LENGTH) {
      setError(new Error(`The new password needs at least ${MIN_LENGTH} characters.`))
      return
    }
    if (password !== again) {
      setError(new Error('The two passwords are not the same.'))
      return
    }
    setBusy(true)
    setError(null)
    try {
      await confirmPasswordReset(token, password)
      setDone(true)
    } catch (err) {
      setError(err)
      setBusy(false)
    }
  }

  // A link cut short (an email app can break a long one in two) arrives with no token.
  // Say so at once rather than let someone type a new password that cannot be saved.
  if (!token.trim()) {
    return (
      <AuthFrame title="This link does not work" intro="The reset link is incomplete or has expired." footer={signInInstead}>
        <p className="text-[0.95rem] leading-relaxed text-neutral-700">
          A reset link works for {plural(RESET_LINK_HOURS, 'hour')}. Ask for a new one and open the newest link you get.
        </p>
        {/* A grid stretches the link to the width of the card, like the buttons on the forms. */}
        <div className="mt-5 grid">
          <ButtonLink to="/forgot-password">Ask for a new link</ButtonLink>
        </div>
      </AuthFrame>
    )
  }

  if (done) {
    return (
      <AuthFrame title="Password changed" intro="Sign in to carry on with your recovery." footer={null}>
        {/* Nothing was saved: the reset is a prototype. Without this note a patient could
            sign in with the new password, be refused, and think they are locked out.
            Take it out once confirmPasswordReset really sets the password. */}
        <Notice tone="warn" role="status">
          <strong className="font-semibold">Prototype:</strong> your password was not actually changed. ArcTrac cannot
          reset passwords yet, so keep signing in with your current password.
        </Notice>
        <div className="mt-5 grid">
          <ButtonLink to="/login">Sign in</ButtonLink>
        </div>
      </AuthFrame>
    )
  }

  return (
    <AuthFrame title="Choose a new password" intro="Type it twice, so a typo cannot lock you out." footer={signInInstead}>
      <form onSubmit={submit} className="space-y-4">
        <Field label="New password" hint={`At least ${MIN_LENGTH} characters.`}>
          <input
            className={inputClass}
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
            minLength={MIN_LENGTH}
            maxLength={128}
            required
            autoFocus
          />
        </Field>
        <Field label="New password again">
          <input
            className={inputClass}
            type="password"
            value={again}
            onChange={(e) => setAgain(e.target.value)}
            autoComplete="new-password"
            required
          />
        </Field>
        <ErrorText error={error} />
        <Button type="submit" disabled={busy} className="w-full py-2.5">
          {busy ? 'Saving…' : 'Save new password'}
        </Button>
      </form>
    </AuthFrame>
  )
}

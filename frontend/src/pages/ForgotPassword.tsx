import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { previewResetLink, requestPasswordReset, RESET_LINK_HOURS } from '../auth/passwordReset'
import { inputClass, plural } from '../components/format'
import { Button, ErrorText, Field, Notice } from '../components/ui'
import { AuthFrame } from './Login'

/** What the last request was for. `link` is the address the email would carry,
 *  made once per request: a real email holds one link, and a new one replaces it. */
interface Sent {
  email: string
  link: string
  again: boolean
}

export default function ForgotPassword() {
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState<Sent | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)

  const send = async (address: string, again: boolean) => {
    setBusy(true)
    setError(null)
    try {
      await requestPasswordReset(address)
      setSent({ email: address, link: previewResetLink(), again })
    } catch (err) {
      setError(err)
    }
    setBusy(false)
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    // Addresses are matched without case, and a phone keyboard likes to add a space.
    await send(email.trim().toLowerCase(), false)
  }

  // Back to an empty form, so nothing from the last address is left on screen.
  const startOver = () => {
    setSent(null)
    setEmail('')
    setError(null)
  }

  const footer = (
    <>
      Remembered it? <Link to="/login" className="font-medium text-brand-strong">Sign in</Link>
    </>
  )

  if (sent) {
    return (
      <AuthFrame title="Check your email" intro="The link in it lets you choose a new password." footer={footer}>
        <div className="space-y-4">
          {/* One live region for the claim and the prototype note, so a screen reader
              never announces "on its way" without "no email is actually sent". */}
          <div role="status" className="space-y-4">
            {/* The same words whether or not an account uses the address, so this page
                cannot be used to find out who has one. */}
            <p className="text-[0.95rem] leading-relaxed text-neutral-800">
              If an ArcTrac account uses <strong className="break-all font-semibold text-ink">{sent.email}</strong>, a{' '}
              {sent.again ? 'new link' : 'link'} to reset its password is on its way.
            </p>
            <p className="text-sm leading-relaxed text-neutral-600">
              The link works once and expires in {plural(RESET_LINK_HOURS, 'hour')}. If the email has not arrived in a few
              minutes, check your spam or junk folder.
            </p>
            {/* Said plainly, so no one waits for an email that will never come. */}
            <Notice tone="neutral">
              <strong>Prototype:</strong> no email is actually sent.{' '}
              <Link to={sent.link} className="font-medium text-brand-strong">
                Open the reset link
              </Link>{' '}
              to try the next step.
            </Notice>
          </div>
          <ErrorText error={error} />
          <div className="flex flex-wrap gap-2.5">
            <Button variant="secondary" onClick={() => send(sent.email, true)} disabled={busy}>
              {busy ? 'Sending…' : 'Send it again'}
            </Button>
            {/* Not while sending: the answer would bring back the address just left. */}
            <Button variant="quiet" onClick={startOver} disabled={busy}>
              Use a different email
            </Button>
          </div>
        </div>
      </AuthFrame>
    )
  }

  return (
    <AuthFrame
      title="Reset your password"
      intro="Enter the email address on your account and ArcTrac will email you a link to choose a new password."
      footer={footer}
    >
      <form onSubmit={submit} className="space-y-4">
        <Field label="Email">
          <input
            className={inputClass}
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            required
            autoFocus
          />
        </Field>
        <ErrorText error={error} />
        <Button type="submit" disabled={busy} className="w-full py-2.5">
          {busy ? 'Sending…' : 'Send reset link'}
        </Button>
      </form>
    </AuthFrame>
  )
}

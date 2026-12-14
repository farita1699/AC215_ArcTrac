import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import type { Role, Side } from '../api/types'
import { useAuth } from '../auth/context'
import { inputClass } from '../components/format'
import { Button, ErrorText, Field } from '../components/ui'
import { AuthFrame } from './Login'

const ROLES: { value: Role; label: string; text: string }[] = [
  { value: 'patient', label: 'Patient', text: 'I am recovering from shoulder surgery.' },
  { value: 'therapist', label: 'Physical therapist', text: 'I follow patients and set their targets.' },
]

export default function Register() {
  const { register } = useAuth()
  const [role, setRole] = useState<Role>('patient')
  const [displayName, setDisplayName] = useState('')
  const [username, setUsername] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [surgeryDate, setSurgeryDate] = useState('')
  const [side, setSide] = useState<Side | ''>('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (password !== again) {
      setError(new Error('The two passwords are not the same.'))
      return
    }
    setBusy(true)
    setError(null)
    try {
      // The email is not sent yet: accounts on the server have no email address,
      // so there is nowhere to keep it. Add it here once the backend stores it.
      await register({
        role,
        display_name: displayName.trim(),
        username: username.trim(),
        password,
        ...(role === 'patient'
          ? { surgery_date: surgeryDate || null, affected_side: side || null, therapist_code: code.trim() || null }
          : {}),
      })
    } catch (err) {
      setError(err)
      setBusy(false)
    }
  }

  return (
    <AuthFrame
      title="Create an account"
      intro="For patients after shoulder surgery and the physical therapists who follow them."
      footer={
        <>
          Already have an account? <Link to="/login" className="font-medium text-brand-strong">Sign in</Link>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4">
        <fieldset>
          <legend className="text-sm font-medium text-neutral-800">I am a</legend>
          <div className="mt-1.5 grid grid-cols-2 gap-2.5">
            {ROLES.map((r) => (
              <label
                key={r.value}
                className={`cursor-pointer rounded-xl border px-3.5 py-3 transition-colors ${
                  role === r.value ? 'border-brand bg-brand-soft ring-1 ring-brand' : 'border-neutral-300 hover:bg-neutral-50'
                }`}
              >
                <input
                  type="radio"
                  name="role"
                  value={r.value}
                  checked={role === r.value}
                  onChange={() => setRole(r.value)}
                  className="sr-only"
                />
                <span className="block text-[0.95rem] font-semibold text-ink">{r.label}</span>
                <span className="mt-0.5 block text-[0.82rem] leading-snug text-neutral-600">{r.text}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <Field label="Your name" hint="Shown in the app and to your therapist or patients.">
          <input
            className={inputClass}
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            autoComplete="name"
            maxLength={120}
            required
          />
        </Field>
        <Field label="Username" hint="3 to 40 characters: lowercase letters, digits, dots, hyphens or underscores.">
          <input
            className={inputClass}
            value={username}
            onChange={(e) => setUsername(e.target.value.toLowerCase())}
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            minLength={3}
            maxLength={40}
            required
          />
        </Field>
        <Field label="Email" hint="Optional. For sending you a link if you forget your password. Prototype: not saved yet.">
          <input
            className={inputClass}
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={254}
          />
        </Field>
        <Field label="Password" hint="At least 8 characters. Password reset is not working yet, so keep it somewhere safe.">
          <input
            className={inputClass}
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
            minLength={8}
            maxLength={128}
            required
          />
        </Field>
        <Field label="Password again">
          <input
            className={inputClass}
            type="password"
            value={again}
            onChange={(e) => setAgain(e.target.value)}
            autoComplete="new-password"
            required
          />
        </Field>

        {role === 'patient' && (
          <div className="space-y-4 border-t border-line pt-4">
            <p className="text-xs text-neutral-500">Optional. You can add or change these later on your profile.</p>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Surgery date">
                <input
                  className={inputClass}
                  type="date"
                  value={surgeryDate}
                  onChange={(e) => setSurgeryDate(e.target.value)}
                />
              </Field>
              <Field label="Operated shoulder">
                <select className={inputClass} value={side} onChange={(e) => setSide(e.target.value as Side | '')}>
                  <option value="">Not set</option>
                  <option value="left">Left</option>
                  <option value="right">Right</option>
                </select>
              </Field>
            </div>
            <Field label="Therapist link code" hint="If your physical therapist uses ArcTrac, they can give you this code.">
              <input
                className={inputClass}
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                maxLength={12}
                autoCapitalize="characters"
                spellCheck={false}
              />
            </Field>
          </div>
        )}

        <ErrorText error={error} />
        <Button type="submit" disabled={busy} className="w-full py-2.5">
          {busy ? 'Creating your account…' : 'Create account'}
        </Button>
      </form>
    </AuthFrame>
  )
}

import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../api/client'
import type { Patient, Side } from '../api/types'
import { useAuth } from '../auth/context'
import PTContact from '../components/PTContact'
import PlanEditor from '../components/PlanEditor'
import { inputClass } from '../components/format'
import { Button, Card, ConfirmDialog, ErrorText, Field, Loading, Notice, PageHeader, Saved } from '../components/ui'

function AboutYou({ patient }: { patient: Patient }) {
  const qc = useQueryClient()
  const [name, setName] = useState(patient.display_name)
  const [surgery, setSurgery] = useState(patient.surgery_date ?? '')
  const [side, setSide] = useState<Side | ''>(patient.affected_side ?? '')
  const [history, setHistory] = useState(patient.medical_history ?? '')
  const [goal, setGoal] = useState(patient.weekly_goal)

  const save = useMutation({
    mutationFn: () =>
      api.updateProfile({
        display_name: name.trim() || patient.display_name,
        surgery_date: surgery || null,
        affected_side: side || null,
        medical_history: history.trim() || null,
        weekly_goal: goal,
      }),
    onSuccess: (updated) => {
      qc.setQueryData(['me'], updated)
      for (const key of ['account', 'roadmap', 'adherence']) qc.invalidateQueries({ queryKey: [key] })
    },
  })
  const submit = (e: FormEvent) => {
    e.preventDefault()
    save.mutate()
  }
  const edit = <T,>(set: (v: T) => void) => (v: T) => {
    set(v)
    save.reset()
  }

  return (
    <Card title="About you">
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name">
            <input className={inputClass} value={name} maxLength={120} required onChange={(e) => edit(setName)(e.target.value)} />
          </Field>
          <Field label="Practice days per week" hint="Your weekly goal on the dashboard.">
            <select className={inputClass} value={goal} onChange={(e) => edit(setGoal)(Number(e.target.value))}>
              {[1, 2, 3, 4, 5, 6, 7].map((n) => (
                <option key={n} value={n}>{n}</option>
              ))}
            </select>
          </Field>
          <Field label="Surgery date" hint="Places you on the recovery roadmap.">
            <input className={inputClass} type="date" value={surgery} onChange={(e) => edit(setSurgery)(e.target.value)} />
          </Field>
          <Field label="Operated shoulder">
            <select className={inputClass} value={side} onChange={(e) => edit(setSide)(e.target.value as Side | '')}>
              <option value="">Not set</option>
              <option value="left">Left</option>
              <option value="right">Right</option>
            </select>
          </Field>
        </div>
        <Field
          label="Medical history"
          hint="A sentence or two: the operation, anything your care team should keep in mind. It is read with your recordings and included in reports to your PT."
        >
          <textarea className={inputClass} rows={3} maxLength={2000} value={history} onChange={(e) => edit(setHistory)(e.target.value)} />
        </Field>
        <div className="flex items-center gap-3">
          <Button type="submit" disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Save'}</Button>
          {save.isSuccess && <Saved />}
        </div>
        <ErrorText error={save.error} />
      </form>
    </Card>
  )
}

function TherapistLink({ patient }: { patient: Patient }) {
  const qc = useQueryClient()
  const [code, setCode] = useState('')
  const done = (updated: Patient) => {
    qc.setQueryData(['me'], updated)
    qc.invalidateQueries({ queryKey: ['plan'] })
    setCode('')
  }
  const link = useMutation({ mutationFn: () => api.linkTherapist(code.trim()), onSuccess: done })
  const unlink = useMutation({ mutationFn: api.unlinkTherapist, onSuccess: done })
  const [asking, setAsking] = useState(false)

  if (patient.therapist_name) {
    return (
      <Card title="Your physical therapist in ArcTrac">
        <p className="text-sm text-neutral-700">
          Linked with <span className="font-semibold">{patient.therapist_name}</span>. They see your sessions, check-ins
          and practice days, and they set your exercise targets.
        </p>
        <div className="mt-3">
          <Button
            variant="danger"
            disabled={unlink.isPending}
            onClick={() => setAsking(true)}
          >
            {unlink.isPending ? 'Unlinking…' : 'Unlink'}
          </Button>
        </div>
        <ErrorText error={unlink.error} />
        {asking && (
          <ConfirmDialog
            title={`Stop sharing with ${patient.therapist_name}?`}
            confirmLabel="Stop sharing"
            cancelLabel="Stay linked"
            onCancel={() => setAsking(false)}
            onConfirm={() => {
              setAsking(false)
              unlink.mutate()
            }}
          >
            They will no longer see your data. Your targets stay as they are.
          </ConfirmDialog>
        )}
      </Card>
    )
  }
  return (
    <Card title="Your physical therapist in ArcTrac">
      <p className="text-sm text-neutral-700">
        If your physical therapist uses ArcTrac, enter their link code. They will then see your sessions, check-ins and
        practice days, and set your targets for you.
      </p>
      <form
        className="mt-3 flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          link.mutate()
        }}
      >
        <Field label="Therapist link code">
          <input
            className={`${inputClass} w-44 font-mono uppercase tracking-widest`}
            value={code}
            maxLength={12}
            minLength={4}
            required
            spellCheck={false}
            onChange={(e) => { setCode(e.target.value.toUpperCase()); link.reset() }}
          />
        </Field>
        <Button type="submit" variant="secondary" disabled={link.isPending}>{link.isPending ? 'Linking…' : 'Link'}</Button>
      </form>
      <div className="mt-2"><ErrorText error={link.error} /></div>
    </Card>
  )
}

function Password() {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const [mismatch, setMismatch] = useState(false)
  const change = useMutation({
    mutationFn: () => api.changePassword(current, next),
    onSuccess: () => {
      setCurrent('')
      setNext('')
      setAgain('')
    },
  })
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (next !== again) {
      setMismatch(true)
      return
    }
    setMismatch(false)
    change.mutate()
  }
  return (
    <Card title="Password">
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Current password">
            <input className={inputClass} type="password" autoComplete="current-password" required value={current}
              onChange={(e) => { setCurrent(e.target.value); change.reset() }} />
          </Field>
          <Field label="New password" hint="At least 8 characters.">
            <input className={inputClass} type="password" autoComplete="new-password" required minLength={8} maxLength={128}
              value={next} onChange={(e) => { setNext(e.target.value); change.reset() }} />
          </Field>
          <Field label="New password again">
            <input className={inputClass} type="password" autoComplete="new-password" required value={again}
              onChange={(e) => { setAgain(e.target.value); setMismatch(false) }} />
          </Field>
        </div>
        <div className="flex items-center gap-3">
          <Button type="submit" variant="secondary" disabled={change.isPending}>
            {change.isPending ? 'Changing…' : 'Change password'}
          </Button>
          {change.isSuccess && (
            <span role="status" className="text-sm text-green-700">Password changed. Other devices were signed out.</span>
          )}
        </div>
        {mismatch && <ErrorText error="The two new passwords are not the same." />}
        <ErrorText error={change.error} />
      </form>
    </Card>
  )
}

function PatientProfile() {
  const qc = useQueryClient()
  const me = useQuery({ queryKey: ['me'], queryFn: api.me })
  const plan = useQuery({ queryKey: ['plan'], queryFn: api.plan })
  if (me.isLoading) return <><Loading /><Password /></>
  if (!me.data) return <><ErrorText error={me.error ?? 'Your profile could not be loaded.'} /><Password /></>
  const linked = !!me.data.therapist_name

  // Two groups, which wide screens set side by side: who you are, and what you are working towards.
  return (
    <>
      <div className="grid gap-5">
        <AboutYou key={me.data.id} patient={me.data} />
        <TherapistLink patient={me.data} />
      </div>
      <div className="grid gap-5">
      <Card title="Exercise targets">
        <div className="mb-4">
          {linked ? (
            <Notice>{me.data.therapist_name} sets these targets. Ask them if something should change.</Notice>
          ) : (
            <Notice tone="warn">
              Enter only the targets your physical therapist or surgeon gave you. ArcTrac scores each recording against
              them and warns when a recording goes past the limit, so they must be your real prescription.
            </Notice>
          )}
        </div>
        {plan.data ? (
          <PlanEditor
            plans={plan.data}
            editable={!linked}
            save={api.savePlan}
            remove={api.deletePlan}
            onChanged={() => qc.invalidateQueries({ queryKey: ['plan'] })}
          />
        ) : (
          <Loading />
        )}
      </Card>
      <PTContact />
      <Password />
      </div>
    </>
  )
}

function TherapistProfile({ code }: { code: string | null }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    if (!code) return
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
    } catch {
      setCopied(false) // clipboard blocked: the code is on screen to read out
    }
  }
  return (
    <Card title="Your link code">
      <p className="text-sm text-neutral-700">
        Give this code to your patients. They enter it when they create their account or on their profile, and then
        appear in your patient list.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <span className="rounded-lg border border-line bg-neutral-50 px-4 py-2 font-mono text-2xl tracking-[0.3em]">{code ?? '–'}</span>
        <Button variant="secondary" onClick={() => void copy()} disabled={!code}>{copied ? 'Copied' : 'Copy'}</Button>
      </div>
    </Card>
  )
}

export default function Profile() {
  const { account } = useAuth()
  if (!account) return null
  const therapist = account.role === 'therapist'
  return (
    <div className="space-y-5">
      <PageHeader
        title={therapist ? 'Profile' : 'Profile and targets'}
        subtitle={`Signed in as ${account.username} · ${therapist ? 'physical therapist' : 'patient'} account`}
      />
      {/* One column of comfortable width; on wide screens two, so the page is not half empty. */}
      <div className="grid max-w-3xl gap-5 2xl:max-w-none 2xl:grid-cols-2 2xl:items-start">
        {therapist ? (
          <>
            <TherapistProfile code={account.link_code} />
            <Password />
          </>
        ) : (
          <PatientProfile />
        )}
      </div>
    </div>
  )
}

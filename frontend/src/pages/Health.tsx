import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../api/client'
import PainTrend from '../components/PainTrend'
import { fmtDate, inputClass } from '../components/format'
import { Badge, Button, Card, Empty, ErrorText, Field, Notice, PageHeader, Saved } from '../components/ui'

export default function Health() {
  const [pain, setPain] = useState(2)
  const [notes, setNotes] = useState('')
  const qc = useQueryClient()
  const updates = useQuery({ queryKey: ['health-updates'], queryFn: api.healthUpdates })
  const add = useMutation({
    mutationFn: () => api.addHealthUpdate(pain, notes),
    onSuccess: () => {
      setNotes('')
      qc.invalidateQueries({ queryKey: ['health-updates'] })
    },
  })

  const submit = (e: FormEvent) => {
    e.preventDefault()
    add.mutate()
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Health check-in"
        subtitle="How your shoulder feels, in your own words. Check-ins are read together with your recordings: a high pain score pauses recommendations and flags the session for your PT."
      />
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="How is your shoulder today?">
          <form onSubmit={submit} className="space-y-4">
            <label className="block text-sm font-medium text-neutral-800">
              Pain right now: <span className="tabular-nums">{pain}</span> out of 10
              <input
                type="range" min={0} max={10} value={pain}
                onChange={(e) => { setPain(Number(e.target.value)); add.reset() }}
                className="mt-2 w-full accent-[var(--series-1)]"
              />
              <span className="flex justify-between text-xs font-normal text-neutral-500">
                <span>0 no pain</span>
                <span>10 worst imaginable</span>
              </span>
            </label>
            <Field label="Notes (optional)">
              <textarea
                value={notes}
                onChange={(e) => { setNotes(e.target.value); add.reset() }}
                rows={3}
                placeholder="Stiffness in the morning, slept on it, missed a day…"
                className={inputClass}
              />
            </Field>
            <div className="flex items-center gap-3">
              <Button type="submit" disabled={add.isPending}>{add.isPending ? 'Saving…' : 'Save check-in'}</Button>
              {add.isSuccess && <Saved />}
            </div>
            <ErrorText error={add.error} />
          </form>
          {pain >= 7 && (
            <div className="mt-4">
              <Notice tone="warn">
                Pain this strong is worth telling your physical therapist or surgeon about, without waiting for your next
                session.
              </Notice>
            </div>
          )}
        </Card>

        <Card title="Pain over your check-ins">
          {(updates.data?.length ?? 0) >= 2 ? (
            <PainTrend updates={updates.data!} />
          ) : (
            <Empty>The trend appears after two check-ins.</Empty>
          )}
        </Card>
      </div>

      <Card title="Previous check-ins">
        {updates.data?.length ? (
          <ul className="divide-y divide-line">
            {updates.data.map((u) => (
              <li key={u.id} className="grid gap-x-6 gap-y-1 py-3 first:pt-0 last:pb-0 sm:grid-cols-[11rem_minmax(0,1fr)_auto] sm:items-baseline">
                <span className="font-ui text-[0.82rem] text-neutral-600">{fmtDate(u.recorded_at)}</span>
                <p className="text-[0.95rem] leading-relaxed text-neutral-800 max-sm:order-last">{u.notes || <span className="text-neutral-400">No notes</span>}</p>
                <span className="justify-self-start sm:justify-self-end">
                  <Badge tone={u.pain_score >= 7 ? 'danger' : u.pain_score >= 4 ? 'warn' : 'neutral'}>Pain {u.pain_score}/10</Badge>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <Empty>No check-ins yet.</Empty>
        )}
      </Card>
    </div>
  )
}

import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../api/client'
import PainTrend from '../components/PainTrend'
import { fmtDate, inputClass } from '../components/format'
import { Button, Card, ErrorText, Field, Notice, PageHeader } from '../components/ui'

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
    <div className="space-y-8">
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
              {add.isSuccess && <span role="status" className="text-sm text-green-700">Saved.</span>}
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
            <p className="text-sm text-neutral-500">The trend appears after two check-ins.</p>
          )}
        </Card>
      </div>

      <Card title="Previous check-ins">
        {updates.data?.length ? (
          <ul className="divide-y divide-line text-sm">
            {updates.data.map((u) => (
              <li key={u.id} className="py-2 first:pt-0 last:pb-0">
                <div className="flex justify-between gap-3">
                  <span className="text-xs text-neutral-500">{fmtDate(u.recorded_at)}</span>
                  <span className="tabular-nums">Pain {u.pain_score}/10</span>
                </div>
                {u.notes && <p className="mt-0.5 text-neutral-700">{u.notes}</p>}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-neutral-500">No check-ins yet.</p>
        )}
      </Card>
    </div>
  )
}

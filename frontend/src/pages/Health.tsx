import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../api/client'
import { Button, Card, fmtDate } from '../components/ui'
import PTContact from '../components/PTContact'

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
    <div className="space-y-4 max-w-xl">
      <h1 className="text-xl font-semibold">Health check-in</h1>
      <p className="text-sm text-neutral-600">
        These updates are shown to the recommendation system alongside your recordings. High pain scores pause
        recommendations and flag the session for your PT.
      </p>
      <Card title="How is your shoulder today?">
        <form onSubmit={submit} className="space-y-3">
          <label className="block text-sm">
            Pain right now: <span className="font-semibold tabular-nums">{pain}</span>/10
            <input
              type="range" min={0} max={10} value={pain}
              onChange={(e) => setPain(Number(e.target.value))}
              className="w-full mt-1"
            />
          </label>
          <label className="block text-sm">
            Notes (optional)
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={3}
              placeholder="Stiffness in the morning, slept on it, missed a day…"
              className="mt-1 w-full rounded border border-neutral-300 p-2 text-sm"
            />
          </label>
          <Button type="submit" disabled={add.isPending}>Save check-in</Button>
        </form>
      </Card>

      <PTContact />
      <Card title="Previous check-ins">
        {updates.data?.length ? (
          <ul className="divide-y divide-neutral-100 text-sm">
            {updates.data.map((u) => (
              <li key={u.id} className="py-2">
                <div className="flex justify-between">
                  <span className="text-neutral-500 text-xs">{fmtDate(u.recorded_at)}</span>
                  <span className="tabular-nums">Pain {u.pain_score}/10</span>
                </div>
                {u.notes && <p className="text-neutral-700 mt-0.5">{u.notes}</p>}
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

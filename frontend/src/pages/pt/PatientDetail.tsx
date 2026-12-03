import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useParams } from 'react-router-dom'
import { api } from '../../api/client'
import { EXERCISES, type Exercise } from '../../api/types'
import AdherenceCard from '../../components/AdherenceCard'
import PainTrend from '../../components/PainTrend'
import PlanEditor from '../../components/PlanEditor'
import ProgressChart from '../../components/ProgressChart'
import { exerciseLabel, fmtDate, fmtDay, weeksSince } from '../../components/format'
import { BackLink, Badge, Card, Loading, PageHeader, StatusBadge } from '../../components/ui'

export default function PatientDetail() {
  const id = Number(useParams().id)
  const qc = useQueryClient()
  const detail = useQuery({ queryKey: ['pt', 'patient', id], queryFn: () => api.ptPatient(id) })
  const [picked, setPicked] = useState<Exercise | null>(null)
  const exercise = picked ?? detail.data?.plan[0]?.exercise ?? 'flexion'
  const progress = useQuery({
    queryKey: ['pt', 'progress', id, exercise],
    queryFn: () => api.ptProgress(id, exercise),
    enabled: !!detail.data,
  })

  if (detail.isLoading) return <Loading />
  if (!detail.data) {
    return (
      <div className="space-y-2">
        <BackLink to="/pt">Patients</BackLink>
        <p className="text-sm text-red-700">This patient is not linked with your account.</p>
      </div>
    )
  }
  const { patient, plan, health_updates: updates, sessions, adherence } = detail.data
  const facts = [
    patient.surgery_date && `Surgery ${fmtDay(patient.surgery_date)} (${weeksSince(patient.surgery_date)} weeks ago)`,
    patient.affected_side && `${patient.affected_side} shoulder`,
  ].filter(Boolean)

  return (
    <div className="space-y-5">
      <div>
        <BackLink to="/pt">Patients</BackLink>
        <PageHeader title={patient.display_name} subtitle={facts.join(' · ') || 'No surgery date entered yet'} />
        {patient.medical_history && <p className="mt-2 max-w-3xl text-sm text-neutral-700">{patient.medical_history}</p>}
      </div>

      <Card title="Exercise targets">
        <p className="mb-4 text-sm text-neutral-600">
          Recordings are scored against these targets, and a recording past the limit is flagged. Only you can change
          them while this patient is linked with you.
        </p>
        <PlanEditor
          plans={plan}
          editable
          save={(e, body) => api.ptSavePlan(id, e, body)}
          remove={(e) => api.ptDeletePlan(id, e)}
          onChanged={() => qc.invalidateQueries({ queryKey: ['pt', 'patient', id] })}
        />
      </Card>

      <AdherenceCard data={adherence} whose="the patient's" />

      <Card
        title={`Recovery score · ${exerciseLabel(exercise)}`}
        action={
          <select
            aria-label="Exercise shown in the chart"
            className="rounded-md border border-neutral-300 bg-white px-2 py-1 text-sm"
            value={exercise}
            onChange={(e) => setPicked(e.target.value as Exercise)}
          >
            {EXERCISES.map((e) => (
              <option key={e} value={e}>{exerciseLabel(e)}</option>
            ))}
          </select>
        }
      >
        <ProgressChart points={progress.data?.points ?? []} />
      </Card>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Sessions">
          {sessions.length === 0 ? (
            <p className="text-sm text-neutral-500">No recordings yet.</p>
          ) : (
            <ul className="divide-y divide-line">
              {sessions.map((s) => (
                <li key={s.id} className="flex items-center justify-between gap-3 py-2 text-sm first:pt-0 last:pb-0">
                  <Link to={`/pt/patients/${id}/sessions/${s.id}`} className="min-w-0 truncate hover:underline">
                    {exerciseLabel(s.exercise)} · {fmtDate(s.recorded_at ?? s.created_at)}
                  </Link>
                  <span className="flex shrink-0 items-center gap-2">
                    {s.recovery_score != null && <span className="tabular-nums text-neutral-600">{s.recovery_score.toFixed(0)}</span>}
                    {s.escalated && <Badge tone="danger">Flagged</Badge>}
                    <StatusBadge status={s.status} />
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Health check-ins">
          {updates.length === 0 ? (
            <p className="text-sm text-neutral-500">No check-ins yet.</p>
          ) : (
            <>
              <PainTrend updates={updates} />
              <ul className="mt-2 divide-y divide-line text-sm">
                {updates.map((u) => (
                  <li key={u.id} className="py-2 last:pb-0">
                    <div className="flex justify-between gap-3">
                      <span className="text-xs text-neutral-500">{fmtDate(u.recorded_at)}</span>
                      <span className="tabular-nums">Pain {u.pain_score}/10</span>
                    </div>
                    {u.notes && <p className="mt-0.5 text-neutral-700">{u.notes}</p>}
                  </li>
                ))}
              </ul>
            </>
          )}
        </Card>
      </div>
    </div>
  )
}

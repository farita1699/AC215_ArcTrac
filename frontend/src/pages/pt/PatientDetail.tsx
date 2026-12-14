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
import { BackLink, Badge, Card, Empty, Loading, Missing, PageHeader, Segmented, StatusBadge } from '../../components/ui'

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
    return <Missing back={<BackLink to="/pt">Patients</BackLink>}>This patient is not linked with your account.</Missing>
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
        {patient.medical_history && (
          <p className="mt-3 max-w-3xl border-l-2 border-sand-line pl-3 text-[0.95rem] leading-relaxed text-neutral-700">{patient.medical_history}</p>
        )}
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
        title="Recovery score"
        action={
          <Segmented
            label="Exercise shown in the chart"
            value={exercise}
            onChange={setPicked}
            options={EXERCISES.map((e) => ({ value: e, label: exerciseLabel(e) }))}
          />
        }
      >
        <ProgressChart points={progress.data?.points ?? []} />
      </Card>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Sessions">
          {sessions.length === 0 ? (
            <Empty>No recordings yet.</Empty>
          ) : (
            <ul className="divide-y divide-line">
              {sessions.map((s) => (
                <li key={s.id} className="flex items-center justify-between gap-3 py-2.5 text-[0.92rem] first:pt-0 last:pb-0">
                  <Link to={`/pt/patients/${id}/sessions/${s.id}`} className="min-w-0 truncate font-semibold text-ink no-underline hover:text-brand-strong hover:underline">
                    {exerciseLabel(s.exercise)} · {fmtDate(s.recorded_at ?? s.created_at)}
                  </Link>
                  <span className="flex shrink-0 items-center gap-2">
                    {s.recovery_score != null && <span className="font-ui font-semibold tabular-nums text-neutral-700">{s.recovery_score.toFixed(0)}</span>}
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
            <Empty>No check-ins yet.</Empty>
          ) : (
            <>
              <PainTrend updates={updates} />
              <ul className="mt-2 divide-y divide-line text-sm">
                {updates.map((u) => (
                  <li key={u.id} className="py-2 last:pb-0">
                    <div className="flex justify-between gap-3">
                      <span className="font-ui text-[0.78rem] text-neutral-500">{fmtDate(u.recorded_at)}</span>
                      <span className="font-ui text-[0.85rem] font-semibold tabular-nums">Pain {u.pain_score}/10</span>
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

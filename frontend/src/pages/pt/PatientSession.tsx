import { useQuery } from '@tanstack/react-query'
import { useParams } from 'react-router-dom'
import { api } from '../../api/client'
import SessionReport from '../../components/SessionReport'
import { exerciseLabel, fmtDate } from '../../components/format'
import { BackLink, Loading, Notice, StatusBadge } from '../../components/ui'

/** One session of a linked patient, as the therapist reads it (nothing to send or edit). */
export default function PatientSession() {
  const params = useParams()
  const id = Number(params.id)
  const sid = Number(params.sid)
  const detail = useQuery({ queryKey: ['pt', 'patient', id], queryFn: () => api.ptPatient(id) })
  const q = useQuery({
    queryKey: ['pt', 'session', id, sid],
    queryFn: () => api.ptSession(id, sid),
    refetchInterval: (query) => {
      const st = query.state.data?.status
      return st === 'queued' || st === 'processing' ? 3000 : false
    },
  })

  if (q.isLoading) return <Loading />
  if (!q.data) return <p className="text-sm text-red-700">Session not found.</p>
  const s = q.data
  const issues = s.service_issues ?? []

  return (
    <div className="space-y-8">
      <div className="flex items-start justify-between gap-3">
        <div>
          <BackLink to={`/pt/patients/${id}`}>{detail.data?.patient.display_name ?? 'Patient'}</BackLink>
          <h1 className="mt-2 text-[2.3rem] font-normal leading-[1.1] tracking-[-0.01em] text-ink sm:text-[2.6rem]">
            {exerciseLabel(s.exercise)} · {fmtDate(s.recorded_at ?? s.created_at)}
          </h1>
        </div>
        <StatusBadge status={s.status} />
      </div>
      {issues.length > 0 && (
        <Notice tone="warn">
          This recommendation was made with limited services ({issues.map((i) => i.service.replace(/_/g, ' ')).join(', ')}
          {' '}unavailable), so it is a simpler summary than usual. The measurements are not affected.
        </Notice>
      )}
      <SessionReport s={s} plan={detail.data?.plan.find((p) => p.exercise === s.exercise)} />
    </div>
  )
}

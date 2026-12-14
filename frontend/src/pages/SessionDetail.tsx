import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useParams } from 'react-router-dom'
import { api } from '../api/client'
import PTContact from '../components/PTContact'
import { ServiceIssueBanner, ServiceIssueDialog } from '../components/ServiceIssues'
import SessionReport from '../components/SessionReport'
import { issuesSeen, markIssuesSeen } from '../components/serviceIssuesSeen'
import { exerciseLabel, fmtDate } from '../components/format'
import { BackLink, Button, ButtonLink, ErrorText, Loading, Missing, StatusBadge } from '../components/ui'

export default function SessionDetail() {
  const id = Number(useParams().id)
  const qc = useQueryClient()
  const me = useQuery({ queryKey: ['me'], queryFn: api.me })
  const plan = useQuery({ queryKey: ['plan'], queryFn: api.plan })
  const q = useQuery({
    queryKey: ['session', id],
    queryFn: () => api.session(id),
    // Poll while the pipeline is running.
    refetchInterval: (query) => {
      const st = query.state.data?.status
      return st === 'queued' || st === 'processing' ? 2000 : false
    },
  })
  const forward = useMutation({
    mutationFn: () => api.forward(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['session', id] }),
  })
  // Service-issue dialog: opens by itself once per session (until closed), and
  // again from the banner's "Details".
  const [closed, setClosed] = useState<Record<number, boolean>>({})

  if (q.isLoading) return <Loading />
  if (q.isError || !q.data) return <Missing back={<BackLink to="/sessions">Sessions</BackLink>}>Session not found.</Missing>
  const s = q.data
  const m = s.metrics
  const r = s.recommendation
  const sent = !!r?.forwarded_to_pt_at && !!m?.raw.pt_delivery
  const issues = s.service_issues ?? []
  const showIssues = issues.length > 0 && !(closed[id] ?? issuesSeen(id))
  const closeIssues = () => {
    markIssuesSeen(id)
    setClosed((c) => ({ ...c, [id]: true }))
  }

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <BackLink to="/sessions">Sessions</BackLink>
          <h1 className="mt-1 text-[2rem] font-semibold leading-tight tracking-tight text-ink">
            {exerciseLabel(s.exercise)} · {fmtDate(s.recorded_at ?? s.created_at)}
          </h1>
          <p className="mt-1 font-ui text-[0.75rem] text-neutral-500">
            {s.recorded_at_source === 'metadata'
              ? 'Recorded time from the video file'
              : 'Recorded time unavailable, using the upload time'}
          </p>
        </div>
        <StatusBadge status={s.status} />
      </div>

      <SessionReport
        s={s}
        plan={plan.data?.find((p) => p.exercise === s.exercise)}
        retake={<ButtonLink to="/record" variant="secondary">Record again</ButtonLink>}
        after={r && !me.data?.pt_email ? <PTContact /> : undefined}
        banner={
          issues.length > 0 && (
            <ServiceIssueBanner issues={issues} onDetails={() => setClosed((c) => ({ ...c, [id]: false }))} />
          )
        }
      >
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button onClick={() => forward.mutate()} disabled={sent || forward.isPending || !me.data?.pt_email}>
            {sent ? 'Sent to your PT' : 'Send report to my PT'}
          </Button>
          {sent && r?.forwarded_to_pt_at && (
            <span className="text-xs text-neutral-500">
              Sent {m?.raw.pt_delivery?.recipient ? `to ${m.raw.pt_delivery.recipient} · ` : ''}
              {fmtDate(r.forwarded_to_pt_at)}
            </span>
          )}
          {forward.isPending && <span className="text-xs text-neutral-500">Sending…</span>}
        </div>
        {!sent && (
          <p className="mt-2 text-xs text-neutral-500">
            {me.data?.pt_email ? `Recipient: ${me.data.pt_email}` : 'Save your PT email below to send this report by email.'}
            {me.data?.therapist_name && ` ${me.data.therapist_name} already sees this session in ArcTrac.`}
          </p>
        )}
        {forward.isError && <div className="mt-2"><ErrorText error={forward.error} /></div>}
      </SessionReport>

      {showIssues && <ServiceIssueDialog issues={issues} onClose={closeIssues} />}
    </div>
  )
}

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useParams } from 'react-router-dom'
import { api } from '../api/client'
import { Button, Card, Stat, StatusBadge, exerciseLabel, fmtDate } from '../components/ui'
import PTContact from '../components/PTContact'
import { ServiceIssueBanner, ServiceIssueDialog } from '../components/ServiceIssues'
import { issuesSeen, markIssuesSeen } from '../components/serviceIssuesSeen'

export default function SessionDetail() {
  const id = Number(useParams().id)
  const qc = useQueryClient()
  const me = useQuery({ queryKey: ['me'], queryFn: api.me })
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

  if (q.isLoading) return <p className="text-sm text-neutral-500">Loading…</p>
  if (q.isError || !q.data) return <p className="text-sm text-red-700">Session not found.</p>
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
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <Link to="/sessions" className="text-xs text-neutral-500 hover:underline">← Sessions</Link>
          <h1 className="text-xl font-semibold">
            {exerciseLabel(s.exercise)} · {fmtDate(s.recorded_at ?? s.created_at)}
          </h1>
          <p className="text-xs text-neutral-400">
            {s.recorded_at_source === 'metadata'
              ? 'Recorded time from the video file'
              : 'Recorded time unavailable — using upload time'}
          </p>
        </div>
        <StatusBadge status={s.status} />
      </div>

      {(s.status === 'queued' || s.status === 'processing') && (
        <Card><p className="text-sm text-neutral-600">Analysing your recording… this page updates automatically.</p></Card>
      )}
      {s.status === 'failed' && (
        <Card><p className="text-sm text-red-700">Analysis failed: {s.error_message}</p></Card>
      )}

      {m && (
        <Card title="Measurements">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <Stat label="Peak ROM" value={m.peak_angle_deg.toFixed(0)} unit="°" />
            <Stat label="Mean ROM" value={m.mean_angle_deg.toFixed(0)} unit="°" />
            <Stat label="Reps" value={m.rep_count} />
            <Stat label="Recovery score" value={m.recovery_score?.toFixed(0) ?? '–'} unit="/100" />
          </div>
          <p className="text-xs text-neutral-500 mt-3">
            Recording quality {(m.quality_score * 100).toFixed(0)}% · {m.quality_passed ? 'passed' : 'failed'} quality check
          </p>
        </Card>
      )}

      {s.status === 'needs_retake' && (
        <Card title="Please retake this recording">
          <ul className="list-disc pl-5 text-sm text-amber-900">
            {(m?.raw.quality_issues ?? ['Recording could not be analysed reliably.']).map((i) => <li key={i}>{i}</li>)}
          </ul>
          <div className="mt-3"><Link to="/record"><Button variant="secondary">Record again</Button></Link></div>
        </Card>
      )}

      {r && (
        <Card
          title={r.escalate ? 'Clinician review required' : 'Recommendation'}
          className={r.escalate ? 'border-red-300 bg-red-50' : ''}
        >
          {issues.length > 0 && (
            <ServiceIssueBanner issues={issues} onDetails={() => setClosed((c) => ({ ...c, [id]: false }))} />
          )}
          <p className="font-medium mb-2">{r.summary}</p>
          <p className="text-sm whitespace-pre-line">{r.body}</p>
          {r.escalate && r.escalation_reason && (
            <p className="text-xs text-red-800 mt-2">Reason: {r.escalation_reason}</p>
          )}
          {r.citations.length > 0 && (
            <div className="mt-3 text-xs text-neutral-600">
              <div className="font-medium mb-1">Sources</div>
              <ol className="list-decimal pl-4 space-y-0.5">
                {r.citations.map((c) => (
                  <li key={c.id}>{c.title}{c.section ? ` — ${c.section}` : ''}</li>
                ))}
              </ol>
            </div>
          )}
          <div className="mt-4 flex items-center gap-3">
            <Button onClick={() => forward.mutate()} disabled={sent || forward.isPending || !me.data?.pt_email}>
              {sent ? 'Sent to your PT' : 'Send report to my PT'}
            </Button>
            {sent && r.forwarded_to_pt_at && <span className="text-xs text-neutral-500">
              Sent {m?.raw.pt_delivery?.recipient ? `to ${m.raw.pt_delivery.recipient} · ` : ''}{fmtDate(r.forwarded_to_pt_at)}
            </span>}
            {forward.isPending && <span className="text-xs text-neutral-500">Sending…</span>}
          </div>
          {!sent && <p className="text-xs text-neutral-500 mt-2">
            {me.data?.pt_email ? `Recipient: ${me.data.pt_email}` : 'Save your PT email below to send this report.'}
          </p>}
          {forward.isError && (
            <p className="text-xs text-red-700 mt-2">Could not send: {(forward.error as Error).message}</p>
          )}
        </Card>
      )}
      {r && <PTContact />}
      {showIssues && <ServiceIssueDialog issues={issues} onClose={closeIssues} />}
    </div>
  )
}

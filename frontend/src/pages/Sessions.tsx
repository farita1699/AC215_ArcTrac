import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../api/client'
import type { SessionSummary } from '../api/types'
import { exerciseLabel, fmtDate } from '../components/format'
import { Badge, ButtonLink, Card, ErrorText, Loading, PageHeader, StatusBadge } from '../components/ui'

type SortKey = 'when' | 'exercise' | 'status' | 'score'

const sortValue = (s: SessionSummary, key: SortKey): string | number => {
  switch (key) {
    case 'when':
      return s.recorded_at ?? s.created_at
    case 'exercise':
      return s.exercise
    case 'status':
      return s.status
    case 'score':
      return s.recovery_score ?? -1 // sessions without a score sort last when descending
  }
}

export default function Sessions() {
  const qc = useQueryClient()
  const sessions = useQuery({ queryKey: ['sessions'], queryFn: api.sessions, refetchInterval: 5000 })
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'when', dir: -1 })
  const remove = useMutation({
    mutationFn: api.deleteSession,
    onSuccess: () => {
      for (const key of ['sessions', 'progress', 'adherence']) qc.invalidateQueries({ queryKey: [key] })
    },
  })

  const rows = useMemo(() => {
    const data = sessions.data ?? []
    return [...data].sort((a, b) => {
      const va = sortValue(a, sort.key)
      const vb = sortValue(b, sort.key)
      const cmp = typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb))
      return cmp * sort.dir
    })
  }, [sessions.data, sort])

  const toggle = (key: SortKey) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: key === 'when' || key === 'score' ? -1 : 1 }))

  const header = (label: string, k: SortKey, right = false) => (
    <th className={`font-medium ${right ? 'text-right' : ''}`} aria-sort={sort.key === k ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined}>
      <button onClick={() => toggle(k)} className="py-1 hover:text-neutral-800" title={`Sort by ${label.toLowerCase()}`}>
        {label}
        <span className="inline-block w-3 text-neutral-400">{sort.key === k ? (sort.dir === 1 ? '↑' : '↓') : ''}</span>
      </button>
    </th>
  )

  return (
    <div className="space-y-8">
      <PageHeader
        title="Sessions"
        subtitle="Every recording you have sent in, with its analysis."
        actions={<ButtonLink to="/record">Record an exercise</ButtonLink>}
      />
      <Card>
        {sessions.isLoading && <Loading />}
        {sessions.data?.length === 0 && <p className="text-sm text-neutral-500">No sessions recorded yet.</p>}
        {!!sessions.data?.length && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[30rem] text-sm">
              <thead className="text-left text-xs text-neutral-500">
                <tr>
                  {header('When', 'when')}
                  {header('Exercise', 'exercise')}
                  {header('Status', 'status')}
                  {header('Score', 'score', true)}
                  <th />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((s) => (
                  <tr key={s.id}>
                    <td className="py-2">
                      <Link to={`/sessions/${s.id}`} className="hover:underline">
                        {fmtDate(s.recorded_at ?? s.created_at)}
                      </Link>
                      {s.recorded_at_source === 'metadata' && (
                        <span className="ml-1 text-xs text-neutral-400" title="Recording time read from the video file">
                          rec
                        </span>
                      )}
                    </td>
                    <td>{exerciseLabel(s.exercise)}</td>
                    <td>
                      <span className="flex flex-wrap items-center gap-1.5">
                        <StatusBadge status={s.status} />
                        {s.escalated && <Badge tone="danger">Contact PT</Badge>}
                      </span>
                    </td>
                    <td className="text-right tabular-nums">{s.recovery_score?.toFixed(0) ?? '–'}</td>
                    <td className="text-right">
                      <button
                        onClick={() => {
                          if (window.confirm(`Delete this ${exerciseLabel(s.exercise)} session? This also deletes its video and recommendation.`)) {
                            remove.mutate(s.id)
                          }
                        }}
                        disabled={remove.isPending}
                        className="rounded px-2 py-1 text-xs text-neutral-500 hover:bg-red-50 hover:text-red-700 disabled:opacity-50"
                        aria-label={`Delete session of ${fmtDate(s.recorded_at ?? s.created_at)}`}
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {remove.isError && <div className="mt-2"><ErrorText error={remove.error} /></div>}
      </Card>
    </div>
  )
}

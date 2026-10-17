import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../api/client'
import type { SessionSummary } from '../api/types'
import { Card, StatusBadge, exerciseLabel, fmtDate } from '../components/ui'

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
    onSuccess: () => qc.invalidateQueries({ queryKey: ['sessions'] }),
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

  const Header = ({ label, k, right }: { label: string; k: SortKey; right?: boolean }) => (
    <th className={right ? 'text-right' : ''}>
      <button onClick={() => toggle(k)} className="py-1 hover:text-neutral-800" title={`Sort by ${label.toLowerCase()}`}>
        {label}
        <span className="inline-block w-3 text-neutral-400">{sort.key === k ? (sort.dir === 1 ? '↑' : '↓') : ''}</span>
      </button>
    </th>
  )

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Sessions</h1>
      <Card>
        {sessions.isLoading && <p className="text-sm text-neutral-500">Loading…</p>}
        {sessions.data?.length === 0 && <p className="text-sm text-neutral-500">No sessions recorded yet.</p>}
        {!!sessions.data?.length && (
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-neutral-500">
              <tr>
                <Header label="When" k="when" />
                <Header label="Exercise" k="exercise" />
                <Header label="Status" k="status" />
                <Header label="Score" k="score" right />
                <th />
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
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
                  <td><StatusBadge status={s.status} /></td>
                  <td className="text-right tabular-nums">{s.recovery_score?.toFixed(0) ?? '–'}</td>
                  <td className="text-right">
                    <button
                      onClick={() => {
                        if (window.confirm(`Delete this ${exerciseLabel(s.exercise)} session? This also deletes its video and recommendation.`)) {
                          remove.mutate(s.id)
                        }
                      }}
                      disabled={remove.isPending}
                      className="px-1 text-neutral-400 hover:text-red-600 disabled:opacity-50"
                      title="Delete session"
                      aria-label={`Delete session ${s.id}`}
                    >
                      ✕
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {remove.isError && <p className="mt-2 text-sm text-red-700">Delete failed: {(remove.error as Error).message}</p>}
      </Card>
    </div>
  )
}

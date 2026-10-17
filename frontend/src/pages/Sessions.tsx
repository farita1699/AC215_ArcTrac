import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { api } from '../api/client'
import { Card, StatusBadge, exerciseLabel, fmtDate } from '../components/ui'

export default function Sessions() {
  const sessions = useQuery({ queryKey: ['sessions'], queryFn: api.sessions, refetchInterval: 5000 })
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
                <th className="py-1">When</th>
                <th>Exercise</th>
                <th>Status</th>
                <th className="text-right">Score</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {sessions.data.map((s) => (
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
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  )
}

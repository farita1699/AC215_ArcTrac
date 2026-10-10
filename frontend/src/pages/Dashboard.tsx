import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { api } from '../api/client'
import { EXERCISES, type Exercise } from '../api/types'
import ProgressChart from '../components/ProgressChart'
import { Card, Stat, StatusBadge, exerciseLabel, fmtDate } from '../components/ui'

export default function Dashboard() {
  const [exercise, setExercise] = useState<Exercise>('flexion')
  const me = useQuery({ queryKey: ['me'], queryFn: api.me })
  const plan = useQuery({ queryKey: ['plan'], queryFn: api.plan })
  const progress = useQuery({ queryKey: ['progress', exercise], queryFn: () => api.progress(exercise) })
  const sessions = useQuery({ queryKey: ['sessions'], queryFn: api.sessions })

  const points = progress.data?.points ?? []
  const latest = points.at(-1)
  const target = plan.data?.find((p) => p.exercise === exercise)

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">Hi, {me.data?.display_name ?? '…'}</h1>
        <p className="text-sm text-neutral-600">{me.data?.medical_history}</p>
      </div>

      <Card>
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-medium text-neutral-600">Recovery score · {exerciseLabel(exercise)}</h2>
          <select
            className="text-sm border border-neutral-300 rounded px-2 py-1"
            value={exercise}
            onChange={(e) => setExercise(e.target.value as Exercise)}
          >
            {EXERCISES.map((e) => (
              <option key={e} value={e}>{exerciseLabel(e)}</option>
            ))}
          </select>
        </div>
        <div className="grid grid-cols-3 gap-4 mb-4">
          <Stat label="Latest score" value={latest?.recovery_score?.toFixed(0) ?? '–'} unit="/100" />
          <Stat label="Latest peak ROM" value={latest ? latest.peak_angle_deg.toFixed(0) : '–'} unit="°" />
          <Stat label="Target ROM" value={target ? target.target_rom_deg : '–'} unit="°" />
        </div>
        <ProgressChart points={points} />
      </Card>

      <Card title="Recent sessions">
        {sessions.data?.length ? (
          <ul className="divide-y divide-neutral-100">
            {sessions.data.slice(0, 5).map((s) => (
              <li key={s.id} className="py-2 flex items-center justify-between text-sm">
                <Link to={`/sessions/${s.id}`} className="hover:underline">
                  {exerciseLabel(s.exercise)} · {fmtDate(s.created_at)}
                </Link>
                <StatusBadge status={s.status} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-neutral-500">
            No sessions yet. <Link to="/record" className="underline">Record your first exercise.</Link>
          </p>
        )}
      </Card>
    </div>
  )
}

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api } from '../api/client'
import { EXERCISES, type Exercise, type SessionSummary } from '../api/types'
import Icon from '../components/Icon'
import { exerciseLabel, fmtDate, plural, table } from '../components/format'
import { Badge, ButtonLink, Card, ConfirmDialog, Empty, ErrorText, LoadingRows, PageHeader, Segmented, StatusBadge } from '../components/ui'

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
  const navigate = useNavigate()
  const sessions = useQuery({ queryKey: ['sessions'], queryFn: api.sessions, refetchInterval: 5000 })
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'when', dir: -1 })
  const [picked, setPicked] = useState<Exercise | 'all'>('all')
  /** The session the patient has asked to delete, until they answer the question. */
  const [doomed, setDoomed] = useState<SessionSummary | null>(null)
  const remove = useMutation({
    mutationFn: api.deleteSession,
    onSuccess: () => {
      for (const key of ['sessions', 'progress', 'adherence']) qc.invalidateQueries({ queryKey: [key] })
    },
  })

  const all = sessions.data
  // Only the exercises that have a session are offered, and only when there is a choice.
  const recorded = EXERCISES.filter((e) => all?.some((s) => s.exercise === e))
  const shown = picked !== 'all' && recorded.includes(picked) ? picked : 'all'

  const rows = useMemo(() => {
    const data = (all ?? []).filter((s) => shown === 'all' || s.exercise === shown)
    return data.sort((a, b) => {
      const va = sortValue(a, sort.key)
      const vb = sortValue(b, sort.key)
      const cmp = typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb))
      return cmp * sort.dir
    })
  }, [all, shown, sort])

  const toggle = (key: SortKey) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: key === 'when' || key === 'score' ? -1 : 1 }))

  const header = (label: string, k: SortKey, right = false) => {
    const sorted = sort.key === k
    return (
      <th className={`${table.th} ${right ? 'text-right' : ''}`} aria-sort={sorted ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined}>
        <button
          onClick={() => toggle(k)}
          className={`-mx-1.5 inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-semibold hover:bg-neutral-200/70 hover:text-ink ${sorted ? 'text-ink' : ''}`}
          title={`Sort by ${label.toLowerCase()}`}
        >
          {label}
          <Icon name={sorted ? (sort.dir === 1 ? 'sortUp' : 'sortDown') : 'sort'} size={13} className={sorted ? 'text-brand' : 'text-neutral-400'} />
        </button>
      </th>
    )
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Sessions"
        subtitle="Every recording you have sent in, with its analysis."
        actions={
          <ButtonLink to="/record">
            <Icon name="record" size={17} />
            Record an exercise
          </ButtonLink>
        }
      />
      <Card flush>
        {sessions.isLoading && <LoadingRows rows={6} />}
        {all?.length === 0 && (
          <div className="p-5 sm:p-6">
            <Empty title="No sessions recorded yet." action={<ButtonLink to="/record">Record your first exercise</ButtonLink>}>
              Each recording you send in is listed here with its score and what the analysis found.
            </Empty>
          </div>
        )}
        {!!all?.length && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-line px-5 py-3 sm:px-6">
              <p className="font-ui text-[0.85rem] text-neutral-600">
                <span className="font-semibold text-ink">{shown === 'all' ? plural(all.length, 'session') : `${rows.length} of ${plural(all.length, 'session')}`}</span>
              </p>
              {recorded.length > 1 && (
                <Segmented
                  label="Exercise listed"
                  value={shown}
                  onChange={setPicked}
                  options={[{ value: 'all' as const, label: 'All' }, ...recorded.map((e) => ({ value: e, label: exerciseLabel(e) }))]}
                />
              )}
            </div>
            <div className="overflow-x-auto">
              <table className={`${table.table} min-w-[34rem]`}>
                <thead className={table.head}>
                  <tr>
                    {header('When', 'when')}
                    {header('Exercise', 'exercise')}
                    {header('Status', 'status')}
                    {header('Score', 'score', true)}
                    <th className={table.th}>
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((s) => {
                    const when = fmtDate(s.recorded_at ?? s.created_at)
                    return (
                      // The whole row opens the session; the link in it is what a keyboard reaches.
                      <tr key={s.id} className={`${table.row} cursor-pointer`} onClick={() => navigate(`/sessions/${s.id}`)}>
                        <td className={`${table.td} whitespace-nowrap`}>
                          <Link to={`/sessions/${s.id}`} onClick={(e) => e.stopPropagation()} className="font-semibold text-ink no-underline hover:text-brand-strong hover:underline">
                            {when}
                          </Link>
                          {s.recorded_at_source === 'metadata' && (
                            <span className="ml-2 font-ui text-[0.72rem] text-neutral-500" title="Recording time read from the video file">
                              from the file
                            </span>
                          )}
                        </td>
                        <td className={table.td}>{exerciseLabel(s.exercise)}</td>
                        <td className={table.td}>
                          <span className="flex flex-wrap items-center gap-1.5">
                            <StatusBadge status={s.status} />
                            {s.escalated && <Badge tone="danger">Contact PT</Badge>}
                          </span>
                        </td>
                        <td className={`${table.td} text-right font-ui text-[0.9rem] font-semibold tabular-nums ${s.recovery_score == null ? 'text-neutral-400' : 'text-ink'}`}>
                          {s.recovery_score?.toFixed(0) ?? '–'}
                        </td>
                        <td className={`${table.td} w-px text-right`}>
                          <button
                            onClick={(e) => {
                              e.stopPropagation()
                              setDoomed(s)
                            }}
                            disabled={remove.isPending}
                            className="rounded-md p-1.5 text-neutral-400 transition-colors hover:bg-red-50 hover:text-red-700 disabled:opacity-50"
                            aria-label={`Delete session of ${when}`}
                            title="Delete this session"
                          >
                            <Icon name="trash" size={17} />
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
        {remove.isError && <div className="border-t border-line px-5 py-3 sm:px-6"><ErrorText error={remove.error} /></div>}
      </Card>

      {doomed && (
        <ConfirmDialog
          title={`Delete this ${exerciseLabel(doomed.exercise)} session?`}
          confirmLabel="Delete session"
          cancelLabel="Keep it"
          onCancel={() => setDoomed(null)}
          onConfirm={() => {
            remove.mutate(doomed.id)
            setDoomed(null)
          }}
        >
          The recording of {fmtDate(doomed.recorded_at ?? doomed.created_at)}, its video and its recommendation are deleted for good.
        </ConfirmDialog>
      )}
    </div>
  )
}

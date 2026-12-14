import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'
import { api } from '../../api/client'
import { useAuth } from '../../auth/context'
import { fmtDate, plural, table, weeksSince } from '../../components/format'
import { Badge, Card, Empty, ErrorText, LoadingRows, PageHeader } from '../../components/ui'

export default function Patients() {
  const { account } = useAuth()
  const navigate = useNavigate()
  const patients = useQuery({ queryKey: ['pt', 'patients'], queryFn: api.ptPatients, refetchInterval: 60_000 })
  const rows = [...(patients.data ?? [])].sort(
    // Open flags first, then whoever was active most recently.
    (a, b) => b.open_flags - a.open_flags || (b.last_session_at ?? '').localeCompare(a.last_session_at ?? ''),
  )
  const flagged = rows.filter((p) => p.open_flags > 0).length

  return (
    <div className="space-y-5">
      <PageHeader
        title="Patients"
        subtitle={
          <>
            Patients who linked their account with your code{' '}
            <span className="rounded-md border border-line bg-surface px-1.5 py-0.5 font-mono text-[0.9em] tracking-widest text-neutral-900">
              {account?.link_code ?? '–'}
            </span>
          </>
        }
      />
      <Card flush>
        {patients.isLoading && <LoadingRows />}
        {patients.isError && <div className="p-5 sm:p-6"><ErrorText error={patients.error} /></div>}
        {patients.data?.length === 0 && (
          <div className="p-5 sm:p-6">
            <Empty title="No patients yet.">
              Give a patient your link code: they enter it when they create their account, or later on their profile page.
            </Empty>
          </div>
        )}
        {rows.length > 0 && (
          <>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-5 py-3 font-ui text-[0.85rem] sm:px-6">
              <span className="font-semibold text-ink">{plural(rows.length, 'patient')}</span>
              {flagged > 0 && <Badge tone="danger">{flagged} with sessions to review</Badge>}
            </div>
            <div className="overflow-x-auto">
              <table className={`${table.table} min-w-[46rem]`}>
                <thead className={table.head}>
                  <tr>
                    <th className={table.th}>Patient</th>
                    <th className={table.th}>Since surgery</th>
                    <th className={table.th}>Last session</th>
                    <th className={`${table.th} text-right`}>Latest score</th>
                    <th className={`${table.th} text-right`}>Sessions, 7 days</th>
                    <th className={`${table.th} text-right`}>Latest pain</th>
                    <th className={table.th}>Flags, 14 days</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((p) => (
                    // The whole row opens the patient; the link in it is what a keyboard reaches.
                    <tr key={p.id} className={`${table.row} cursor-pointer`} onClick={() => navigate(`/pt/patients/${p.id}`)}>
                      <td className={table.td}>
                        <Link to={`/pt/patients/${p.id}`} onClick={(e) => e.stopPropagation()} className="font-semibold text-brand-strong no-underline hover:underline">
                          {p.display_name}
                        </Link>
                        {p.affected_side && <span className="ml-2 font-ui text-[0.76rem] text-neutral-500">{p.affected_side} shoulder</span>}
                      </td>
                      <td className={`${table.td} whitespace-nowrap`}>{p.surgery_date ? `${weeksSince(p.surgery_date)} weeks` : '–'}</td>
                      <td className={`${table.td} whitespace-nowrap`}>{p.last_session_at ? fmtDate(p.last_session_at) : 'None yet'}</td>
                      <td className={`${table.td} text-right font-ui font-semibold tabular-nums`}>{p.latest_score?.toFixed(0) ?? '–'}</td>
                      <td className={`${table.td} text-right font-ui tabular-nums`}>{p.sessions_7d}</td>
                      <td className={`${table.td} text-right font-ui tabular-nums`}>{p.latest_pain != null ? `${p.latest_pain}/10` : '–'}</td>
                      <td className={table.td}>
                        {p.open_flags > 0 ? <Badge tone="danger">{p.open_flags} to review</Badge> : <span className="text-neutral-400">None</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Card>
      <p className="max-w-3xl font-ui text-[0.78rem] leading-relaxed text-neutral-500">
        A flag is a session whose recommendation told the patient to contact you: a red-flag symptom, pain reported as
        high, or a recording past the limit you set.
      </p>
    </div>
  )
}

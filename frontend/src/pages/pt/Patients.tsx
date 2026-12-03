import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { api } from '../../api/client'
import { useAuth } from '../../auth/context'
import { fmtDate, weeksSince } from '../../components/format'
import { Badge, Card, ErrorText, Loading, PageHeader } from '../../components/ui'

export default function Patients() {
  const { account } = useAuth()
  const patients = useQuery({ queryKey: ['pt', 'patients'], queryFn: api.ptPatients, refetchInterval: 60_000 })
  const rows = [...(patients.data ?? [])].sort(
    // Open flags first, then whoever was active most recently.
    (a, b) => b.open_flags - a.open_flags || (b.last_session_at ?? '').localeCompare(a.last_session_at ?? ''),
  )

  return (
    <div className="space-y-5">
      <PageHeader
        title="Patients"
        subtitle={
          <>
            Patients who linked their account with your code{' '}
            <span className="rounded bg-neutral-100 px-1.5 py-0.5 font-mono tracking-widest text-neutral-900">
              {account?.link_code ?? '–'}
            </span>
          </>
        }
      />
      <Card>
        {patients.isLoading && <Loading />}
        <ErrorText error={patients.error} />
        {patients.data?.length === 0 && (
          <p className="text-sm text-neutral-600">
            No patients yet. Give a patient your link code: they enter it when they create their account, or later on
            their profile page.
          </p>
        )}
        {rows.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[42rem] text-sm">
              <thead className="text-left text-xs text-neutral-500">
                <tr>
                  <th className="py-1 font-medium">Patient</th>
                  <th className="font-medium">Since surgery</th>
                  <th className="font-medium">Last session</th>
                  <th className="text-right font-medium">Latest score</th>
                  <th className="text-right font-medium">Sessions, 7 days</th>
                  <th className="text-right font-medium">Latest pain</th>
                  <th className="pl-4 font-medium">Flags, 14 days</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((p) => (
                  <tr key={p.id}>
                    <td className="py-2.5">
                      <Link to={`/pt/patients/${p.id}`} className="font-medium text-brand-strong hover:underline">
                        {p.display_name}
                      </Link>
                      {p.affected_side && <span className="ml-2 text-xs text-neutral-500">{p.affected_side} shoulder</span>}
                    </td>
                    <td>{p.surgery_date ? `${weeksSince(p.surgery_date)} weeks` : '–'}</td>
                    <td>{p.last_session_at ? fmtDate(p.last_session_at) : 'None yet'}</td>
                    <td className="text-right tabular-nums">{p.latest_score?.toFixed(0) ?? '–'}</td>
                    <td className="text-right tabular-nums">{p.sessions_7d}</td>
                    <td className="text-right tabular-nums">{p.latest_pain != null ? `${p.latest_pain}/10` : '–'}</td>
                    <td className="pl-4">
                      {p.open_flags > 0 ? <Badge tone="danger">{p.open_flags} to review</Badge> : <span className="text-neutral-400">None</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <p className="text-xs text-neutral-500">
        A flag is a session whose recommendation told the patient to contact you: a red-flag symptom, pain reported as
        high, or a recording past the limit you set.
      </p>
    </div>
  )
}

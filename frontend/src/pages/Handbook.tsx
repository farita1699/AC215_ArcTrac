import { useQuery } from '@tanstack/react-query'
import { api } from '../api/client'
import { Badge, Card, ErrorText, Loading, PageHeader } from '../components/ui'

const evidence = (level: string | null) => (level ? level.replace(/_/g, ' ') : null)

export default function Handbook() {
  const books = useQuery({ queryKey: ['handbooks'], queryFn: api.handbooks, staleTime: Infinity })
  const library = useQuery({ queryKey: ['library'], queryFn: api.library, staleTime: Infinity })
  const sources = library.data?.sources ?? []

  return (
    <div className="space-y-5">
      <PageHeader
        title="Official handbooks"
        subtitle="Patient guides from professional bodies and public health services. Each opens on the publisher's own site."
      />

      <Card>
        {books.isLoading && <Loading />}
        <ErrorText error={books.error} />
        <ul className="divide-y divide-line">
          {books.data?.handbooks.map((b) => (
            <li key={b.url} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3 first:pt-0 last:pb-0">
              <div className="min-w-0">
                <a href={b.url} target="_blank" rel="noopener noreferrer" className="text-sm font-semibold text-neutral-900 hover:text-brand-strong">
                  {b.title}
                </a>
                <div className="text-xs text-neutral-500">{b.publisher}</div>
              </div>
              <Badge>{b.kind}</Badge>
            </li>
          ))}
        </ul>
        <p className="mt-4 text-xs text-neutral-500">
          These are general guides. The instructions from your own surgeon and physical therapist come first.
        </p>
      </Card>

      {sources.length > 0 && (
        <Card title="What ArcTrac's own answers draw on">
          <p className="mb-3 text-sm text-neutral-600">
            Recommendations and the assistant quote only from these rehabilitation protocols and studies.
          </p>
          <ul className="divide-y divide-line">
            {sources.map((s) => (
              <li key={s.source_id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 text-sm first:pt-0 last:pb-0">
                <span className="min-w-0">
                  {s.title}
                  {s.year ? ` (${s.year})` : ''}
                </span>
                {evidence(s.evidence_level) && <Badge>{evidence(s.evidence_level)}</Badge>}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  )
}

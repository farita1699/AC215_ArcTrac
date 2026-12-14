import { useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from '../api/client'
import type { NewsItem } from '../api/types'
import { fmtDate, fmtDay } from '../components/format'
import { Badge, Card, ErrorText, Loading, PageHeader } from '../components/ui'

const POLL_MS = 4000
const MAX_LOOKS = 30 // how often to look again after the server started a refresh (two minutes)

function Article({ item, topic }: { item: NewsItem; topic?: string }) {
  const [open, setOpen] = useState(false)
  return (
    <li className="py-4 first:pt-0 last:pb-0">
      <a href={item.url} target="_blank" rel="noopener noreferrer" className="text-[1.05rem] font-semibold leading-snug text-ink no-underline hover:text-brand-strong hover:underline">
        {item.title}
      </a>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 font-ui text-[0.78rem] text-neutral-500">
        {item.journal && <span>{item.journal}</span>}
        {item.published_on && <span>{fmtDay(item.published_on)}</span>}
        {topic && <Badge>{topic}</Badge>}
        {item.open_access && <Badge tone="ok">Free to read</Badge>}
      </div>
      {item.authors && <p className="mt-1 truncate text-xs text-neutral-500">{item.authors}</p>}
      {item.abstract && (
        <>
          <p className={`mt-2 max-w-4xl text-[0.95rem] leading-relaxed text-neutral-700 ${open ? '' : 'line-clamp-3'}`}>{item.abstract}</p>
          <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="mt-1 text-[0.8rem] font-semibold text-brand-strong hover:underline">
            {open ? 'Show less' : 'Show the whole summary'}
          </button>
        </>
      )}
    </li>
  )
}

export default function News() {
  const [topic, setTopic] = useState<string | undefined>()
  // The server fetches new articles in the background and says so once
  // ("refreshing"). From then on, look again every few seconds until its
  // "last checked" time moves, or the looks run out.
  const looks = useRef({ left: 0, since: null as string | null })
  const news = useQuery({
    queryKey: ['news', topic ?? 'all'],
    queryFn: async () => {
      const data = await api.news(topic)
      const state = looks.current
      if (data.refreshing) looks.current = { left: MAX_LOOKS, since: data.refreshed_at }
      else if (state.left > 0) state.left = data.refreshed_at !== state.since ? 0 : state.left - 1
      return { ...data, looking: looks.current.left > 0 }
    },
    refetchInterval: (query) => (query.state.data?.looking ? POLL_MS : false),
    placeholderData: (previous) => previous, // keep the list while another topic loads
  })

  const labels = new Map((news.data?.topics ?? []).map((t) => [t.key, t.label]))
  const waiting = !!news.data?.looking && news.data.items.length === 0

  return (
    <div className="space-y-5">
      <PageHeader
        title="Recovery technology"
        subtitle="Recent research on technology for shoulder rehabilitation: remote therapy, motion tracking, wearable sensors, virtual reality and robotics."
      />

      <div className="flex flex-wrap gap-2" role="group" aria-label="Topic">
        {[{ key: undefined, label: 'All topics' }, ...(news.data?.topics ?? [])].map((t) => (
          <button
            key={t.key ?? 'all'}
            type="button"
            aria-pressed={topic === t.key}
            onClick={() => setTopic(t.key)}
            className={`rounded-full border px-3 py-1 text-[0.82rem] font-medium transition-colors ${
              topic === t.key ? 'border-brand bg-brand text-white' : 'border-neutral-300 bg-surface text-neutral-700 hover:border-neutral-400 hover:bg-neutral-50'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <Card>
        {news.isLoading && <Loading />}
        <ErrorText error={news.error} />
        {news.data && news.data.items.length === 0 && (
          <p className="text-sm text-neutral-500" role="status">
            {waiting ? 'Fetching the latest articles…' : 'No articles to show for this topic yet.'}
          </p>
        )}
        {news.data && news.data.items.length > 0 && (
          <ul className="divide-y divide-line">
            {news.data.items.map((item) => (
              <Article key={item.id} item={item} topic={topic ? undefined : labels.get(item.topic)} />
            ))}
          </ul>
        )}
      </Card>

      <p className="text-xs text-neutral-500">
        Articles come from Europe PMC, a public index of biomedical research
        {news.data?.refreshed_at ? `, last checked ${fmtDate(news.data.refreshed_at)}` : ''}. They are studies, not advice
        for your own recovery: ask your physical therapist before trying anything you read here.
      </p>
    </div>
  )
}

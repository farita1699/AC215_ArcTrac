import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../api/client'
import type { ChatMessage } from '../api/types'
import { LogoMark } from '../components/Logo'
import { Button, ErrorText, Loading, PageHeader } from '../components/ui'

const MAX_CHARS = 2000
const SUGGESTIONS = [
  'When can I start strengthening exercises?',
  'How long is the sling usually worn after surgery?',
  'Is stiffness in the morning normal at this stage?',
  'What do my latest sessions say about my progress?',
]

const quotedSources = (m: ChatMessage) => m.meta.model_version?.startsWith('chat-extract') ?? false

// A cloud service that failed while the answer was made, in the patient's words.
const SERVICE_NAMES: Record<string, string> = {
  llm: 'the AI assistant',
  literature_search: 'the search of the rehabilitation sources',
  reranking: 'the ranking of sources',
}
const limitedBy = (m: ChatMessage) =>
  (m.meta.service_issues ?? []).map((i) => SERVICE_NAMES[i.service] ?? i.service.replace(/_/g, ' '))

function Avatar() {
  return (
    <span aria-hidden="true" className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white ring-1 ring-line">
      <LogoMark size={20} />
    </span>
  )
}

function Bubble({ m }: { m: ChatMessage }) {
  if (m.role === 'user') {
    return (
      <li className="flex justify-end">
        <div className="max-w-[85%] whitespace-pre-line rounded-2xl rounded-br-md bg-frame px-4 py-2.5 leading-relaxed text-white shadow-sm">
          <span className="sr-only">You: </span>
          {m.content}
        </div>
      </li>
    )
  }
  return (
    <li className="flex items-start justify-start gap-2.5">
      <Avatar />
      <div
        className={`max-w-[85%] rounded-2xl rounded-tl-md border px-4 py-3 leading-relaxed shadow-sm ${
          m.escalate ? 'border-red-300 bg-red-50' : 'border-line bg-white'
        }`}
      >
        <span className="sr-only">Assistant: </span>
        {m.escalate && <p className="mb-1 font-semibold text-red-800">Please contact your care team</p>}
        <p className="whitespace-pre-line">{m.content}</p>
        {m.citations.length > 0 && (
          <div className="mt-3 border-t border-line pt-2.5 text-[0.85rem] text-neutral-600">
            <div className="font-ui text-[0.68rem] font-semibold uppercase tracking-[0.06em] text-neutral-500">Sources</div>
            <ul className="mt-1 space-y-0.5 italic">
              {m.citations.map((c) => (
                <li key={c.id}>
                  [{c.id}] {c.title}
                  {c.section ? `, ${c.section}` : ''}
                </li>
              ))}
            </ul>
          </div>
        )}
        {limitedBy(m).length > 0 ? (
          <p className="mt-2 font-ui text-[0.75rem] text-amber-800">
            Not available for this answer: {limitedBy(m).join(', ')}. Asking again later may give a fuller answer.
          </p>
        ) : (
          quotedSources(m) && m.citations.length > 0 && (
            <p className="mt-2 font-ui text-[0.75rem] text-neutral-500">These are passages quoted from the sources, not a written answer.</p>
          )
        )}
      </div>
    </li>
  )
}

export default function Chat() {
  const qc = useQueryClient()
  const [text, setText] = useState('')
  const [sending, setSending] = useState<string | null>(null) // the question on its way
  const history = useQuery({ queryKey: ['chat'], queryFn: api.chatMessages })
  const end = useRef<HTMLDivElement>(null)

  const send = useMutation({
    mutationFn: (content: string) => api.sendChat(content),
    onMutate: (content) => setSending(content),
    onSuccess: (reply) => {
      qc.setQueryData<ChatMessage[]>(['chat'], (old) => [...(old ?? []), reply.user, reply.assistant])
      setText('')
    },
    onSettled: () => setSending(null), // after a failure the question is still in the box
  })
  const clear = useMutation({
    mutationFn: api.clearChat,
    onSuccess: () => qc.setQueryData<ChatMessage[]>(['chat'], []),
  })

  const messages = history.data ?? []
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' })
  }, [messages.length, sending])

  const ask = (question: string) => {
    const content = question.trim()
    if (!content || send.isPending) return
    send.mutate(content)
  }
  const submit = (e: FormEvent) => {
    e.preventDefault()
    ask(text)
  }
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      ask(text)
    }
  }

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <PageHeader
        title="Ask the assistant"
        subtitle="Answers are drawn from ArcTrac's rehabilitation sources and your own numbers, with the sources listed. The assistant cannot diagnose, and your targets stay with your physical therapist."
      />

      <div className="flex h-[calc(100vh-16rem)] min-h-[24rem] flex-col overflow-hidden rounded-2xl border border-line bg-neutral-50 shadow-card">
        <div className="flex items-center justify-between gap-3 border-b border-line bg-white px-4 py-2.5">
          <div className="flex items-center gap-2.5">
            <Avatar />
            <div>
              <div className="text-[1.02rem] font-semibold leading-tight text-ink">ArcTrac assistant</div>
              <div className="font-ui text-[0.72rem] text-neutral-500">Answers from the rehabilitation sources, with citations</div>
            </div>
          </div>
          {messages.length > 0 && (
            <Button
              variant="quiet"
              disabled={clear.isPending || send.isPending}
              onClick={() => window.confirm('Delete this whole conversation?') && clear.mutate()}
            >
              Clear conversation
            </Button>
          )}
        </div>
        <div className="flex-1 overflow-y-auto p-4 sm:p-5" aria-live="polite">
          {history.isLoading && <Loading />}
          {history.isError && <ErrorText error={history.error} />}
          {history.data && messages.length === 0 && !sending && (
            <div className="mx-auto max-w-md py-6 text-center">
              <p className="text-[1.3rem] font-semibold text-ink">What would you like to know?</p>
              <p className="mt-1 text-neutral-600">Ask about your recovery, an exercise, or what your numbers mean. For example:</p>
              <div className="mt-4 flex flex-col gap-2">
                {SUGGESTIONS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => ask(q)}
                    className="rounded-xl border border-line bg-white px-4 py-2.5 text-left font-sans text-[0.98rem] text-neutral-800 shadow-sm transition-colors hover:border-brand hover:bg-brand-soft"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          )}
          <ul className="space-y-4">
            {messages.map((m) => (
              <Bubble key={m.id} m={m} />
            ))}
            {sending && (
              <>
                <li className="flex justify-end">
                  <div className="max-w-[85%] whitespace-pre-line rounded-2xl rounded-br-md bg-frame px-4 py-2.5 leading-relaxed text-white opacity-80">
                    {sending}
                  </div>
                </li>
                <li className="flex items-start justify-start gap-2.5">
                  <Avatar />
                  <div className="rounded-2xl rounded-tl-md border border-line bg-white px-4 py-2.5 italic text-neutral-500 shadow-sm" role="status">
                    Looking through the sources…
                  </div>
                </li>
              </>
            )}
          </ul>
          <div ref={end} />
        </div>

        <form onSubmit={submit} className="border-t border-line bg-white p-3">
          {send.isError && <div className="mb-2"><ErrorText error={send.error} /></div>}
          <div className="flex items-end gap-2">
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={onKey}
              rows={2}
              maxLength={MAX_CHARS}
              placeholder="Type your question"
              aria-label="Your question"
              className="min-h-[2.75rem] flex-1 resize-none rounded-xl border border-neutral-300 px-3.5 py-2.5 font-sans text-base"
            />
            <Button type="submit" disabled={!text.trim() || send.isPending}>
              {send.isPending ? 'Sending…' : 'Send'}
            </Button>
          </div>
          <p className="mt-1.5 font-ui text-[0.72rem] text-neutral-500">
            Enter sends, Shift+Enter starts a new line. In an emergency, call your local emergency number.
          </p>
        </form>
      </div>
    </div>
  )
}

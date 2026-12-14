import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type Ref } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../api/client'
import type { ChatMessage } from '../api/types'
import Icon from '../components/Icon'
import { LogoMark } from '../components/Logo'
import { Button, ConfirmDialog, ErrorText, Loading } from '../components/ui'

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
        className={`max-w-[85%] rounded-2xl rounded-tl-sm border px-4 py-3 leading-relaxed ${
          m.escalate ? 'border-red-300 bg-red-50' : 'border-line bg-white'
        }`}
      >
        <span className="sr-only">Assistant: </span>
        {m.escalate && <p className="mb-1 font-semibold text-red-800">Please contact your care team</p>}
        <p className="whitespace-pre-line">{m.content}</p>
        {m.citations.length > 0 && (
          <div className="mt-3 border-t border-line pt-2.5 text-[0.85rem] text-neutral-600">
            <div className="eyebrow">Sources</div>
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

/** The conversation with the assistant: its header, the messages and the question box.
 *  It fills the panel it is put in; `onClose` adds a button to put the panel away. */
export default function Conversation({ onClose, inputRef }: { onClose?: () => void; inputRef?: Ref<HTMLTextAreaElement> }) {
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

  /** Whether the question "delete the conversation?" is open. */
  const [asking, setAsking] = useState(false)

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
    <div className="flex h-full min-h-0 flex-col bg-neutral-50 text-[0.97rem]">
      <div className="flex items-center justify-between gap-3 border-b border-line bg-white px-4 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <Avatar />
          <div className="min-w-0">
            <h2 className="text-[1.1rem] font-semibold leading-tight text-ink">ArcTrac assistant</h2>
            <div className="truncate font-ui text-[0.72rem] text-neutral-500">Answers with their sources</div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {messages.length > 0 && (
            <Button
              variant="quiet"
              className="px-2.5 py-1.5"
              disabled={clear.isPending || send.isPending}
              onClick={() => setAsking(true)}
            >
              Clear conversation
            </Button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close the assistant"
              className="rounded-lg p-2 text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-ink"
            >
              <Icon name="close" size={18} />
            </button>
          )}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-4" aria-live="polite">
        {history.isLoading && <Loading />}
        {history.isError && <ErrorText error={history.error} />}
        {history.data && messages.length === 0 && !sending && (
          <div className="px-1 py-4">
            <p className="text-[1.3rem] leading-snug text-ink">What would you like to know?</p>
            <p className="mt-1.5 text-[0.92rem] leading-relaxed text-neutral-600">
              Ask about your recovery, an exercise, or what your numbers mean. The assistant cannot diagnose, and your targets stay with
              your physical therapist. For example:
            </p>
            <div className="mt-4 flex flex-col gap-2">
              {SUGGESTIONS.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => ask(q)}
                  className="rounded-xl border border-line bg-white px-3.5 py-2.5 text-left font-sans text-[0.93rem] text-neutral-800 transition-colors hover:border-frame/30 hover:bg-neutral-50"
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
            ref={inputRef}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKey}
            rows={2}
            maxLength={MAX_CHARS}
            placeholder="Type your question"
            aria-label="Your question"
            className="min-h-[2.75rem] flex-1 resize-none rounded-xl border border-neutral-300 px-3.5 py-2.5 font-sans text-[0.97rem]"
          />
          <Button type="submit" disabled={!text.trim() || send.isPending}>
            {send.isPending ? 'Sending…' : 'Send'}
          </Button>
        </div>
        <p className="mt-1.5 font-ui text-[0.7rem] text-neutral-500">
          Enter sends, Shift+Enter starts a new line. In an emergency, call your local emergency number.
        </p>
      </form>
      {asking && (
        <ConfirmDialog
          title="Delete this whole conversation?"
          confirmLabel="Delete conversation"
          cancelLabel="Keep it"
          onCancel={() => setAsking(false)}
          onConfirm={() => {
            setAsking(false)
            clear.mutate()
          }}
        >
          Your questions and the assistant's answers are deleted for good.
        </ConfirmDialog>
      )}
    </div>
  )
}

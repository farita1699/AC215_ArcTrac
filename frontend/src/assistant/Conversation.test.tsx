import { screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ApiError, api } from '../api/client'
import type { ChatMessage, ChatReply } from '../api/types'
import { makeMessage } from '../test/fixtures'
import { renderApp } from '../test/render'
import Conversation from './Conversation'

const QUESTION = 'When can I start strengthening exercises?'

const replyTo = (content: string, assistant: Partial<ChatMessage> = {}): ChatReply => ({
  user: makeMessage({ id: 11, role: 'user', content }),
  assistant: makeMessage({ id: 12, ...assistant }),
})

function show(history: ChatMessage[] = []) {
  vi.spyOn(api, 'chatMessages').mockResolvedValue(history)
  return renderApp(<Conversation />)
}

const box = () => screen.getByRole('textbox', { name: 'Your question' })
/** The speech bubbles in order, as the text a screen reader gets. (Sources are a list inside a bubble.) */
const bubbles = () => Array.from(document.querySelectorAll('[aria-live="polite"] > ul > li'), (item) => item.textContent)

describe('an empty conversation', () => {
  it('offers example questions', async () => {
    show()
    expect(await screen.findByText('What would you like to know?')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: QUESTION })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'What do my latest sessions say about my progress?' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Clear conversation' })).not.toBeInTheDocument()
  })

  it('cannot send until something is typed', async () => {
    const { user } = show()
    await screen.findByText('What would you like to know?')
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()
    await user.type(box(), '   ')
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()
    await user.type(box(), 'Hello')
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled()
  })
})

describe('asking a question', () => {
  it('sends a suggestion when it is clicked, and shows the reply with its sources', async () => {
    let answer!: (reply: ChatReply) => void
    const sendChat = vi.spyOn(api, 'sendChat').mockReturnValue(new Promise((resolve) => { answer = resolve }))
    const { user } = show()
    await user.click(await screen.findByRole('button', { name: QUESTION }))

    // On its way: the question is shown at once, with a note that the answer is coming.
    expect(sendChat).toHaveBeenCalledWith(QUESTION)
    expect(screen.getByText(QUESTION)).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Looking through the sources…')
    expect(screen.queryByText('What would you like to know?')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sending…' })).toBeDisabled()

    answer(
      replyTo(QUESTION, {
        content: 'Strengthening usually starts around week 12.',
        citations: [
          { id: 1, source_id: 'aaos-2019', title: 'AAOS rotator cuff guideline', section: 'Phase 3' },
          { id: 2, source_id: 'moon-2015', title: 'MOON shoulder protocol', section: null },
        ],
      }),
    )
    expect(await screen.findByText('Strengthening usually starts around week 12.')).toBeInTheDocument()
    expect(screen.getByText('[1] AAOS rotator cuff guideline, Phase 3')).toBeInTheDocument()
    expect(screen.getByText('[2] MOON shoulder protocol')).toBeInTheDocument()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(bubbles()[0]).toBe(`You: ${QUESTION}`)
    expect(bubbles()[1]).toMatch(/^Assistant: Strengthening usually starts around week 12\./)
  })

  it('sends a typed question with the Send button and empties the box', async () => {
    const sendChat = vi.spyOn(api, 'sendChat').mockResolvedValue(replyTo('Is some stiffness normal?'))
    const { user } = show()
    await screen.findByText('What would you like to know?')
    await user.type(box(), '  Is some stiffness normal?  ')
    await user.click(screen.getByRole('button', { name: 'Send' }))

    expect(sendChat).toHaveBeenCalledWith('Is some stiffness normal?')
    expect(await screen.findByText('Strengthening usually starts around week 12.')).toBeInTheDocument()
    expect(box()).toHaveValue('')
  })

  it('sends on Enter and starts a new line on Shift+Enter', async () => {
    const sendChat = vi.spyOn(api, 'sendChat').mockResolvedValue(replyTo('two\nlines'))
    const { user } = show()
    await screen.findByText('What would you like to know?')
    await user.type(box(), 'two{Shift>}{Enter}{/Shift}lines')
    expect(sendChat).not.toHaveBeenCalled()
    expect(box()).toHaveValue('two\nlines')

    await user.keyboard('{Enter}')
    expect(sendChat).toHaveBeenCalledTimes(1)
    expect(sendChat).toHaveBeenCalledWith('two\nlines')
  })

  it('does not send an empty question on Enter', async () => {
    const sendChat = vi.spyOn(api, 'sendChat')
    const { user } = show()
    await screen.findByText('What would you like to know?')
    await user.type(box(), '  {Enter}')
    expect(sendChat).not.toHaveBeenCalled()
  })

  it('keeps the question in the box and shows the error when sending fails', async () => {
    vi.spyOn(api, 'sendChat').mockRejectedValue(new ApiError(503, 'The assistant is not available right now'))
    const { user } = show()
    await screen.findByText('What would you like to know?')
    await user.type(box(), 'Is some stiffness normal?')
    await user.click(screen.getByRole('button', { name: 'Send' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('The assistant is not available right now')
    expect(box()).toHaveValue('Is some stiffness normal?')
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled()
    // Nothing was added to the conversation, so the examples are back.
    expect(screen.getByText('What would you like to know?')).toBeInTheDocument()
  })
})

describe('answers', () => {
  it('stands out when it tells the patient to contact the care team', async () => {
    vi.spyOn(api, 'sendChat').mockResolvedValue(
      replyTo(QUESTION, { content: 'Sudden swelling needs to be looked at today.', escalate: true }),
    )
    const { user } = show()
    await user.click(await screen.findByRole('button', { name: QUESTION }))

    expect(await screen.findByText('Please contact your care team')).toBeInTheDocument()
    expect(bubbles()[1]).toBe('Assistant: Please contact your care teamSudden swelling needs to be looked at today.')
  })

  it('carries no such heading when there is nothing to escalate', async () => {
    show([makeMessage()])
    expect(await screen.findByText('Strengthening usually starts around week 12.')).toBeInTheDocument()
    expect(screen.queryByText('Please contact your care team')).not.toBeInTheDocument()
    expect(screen.queryByText('Sources')).not.toBeInTheDocument()
  })

  it('says which services were not available for an answer', async () => {
    show([
      makeMessage({
        meta: {
          service_issues: [
            { service: 'llm', detail: 'timeout' },
            { service: 'literature_search', detail: 'timeout' },
            { service: 'vector_store', detail: 'down' },
          ],
        },
      }),
    ])
    expect(
      await screen.findByText(
        'Not available for this answer: the AI assistant, the search of the rehabilitation sources, vector store. Asking again later may give a fuller answer.',
      ),
    ).toBeInTheDocument()
  })

  it('says when an answer is passages quoted from the sources', async () => {
    show([
      makeMessage({
        meta: { model_version: 'chat-extract-v1' },
        citations: [{ id: 1, source_id: 'aaos-2019', title: 'AAOS rotator cuff guideline', section: null }],
      }),
    ])
    expect(await screen.findByText('These are passages quoted from the sources, not a written answer.')).toBeInTheDocument()
  })

  it('says nothing of the kind for a written answer', async () => {
    show([
      makeMessage({
        meta: { model_version: 'gemini-2.5-flash' },
        citations: [{ id: 1, source_id: 'aaos-2019', title: 'AAOS rotator cuff guideline', section: null }],
      }),
    ])
    expect(await screen.findByText('[1] AAOS rotator cuff guideline')).toBeInTheDocument()
    expect(screen.queryByText(/passages quoted from the sources/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Not available for this answer/)).not.toBeInTheDocument()
  })
})

describe('an earlier conversation', () => {
  const history = [
    makeMessage({ id: 1, role: 'user', content: 'How long is the sling worn?' }),
    makeMessage({ id: 2, content: 'Usually four to six weeks.' }),
  ]

  it('is shown in order instead of the examples', async () => {
    show(history)
    expect(await screen.findByText('Usually four to six weeks.')).toBeInTheDocument()
    expect(bubbles()).toEqual(['You: How long is the sling worn?', 'Assistant: Usually four to six weeks.'])
    expect(screen.queryByText('What would you like to know?')).not.toBeInTheDocument()
  })

  it('scrolls to the newest message', async () => {
    const scrollIntoView = vi.mocked(Element.prototype.scrollIntoView)
    scrollIntoView.mockClear()
    show(history)
    await screen.findByText('Usually four to six weeks.')
    expect(scrollIntoView).toHaveBeenLastCalledWith({ block: 'end' })
  })

  it('is deleted after the patient confirms', async () => {
    const clearChat = vi.spyOn(api, 'clearChat').mockResolvedValue(undefined)
    const { user } = show(history)
    await user.click(await screen.findByRole('button', { name: 'Clear conversation' }))

    const question = screen.getByRole('alertdialog', { name: 'Delete this whole conversation?' })
    expect(clearChat).not.toHaveBeenCalled()
    await user.click(within(question).getByRole('button', { name: 'Delete conversation' }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(clearChat).toHaveBeenCalledTimes(1)
    expect(await screen.findByText('What would you like to know?')).toBeInTheDocument()
    expect(screen.queryByText('Usually four to six weeks.')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Clear conversation' })).not.toBeInTheDocument()
  })

  it('is kept when the patient does not confirm', async () => {
    const clearChat = vi.spyOn(api, 'clearChat')
    const { user } = show(history)
    await user.click(await screen.findByRole('button', { name: 'Clear conversation' }))
    await user.click(screen.getByRole('button', { name: 'Keep it' }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(clearChat).not.toHaveBeenCalled()
    expect(screen.getByText('Usually four to six weeks.')).toBeInTheDocument()
  })

  it('grows with each new question and answer', async () => {
    vi.spyOn(api, 'sendChat').mockResolvedValue(replyTo('And after that?', { content: 'Then active motion begins.' }))
    const { user } = show(history)
    await screen.findByText('Usually four to six weeks.')
    await user.type(box(), 'And after that?{Enter}')
    expect(await screen.findByText('Then active motion begins.')).toBeInTheDocument()
    expect(bubbles()).toEqual([
      'You: How long is the sling worn?',
      'Assistant: Usually four to six weeks.',
      'You: And after that?',
      'Assistant: Then active motion begins.',
    ])
  })
})

describe('loading', () => {
  it('says so while the conversation is being fetched', () => {
    vi.spyOn(api, 'chatMessages').mockReturnValue(new Promise(() => {}))
    renderApp(<Conversation />)
    expect(screen.getByRole('status')).toHaveTextContent('Loading…')
    expect(screen.queryByText('What would you like to know?')).not.toBeInTheDocument()
  })

  it('shows why the conversation could not be fetched', async () => {
    vi.spyOn(api, 'chatMessages').mockRejectedValue(new ApiError(500, 'Server error'))
    renderApp(<Conversation />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Server error')
  })
})

describe('in the panel', () => {
  it('has a close button only when it is given one', async () => {
    vi.spyOn(api, 'chatMessages').mockResolvedValue([])
    const onClose = vi.fn()
    const { user } = renderApp(<Conversation onClose={onClose} />)
    await user.click(await screen.findByRole('button', { name: 'Close the assistant' }))
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('has no close button on its own', async () => {
    show()
    await screen.findByText('What would you like to know?')
    expect(screen.queryByRole('button', { name: 'Close the assistant' })).not.toBeInTheDocument()
  })
})

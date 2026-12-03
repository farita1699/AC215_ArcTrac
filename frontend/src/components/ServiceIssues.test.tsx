import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { ServiceIssue } from '../api/types'
import { ServiceIssueBanner, ServiceIssueDialog } from './ServiceIssues'

const issues: ServiceIssue[] = [
  { service: 'llm', detail: 'Gemini timed out after 30 s' },
  { service: 'literature_search', detail: '' },
]

describe('ServiceIssueDialog', () => {
  it('is an alert dialog that names itself and explains what happened', () => {
    render(<ServiceIssueDialog issues={issues} onClose={() => {}} />)
    const dialog = screen.getByRole('alertdialog', { name: 'Some services were unavailable' })
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(dialog).toHaveAccessibleDescription(/a simpler fallback was used/)
    expect(within(dialog).getByText(/Your measurements and safety checks are not affected/)).toBeInTheDocument()
  })

  it('says for each service what it means for the recommendation', () => {
    render(<ServiceIssueDialog issues={[...issues, { service: 'reranking', detail: 'quota' }]} onClose={() => {}} />)
    const [llm, search, ranking] = screen.getAllByRole('listitem')
    expect(llm).toHaveTextContent('AI assistant (Gemini) unavailable')
    expect(llm).toHaveTextContent('Your recommendation is a basic summary of your measurements.')
    expect(search).toHaveTextContent('Research search unavailable')
    expect(search).toHaveTextContent('No research sources could be looked up for this recommendation.')
    expect(ranking).toHaveTextContent('Source ranking unavailable')
    expect(ranking).toHaveTextContent('Research sources were used in search order')
  })

  it('adds the technical detail only when there is one', () => {
    render(<ServiceIssueDialog issues={issues} onClose={() => {}} />)
    const [llm, search] = screen.getAllByRole('listitem')
    expect(llm).toHaveTextContent('Details: Gemini timed out after 30 s')
    expect(search).not.toHaveTextContent('Details')
  })

  it('names a service it does not know by its key', () => {
    render(<ServiceIssueDialog issues={[{ service: 'vector_store', detail: 'down' }]} onClose={() => {}} />)
    const row = screen.getByRole('listitem')
    expect(row).toHaveTextContent('vector store unavailable')
    expect(row).toHaveTextContent('This part of the analysis was skipped.')
  })

  it('puts the keyboard focus on its button when it opens', () => {
    render(<ServiceIssueDialog issues={issues} onClose={() => {}} />)
    expect(screen.getByRole('button', { name: 'OK, I understand' })).toHaveFocus()
  })

  it('closes on its button', async () => {
    const onClose = vi.fn()
    render(<ServiceIssueDialog issues={issues} onClose={onClose} />)
    await userEvent.click(screen.getByRole('button', { name: 'OK, I understand' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('closes on Escape, and on no other key', async () => {
    const onClose = vi.fn()
    render(<ServiceIssueDialog issues={issues} onClose={onClose} />)
    await userEvent.keyboard('a')
    expect(onClose).not.toHaveBeenCalled()
    await userEvent.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('closes on a click beside it, not on a click inside it', async () => {
    const onClose = vi.fn()
    render(<ServiceIssueDialog issues={issues} onClose={onClose} />)
    const dialog = screen.getByRole('alertdialog')
    await userEvent.click(within(dialog).getByText('Some services were unavailable'))
    expect(onClose).not.toHaveBeenCalled()
    await userEvent.click(dialog.parentElement as HTMLElement)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('stops listening for Escape once it is gone', async () => {
    const onClose = vi.fn()
    const { unmount } = render(<ServiceIssueDialog issues={issues} onClose={onClose} />)
    unmount()
    await userEvent.keyboard('{Escape}')
    expect(onClose).not.toHaveBeenCalled()
  })
})

describe('ServiceIssueBanner', () => {
  it('names the services that were unavailable', () => {
    render(<ServiceIssueBanner issues={issues} onDetails={() => {}} />)
    expect(screen.getByRole('status')).toHaveTextContent(
      'Made with limited services: AI assistant (Gemini) unavailable · Research search unavailable.',
    )
  })

  it('opens the details', async () => {
    const onDetails = vi.fn()
    render(<ServiceIssueBanner issues={issues} onDetails={onDetails} />)
    await userEvent.click(screen.getByRole('button', { name: 'Details' }))
    expect(onDetails).toHaveBeenCalledTimes(1)
  })
})

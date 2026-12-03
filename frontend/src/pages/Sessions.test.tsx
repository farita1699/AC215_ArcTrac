import { screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ApiError, api } from '../api/client'
import type { SessionSummary } from '../api/types'
import { fmtDate } from '../components/format'
import { makeSummary } from '../test/fixtures'
import { renderApp } from '../test/render'
import Sessions from './Sessions'

// In the order the server sends them, which is not any of the sort orders.
const sessions: SessionSummary[] = [
  makeSummary({ id: 1, exercise: 'flexion', recorded_at: '2026-12-01T14:30:00Z', recovery_score: 82 }),
  makeSummary({
    id: 2,
    exercise: 'abduction',
    status: 'needs_retake',
    recorded_at: null,
    created_at: '2026-11-28T10:00:00Z',
    recovery_score: null,
  }),
  makeSummary({
    id: 3,
    exercise: 'scaption',
    recorded_at: '2026-11-30T09:15:00Z',
    recorded_at_source: 'metadata',
    recovery_score: 64.4,
    escalated: true,
  }),
]

function show(list: SessionSummary[] = sessions) {
  const load = vi.spyOn(api, 'sessions').mockResolvedValue(list)
  return { ...renderApp(<Sessions />), load }
}

/** The table's body rows, once they are there. */
const rows = async () => (await screen.findAllByRole('row')).slice(1)
/** The exercise of each row, top to bottom. */
const order = async () => (await rows()).map((row) => within(row).getAllByRole('cell')[1].textContent)
const column = (name: RegExp) => screen.getByRole('columnheader', { name })
const sortBy = (name: RegExp) => within(column(name)).getByRole('button')

describe('the list', () => {
  it('shows each session with its time, exercise, status and score', async () => {
    show()
    const [first, second, third] = await rows()

    expect(within(first).getByRole('link', { name: fmtDate('2026-12-01T14:30:00Z') })).toHaveAttribute('href', '/sessions/1')
    expect(within(first).getAllByRole('cell').map((c) => c.textContent).slice(1, 4)).toEqual(['Flexion', 'Complete', '82'])

    expect(within(second).getAllByRole('cell')[1]).toHaveTextContent('Scaption')
    expect(within(second).getAllByRole('cell')[3]).toHaveTextContent(/^64$/)

    // No recording time: the upload time stands in. No score: a dash.
    expect(within(third).getByRole('link', { name: fmtDate('2026-11-28T10:00:00Z') })).toHaveAttribute('href', '/sessions/2')
    expect(within(third).getByText('Retake needed')).toBeInTheDocument()
    expect(within(third).getAllByRole('cell')[3]).toHaveTextContent('–')
  })

  it('marks a session that said to contact the physical therapist', async () => {
    show()
    const [first, second] = await rows()
    expect(within(second).getByText('Contact PT')).toBeInTheDocument()
    expect(within(first).queryByText('Contact PT')).not.toBeInTheDocument()
  })

  it('marks a time that was read from the video file', async () => {
    show()
    const [first, second] = await rows()
    expect(within(second).getByTitle('Recording time read from the video file')).toHaveTextContent('rec')
    expect(within(first).queryByText('rec')).not.toBeInTheDocument()
  })

  it('says so when there are no sessions', async () => {
    show([])
    expect(await screen.findByText('No sessions recorded yet.')).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  it('says it is loading, and leads to recording', () => {
    vi.spyOn(api, 'sessions').mockReturnValue(new Promise(() => {}))
    renderApp(<Sessions />)
    expect(screen.getByRole('status')).toHaveTextContent('Loading…')
    expect(screen.getByRole('link', { name: 'Record an exercise' })).toHaveAttribute('href', '/record')
  })
})

describe('sorting', () => {
  it('starts with the newest session first', async () => {
    show()
    expect(await order()).toEqual(['Flexion', 'Scaption', 'Abduction'])
    expect(column(/^When/)).toHaveAttribute('aria-sort', 'descending')
    expect(column(/^Exercise/)).not.toHaveAttribute('aria-sort')
  })

  it('turns the order around when the same column is chosen again', async () => {
    const { user } = show()
    await rows()
    await user.click(sortBy(/^When/))
    expect(await order()).toEqual(['Abduction', 'Scaption', 'Flexion'])
    expect(column(/^When/)).toHaveAttribute('aria-sort', 'ascending')
  })

  it('sorts by exercise from A to Z, then Z to A', async () => {
    const { user } = show()
    await rows()
    await user.click(sortBy(/^Exercise/))
    expect(await order()).toEqual(['Abduction', 'Flexion', 'Scaption'])
    expect(column(/^Exercise/)).toHaveAttribute('aria-sort', 'ascending')
    expect(column(/^When/)).not.toHaveAttribute('aria-sort')

    await user.click(sortBy(/^Exercise/))
    expect(await order()).toEqual(['Scaption', 'Flexion', 'Abduction'])
    expect(column(/^Exercise/)).toHaveAttribute('aria-sort', 'descending')
  })

  it('sorts by score with the best first and sessions without a score last', async () => {
    const { user } = show()
    await rows()
    await user.click(sortBy(/^Score/))
    expect(await order()).toEqual(['Flexion', 'Scaption', 'Abduction'])
    await user.click(sortBy(/^Score/))
    expect(await order()).toEqual(['Abduction', 'Scaption', 'Flexion'])
  })

  it('sorts by status', async () => {
    const { user } = show()
    await rows()
    await user.click(sortBy(/^Status/))
    // "complete" before "needs_retake"
    expect((await order())[2]).toBe('Abduction')
    await user.click(sortBy(/^Status/))
    expect((await order())[0]).toBe('Abduction')
  })
})

describe('deleting', () => {
  const deleteButton = () => screen.findByRole('button', { name: `Delete session of ${fmtDate('2026-12-01T14:30:00Z')}` })

  it('asks first, then deletes the session and fetches the list again', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const remove = vi.spyOn(api, 'deleteSession').mockResolvedValue(undefined)
    const { user, load } = show()
    await user.click(await deleteButton())

    expect(confirm).toHaveBeenCalledWith('Delete this Flexion session? This also deletes its video and recommendation.')
    expect(remove).toHaveBeenCalledTimes(1)
    expect(remove.mock.calls[0][0]).toBe(1)
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2))
  })

  it('deletes nothing when the patient says no', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    const remove = vi.spyOn(api, 'deleteSession')
    const { user } = show()
    await user.click(await deleteButton())
    expect(remove).not.toHaveBeenCalled()
  })

  it('shows why a session could not be deleted', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    vi.spyOn(api, 'deleteSession').mockRejectedValue(new ApiError(409, 'This session is still being analysed'))
    const { user } = show()
    await user.click(await deleteButton())
    expect(await screen.findByRole('alert')).toHaveTextContent('This session is still being analysed')
    expect(await order()).toHaveLength(3)
  })
})

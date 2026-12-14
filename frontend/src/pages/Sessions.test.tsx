import { screen, within } from '@testing-library/react'
import { Route, Routes, useParams } from 'react-router-dom'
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

const Report = () => <p>The report of session {useParams().id}</p>

function show(list: SessionSummary[] = sessions) {
  const load = vi.spyOn(api, 'sessions').mockResolvedValue(list)
  const view = renderApp(
    <Routes>
      <Route path="/sessions" element={<Sessions />} />
      <Route path="/sessions/:id" element={<Report />} />
    </Routes>,
    { route: '/sessions' },
  )
  return { ...view, load }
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
    expect(within(second).getByTitle('Recording time read from the video file')).toHaveTextContent('from the file')
    expect(within(first).queryByText('from the file')).not.toBeInTheDocument()
  })

  it('says so when there are no sessions, and leads to the first recording', async () => {
    show([])
    expect(await screen.findByText('No sessions recorded yet.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Record your first exercise' })).toHaveAttribute('href', '/record')
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Exercise listed' })).not.toBeInTheDocument()
  })

  it('opens a session from anywhere on its row', async () => {
    const { user } = show()
    const [first] = await rows()
    await user.click(within(first).getByText('Flexion'))
    expect(await screen.findByText('The report of session 1')).toBeInTheDocument()
  })

  it('opens a session from its link without the row opening it a second time', async () => {
    const { user } = show()
    const [first] = await rows()
    await user.click(within(first).getByRole('link'))
    expect(await screen.findByText('The report of session 1')).toBeInTheDocument()
  })

  it('says it is loading, and leads to recording', () => {
    vi.spyOn(api, 'sessions').mockReturnValue(new Promise(() => {}))
    renderApp(<Sessions />)
    expect(screen.getByRole('status')).toHaveTextContent('Loading…')
    expect(screen.getByRole('link', { name: 'Record an exercise' })).toHaveAttribute('href', '/record')
  })
})

describe('choosing an exercise', () => {
  const filter = () => screen.getByRole('group', { name: 'Exercise listed' })

  it('counts the sessions and offers the exercises that have one', async () => {
    show()
    await rows()
    expect(screen.getByText('3 sessions')).toBeInTheDocument()
    expect(within(filter()).getAllByRole('button').map((b) => b.textContent)).toEqual(['All', 'Flexion', 'Abduction', 'Scaption'])
    expect(within(filter()).getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('lists only the sessions of the exercise that is chosen, and all of them again', async () => {
    const { user } = show()
    await rows()
    await user.click(within(filter()).getByRole('button', { name: 'Scaption' }))
    expect(await order()).toEqual(['Scaption'])
    expect(screen.getByText('1 of 3 sessions')).toBeInTheDocument()

    await user.click(within(filter()).getByRole('button', { name: 'All' }))
    expect(await order()).toHaveLength(3)
  })

  it('offers no choice when every session is of one exercise', async () => {
    show([sessions[0]])
    await rows()
    expect(screen.getByText('1 session')).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Exercise listed' })).not.toBeInTheDocument()
  })

  it('lists everything again when the last session of the chosen exercise is gone', async () => {
    const { user, load } = show()
    await rows()
    await user.click(within(filter()).getByRole('button', { name: 'Scaption' }))
    load.mockResolvedValue(sessions.filter((s) => s.exercise !== 'scaption'))
    vi.spyOn(api, 'deleteSession').mockResolvedValue(undefined)
    await user.click(screen.getByRole('button', { name: /^Delete session of/ }))
    await user.click(screen.getByRole('button', { name: 'Delete session' }))
    await vi.waitFor(async () => expect(await order()).toEqual(['Flexion', 'Abduction']))
    expect(screen.getByText('2 sessions')).toBeInTheDocument()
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
    const remove = vi.spyOn(api, 'deleteSession').mockResolvedValue(undefined)
    const { user, load } = show()
    await user.click(await deleteButton())

    const question = screen.getByRole('alertdialog', { name: 'Delete this Flexion session?' })
    expect(question).toHaveTextContent(`The recording of ${fmtDate('2026-12-01T14:30:00Z')}, its video and its recommendation are deleted for good.`)
    expect(remove).not.toHaveBeenCalled()
    expect(screen.getByRole('table')).toBeInTheDocument() // asking does not open the session

    await user.click(within(question).getByRole('button', { name: 'Delete session' }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(remove).toHaveBeenCalledTimes(1)
    expect(remove.mock.calls[0][0]).toBe(1)
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2))
  })

  it('deletes nothing when the patient says no', async () => {
    const remove = vi.spyOn(api, 'deleteSession')
    const { user } = show()
    await user.click(await deleteButton())
    await user.click(screen.getByRole('button', { name: 'Keep it' }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(remove).not.toHaveBeenCalled()
    expect(await order()).toHaveLength(3)
  })

  it('shows why a session could not be deleted', async () => {
    vi.spyOn(api, 'deleteSession').mockRejectedValue(new ApiError(409, 'This session is still being analysed'))
    const { user } = show()
    await user.click(await deleteButton())
    await user.click(screen.getByRole('button', { name: 'Delete session' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('This session is still being analysed')
    expect(await order()).toHaveLength(3)
  })
})

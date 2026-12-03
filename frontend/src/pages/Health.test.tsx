import { fireEvent, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ApiError, api } from '../api/client'
import type { HealthUpdate } from '../api/types'
import { fmtDate } from '../components/format'
import { makeUpdate } from '../test/fixtures'
import { renderApp } from '../test/render'
import Health from './Health'

function show(updates: HealthUpdate[] = []) {
  const load = vi.spyOn(api, 'healthUpdates').mockResolvedValue(updates)
  return { ...renderApp(<Health />), load }
}

const slider = () => screen.getByRole('slider')
const notes = () => screen.getByLabelText('Notes (optional)')
const card = (title: string) => screen.getByRole('heading', { name: title }).closest('section') as HTMLElement
// A range input is dragged, which user-event cannot do: set its value directly.
const setPain = (value: number) => fireEvent.change(slider(), { target: { value: String(value) } })

describe('the check-in form', () => {
  it('starts at a pain score of 2 out of 10', () => {
    show()
    expect(slider()).toHaveValue('2')
    expect(screen.getByText(/^Pain right now:/)).toHaveTextContent('Pain right now: 2 out of 10')
  })

  it('shows the score as the slider moves', () => {
    show()
    setPain(5)
    expect(screen.getByText(/^Pain right now:/)).toHaveTextContent('Pain right now: 5 out of 10')
  })

  it('advises telling the care team from a score of 7', () => {
    show()
    const advice = /Pain this strong is worth telling your physical therapist or surgeon about/
    setPain(6)
    expect(screen.queryByText(advice)).not.toBeInTheDocument()
    setPain(7)
    expect(screen.getByText(advice)).toBeInTheDocument()
  })

  it('saves the score with the notes, then empties the notes and fetches the list again', async () => {
    const add = vi.spyOn(api, 'addHealthUpdate').mockResolvedValue(makeUpdate({ pain_score: 4 }))
    const { user, load } = show()
    setPain(4)
    await user.type(notes(), 'Stiff after sleeping on it')
    await user.click(screen.getByRole('button', { name: 'Save check-in' }))

    expect(add).toHaveBeenCalledWith(4, 'Stiff after sleeping on it')
    expect(await screen.findByRole('status')).toHaveTextContent('Saved.')
    expect(notes()).toHaveValue('')
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2))
  })

  it('saves a check-in without notes', async () => {
    const add = vi.spyOn(api, 'addHealthUpdate').mockResolvedValue(makeUpdate())
    const { user } = show()
    await user.click(screen.getByRole('button', { name: 'Save check-in' }))
    expect(add).toHaveBeenCalledWith(2, '')
  })

  it('takes the saved note away once the form is changed again', async () => {
    vi.spyOn(api, 'addHealthUpdate').mockResolvedValue(makeUpdate())
    const { user } = show()
    await user.click(screen.getByRole('button', { name: 'Save check-in' }))
    await screen.findByRole('status')
    setPain(3)
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('shows that it is saving', async () => {
    vi.spyOn(api, 'addHealthUpdate').mockReturnValue(new Promise(() => {}))
    const { user } = show()
    await user.click(screen.getByRole('button', { name: 'Save check-in' }))
    expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled()
  })

  it('shows why a check-in could not be saved and keeps the notes', async () => {
    vi.spyOn(api, 'addHealthUpdate').mockRejectedValue(new ApiError(0, 'Could not reach ArcTrac.'))
    const { user } = show()
    await user.type(notes(), 'Missed a day')
    await user.click(screen.getByRole('button', { name: 'Save check-in' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not reach ArcTrac.')
    expect(notes()).toHaveValue('Missed a day')
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })
})

describe('previous check-ins', () => {
  const updates = [
    makeUpdate({ id: 3, pain_score: 2, notes: 'Much better', recorded_at: '2026-12-01T13:00:00Z' }),
    makeUpdate({ id: 2, pain_score: 5, notes: null, recorded_at: '2026-11-28T13:00:00Z' }),
  ]

  it('are listed with the time, the score and the notes', async () => {
    show(updates)
    const [first, second] = await within(card('Previous check-ins')).findAllByRole('listitem')
    expect(first).toHaveTextContent(fmtDate('2026-12-01T13:00:00Z'))
    expect(first).toHaveTextContent('Pain 2/10')
    expect(first).toHaveTextContent('Much better')
    expect(second).toHaveTextContent('Pain 5/10')
  })

  it('are charted from the second check-in on', async () => {
    show(updates)
    const trend = card('Pain over your check-ins')
    expect(await within(trend).findByText('Nov 28')).toBeInTheDocument()
    expect(within(trend).getByText('Dec 1')).toBeInTheDocument()
    expect(screen.queryByText('The trend appears after two check-ins.')).not.toBeInTheDocument()
  })

  it('show no chart for a single check-in', async () => {
    show([updates[0]])
    await within(card('Previous check-ins')).findAllByRole('listitem')
    expect(screen.getByText('The trend appears after two check-ins.')).toBeInTheDocument()
  })

  it('say so when there are none', async () => {
    show([])
    expect(await screen.findByText('No check-ins yet.')).toBeInTheDocument()
    expect(screen.getByText('The trend appears after two check-ins.')).toBeInTheDocument()
  })
})

import { act, screen, within } from '@testing-library/react'
import { Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, api } from '../api/client'
import type { Patient, Session } from '../api/types'
import { fmtDate } from '../components/format'
import { guide, makeMetrics, makePatient, makePlan, makeRecommendation, makeSession } from '../test/fixtures'
import { renderApp } from '../test/render'
import SessionDetail from './SessionDetail'

const EMAIL = 'dr.chen@clinic.example'

function show({ session = makeSession(), me = makePatient({ pt_email: EMAIL }) }: { session?: Session; me?: Patient } = {}) {
  vi.spyOn(api, 'me').mockResolvedValue(me)
  vi.spyOn(api, 'plan').mockResolvedValue([makePlan({ exercise: 'flexion', target_rom_deg: 150, max_rom_deg: 160 })])
  vi.spyOn(api, 'exerciseGuide').mockResolvedValue(guide)
  const load = vi.spyOn(api, 'session').mockResolvedValue(session)
  const view = renderApp(
    <Routes>
      <Route path="/sessions/:id" element={<SessionDetail />} />
    </Routes>,
    { route: '/sessions/7' },
  )
  return { ...view, load }
}

const loaded = () => screen.findByRole('heading', { level: 1 })
const sendButton = () => screen.getByRole('button', { name: 'Send report to my PT' })

beforeEach(() => {
  window.localStorage.clear()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('the session', () => {
  it('is fetched by the id in the address and shown under its exercise and time', async () => {
    const { load } = show()
    expect(await loaded()).toHaveTextContent(`Flexion · ${fmtDate('2026-12-01T14:30:00Z')}`)
    expect(load).toHaveBeenCalledWith(7)
    expect(screen.getByRole('link', { name: 'Sessions' })).toHaveAttribute('href', '/sessions')
    expect(screen.getByText('Complete')).toBeInTheDocument()
  })

  it('says when the time was read from the video file', async () => {
    show({ session: makeSession({ recorded_at_source: 'metadata' }) })
    await loaded()
    expect(screen.getByText('Recorded time from the video file')).toBeInTheDocument()
  })

  it('says when the upload time stands in for the recording time', async () => {
    show({ session: makeSession({ recorded_at: null, recorded_at_source: null, created_at: '2026-11-28T10:00:00Z' }) })
    expect(await loaded()).toHaveTextContent(`Flexion · ${fmtDate('2026-11-28T10:00:00Z')}`)
    expect(screen.getByText('Recorded time unavailable, using the upload time')).toBeInTheDocument()
  })

  it("is reported against the patient's targets for that exercise", async () => {
    show()
    await loaded()
    expect(await screen.findByText('Prescribed: 10 repetitions to 150°, never past 160°.')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Recommendation' })).toBeInTheDocument()
  })

  it('offers to record again when a retake is needed', async () => {
    show({ session: makeSession({ status: 'needs_retake', recommendation: null }) })
    await loaded()
    expect(screen.getByRole('link', { name: 'Record again' })).toHaveAttribute('href', '/record')
  })

  it('says so when it does not exist', async () => {
    vi.spyOn(api, 'me').mockResolvedValue(makePatient())
    vi.spyOn(api, 'plan').mockResolvedValue([])
    vi.spyOn(api, 'session').mockRejectedValue(new ApiError(404, 'Not found'))
    renderApp(
      <Routes>
        <Route path="/sessions/:id" element={<SessionDetail />} />
      </Routes>,
      { route: '/sessions/404' },
    )
    expect(await screen.findByText('Session not found.')).toBeInTheDocument()
  })

  it('is fetched again while it is still being analysed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { load } = show({ session: makeSession({ status: 'queued', metrics: null, recommendation: null }) })
    expect(await screen.findByText(/Analysing the recording/)).toBeInTheDocument()
    expect(load).toHaveBeenCalledTimes(1)

    load.mockResolvedValue(makeSession())
    await act(() => vi.advanceTimersByTimeAsync(2000))
    expect(load).toHaveBeenCalledTimes(2)
    expect(await screen.findByRole('heading', { name: 'Recommendation' })).toBeInTheDocument()

    // Once the analysis is complete there is nothing to wait for.
    await act(() => vi.advanceTimersByTimeAsync(10_000))
    expect(load).toHaveBeenCalledTimes(2)
  })
})

describe('sending the report to the physical therapist', () => {
  it('names the recipient and sends when the button is pressed', async () => {
    const forward = vi.spyOn(api, 'forward').mockResolvedValue(makeSession())
    const { user, load } = show()
    await loaded()
    expect(await screen.findByText(`Recipient: ${EMAIL}`)).toBeInTheDocument()
    await vi.waitFor(() => expect(sendButton()).toBeEnabled())

    await user.click(sendButton())
    expect(forward).toHaveBeenCalledWith(7)
    // The session is fetched again to show that it was sent.
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2))
  })

  it('shows that the report is on its way', async () => {
    vi.spyOn(api, 'forward').mockReturnValue(new Promise(() => {}))
    const { user } = show()
    await loaded()
    await vi.waitFor(() => expect(sendButton()).toBeEnabled())
    await user.click(sendButton())
    expect(screen.getByText('Sending…')).toBeInTheDocument()
    expect(sendButton()).toBeDisabled()
  })

  it('shows to whom and when a report was sent, and does not send it twice', async () => {
    const sent = makeSession({
      metrics: makeMetrics({ raw: { pt_delivery: { recipient: EMAIL, accepted_at: '2026-12-01T16:00:00Z' } } }),
      recommendation: makeRecommendation({ forwarded_to_pt_at: '2026-12-01T16:00:00Z' }),
    })
    show({ session: sent })
    await loaded()
    expect(screen.getByRole('button', { name: 'Sent to your PT' })).toBeDisabled()
    expect(screen.getByText(`Sent to ${EMAIL} · ${fmtDate('2026-12-01T16:00:00Z')}`)).toBeInTheDocument()
    expect(screen.queryByText(/^Recipient:/)).not.toBeInTheDocument()
  })

  it('cannot send without an email address, and asks for one below', async () => {
    show({ me: makePatient({ pt_email: null }) })
    await loaded()
    expect(await screen.findByText('Save your PT email below to send this report by email.')).toBeInTheDocument()
    expect(sendButton()).toBeDisabled()
    expect(screen.getByRole('heading', { name: 'Reports by email' })).toBeInTheDocument()
  })

  it('does not ask for an email address that is already saved', async () => {
    show()
    await loaded()
    await screen.findByText(`Recipient: ${EMAIL}`)
    expect(screen.queryByRole('heading', { name: 'Reports by email' })).not.toBeInTheDocument()
  })

  it('adds that a linked therapist sees the session anyway', async () => {
    show({ me: makePatient({ pt_email: EMAIL, therapist_name: 'Dr. Alex Chen' }) })
    await loaded()
    expect(
      await screen.findByText(`Recipient: ${EMAIL} Dr. Alex Chen already sees this session in ArcTrac.`),
    ).toBeInTheDocument()
  })

  it('shows why the report could not be sent', async () => {
    vi.spyOn(api, 'forward').mockRejectedValue(new ApiError(502, 'The email could not be delivered'))
    const { user } = show()
    await loaded()
    await vi.waitFor(() => expect(sendButton()).toBeEnabled())
    await user.click(sendButton())
    expect(await screen.findByRole('alert')).toHaveTextContent('The email could not be delivered')
    expect(sendButton()).toBeEnabled()
  })

  it('offers nothing to send while there is no recommendation', async () => {
    show({ session: makeSession({ status: 'processing', metrics: null, recommendation: null }), me: makePatient({ pt_email: null }) })
    await loaded()
    expect(screen.queryByRole('button', { name: 'Send report to my PT' })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Reports by email' })).not.toBeInTheDocument()
  })
})

describe('when cloud services were unavailable', () => {
  const limited = makeSession({
    service_issues: [
      { service: 'llm', detail: 'timeout' },
      { service: 'literature_search', detail: 'timeout' },
    ],
  })
  const dialog = () => screen.queryByRole('alertdialog', { name: 'Some services were unavailable' })

  it('opens a dialog by itself that says so', async () => {
    show({ session: limited })
    await loaded()
    expect(dialog()).toBeInTheDocument()
    expect(within(dialog() as HTMLElement).getByText('AI assistant (Gemini) unavailable')).toBeInTheDocument()
  })

  it('keeps a note on the recommendation after the dialog is closed', async () => {
    const { user } = show({ session: limited })
    await loaded()
    await user.click(screen.getByRole('button', { name: 'OK, I understand' }))
    expect(dialog()).not.toBeInTheDocument()
    expect(screen.getByText(/^Made with limited services:/)).toHaveTextContent(
      'AI assistant (Gemini) unavailable · Research search unavailable.',
    )
  })

  it('opens the dialog again from the note', async () => {
    const { user } = show({ session: limited })
    await loaded()
    await user.click(screen.getByRole('button', { name: 'OK, I understand' }))
    await user.click(screen.getByRole('button', { name: 'Details' }))
    expect(dialog()).toBeInTheDocument()
  })

  it('does not open the dialog by itself a second time', async () => {
    const first = show({ session: limited })
    await loaded()
    await first.user.click(screen.getByRole('button', { name: 'OK, I understand' }))
    first.unmount()

    show({ session: limited })
    await loaded()
    expect(dialog()).not.toBeInTheDocument()
    expect(screen.getByText(/^Made with limited services:/)).toBeInTheDocument()
  })

  it('shows neither dialog nor note when every service answered', async () => {
    show()
    await loaded()
    expect(dialog()).not.toBeInTheDocument()
    expect(screen.queryByText(/^Made with limited services:/)).not.toBeInTheDocument()
  })
})

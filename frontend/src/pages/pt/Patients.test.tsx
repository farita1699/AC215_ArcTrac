import { screen, within } from '@testing-library/react'
import { Route, Routes, useParams } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, api } from '../../api/client'
import type { TherapistPatientSummary } from '../../api/types'
import { fmtDate } from '../../components/format'
import { therapistAccount } from '../../test/fixtures'
import { fakeAuth, renderApp } from '../../test/render'
import Patients from './Patients'

const summary = (over: Partial<TherapistPatientSummary> = {}): TherapistPatientSummary => ({
  id: 5,
  display_name: 'Maria Lopez',
  surgery_date: '2026-10-14',
  affected_side: 'right',
  last_session_at: '2026-12-01T14:30:00Z',
  latest_score: 82.4,
  sessions_7d: 3,
  open_flags: 0,
  latest_pain: 2,
  latest_pain_at: '2026-12-01T13:00:00Z',
  ...over,
})

const PatientPage = () => <p>The page of patient {useParams().id}</p>

function show(patients: TherapistPatientSummary[], account = therapistAccount) {
  vi.spyOn(api, 'ptPatients').mockResolvedValue(patients)
  return renderApp(
    <Routes>
      <Route path="/pt" element={<Patients />} />
      <Route path="/pt/patients/:id" element={<PatientPage />} />
    </Routes>,
    { route: '/pt', auth: fakeAuth({ account }) },
  )
}

const rows = async () => (await screen.findAllByRole('row')).slice(1)
const cells = (row: HTMLElement) => within(row).getAllByRole('cell').map((c) => c.textContent)

afterEach(() => {
  vi.useRealTimers()
})

describe('Patients', () => {
  it("shows the therapist's link code in the heading", () => {
    show([])
    expect(screen.getByRole('heading', { level: 1, name: 'Patients' })).toBeInTheDocument()
    expect(screen.getByText('PT4X9K')).toBeInTheDocument()
  })

  it('shows a dash for an account without a link code', () => {
    show([], { ...therapistAccount, link_code: null })
    expect(screen.getByText(/Patients who linked their account with your code/)).toHaveTextContent('code –')
  })

  it('shows each patient with their recent numbers', async () => {
    // "Since surgery" counts from today, so today is fixed: seven weeks after 14 October.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 2, 12, 0))
    show([summary()])
    const [row] = await rows()
    expect(within(row).getByRole('link', { name: 'Maria Lopez' })).toHaveAttribute('href', '/pt/patients/5')
    expect(cells(row)).toEqual([
      'Maria Lopezright shoulder',
      '7 weeks',
      fmtDate('2026-12-01T14:30:00Z'),
      '82',
      '3',
      '2/10',
      'None',
    ])
  })

  it('shows dashes for what a new patient does not have yet', async () => {
    show([
      summary({
        surgery_date: null,
        affected_side: null,
        last_session_at: null,
        latest_score: null,
        sessions_7d: 0,
        latest_pain: null,
        latest_pain_at: null,
      }),
    ])
    const [row] = await rows()
    expect(cells(row)).toEqual(['Maria Lopez', '–', 'None yet', '–', '0', '–', 'None'])
  })

  it('shows a pain score of zero as a score, not as missing', async () => {
    show([summary({ latest_pain: 0 })])
    const [row] = await rows()
    expect(cells(row)[5]).toBe('0/10')
  })

  it('counts the sessions waiting for review', async () => {
    show([summary({ open_flags: 2 })])
    const [row] = await rows()
    expect(within(row).getByText('2 to review')).toBeInTheDocument()
  })

  it('puts patients with open flags first, then whoever was active most recently', async () => {
    show([
      summary({ id: 1, display_name: 'Quiet lately', last_session_at: '2026-11-10T10:00:00Z' }),
      summary({ id: 2, display_name: 'Never recorded', last_session_at: null }),
      summary({ id: 3, display_name: 'Active today', last_session_at: '2026-12-02T10:00:00Z' }),
      summary({ id: 4, display_name: 'One flag', open_flags: 1, last_session_at: '2026-11-01T10:00:00Z' }),
      summary({ id: 5, display_name: 'Three flags', open_flags: 3, last_session_at: '2026-10-01T10:00:00Z' }),
    ])
    const names = (await rows()).map((row) => within(row).getByRole('link').textContent)
    expect(names).toEqual(['Three flags', 'One flag', 'Active today', 'Quiet lately', 'Never recorded'])
  })

  it('explains how patients get on the list when it is empty', async () => {
    show([])
    expect(await screen.findByText('No patients yet.')).toBeInTheDocument()
    expect(screen.getByText(/^Give a patient your link code/)).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  it('opens a patient from anywhere on their row', async () => {
    const { user } = show([summary()])
    const [row] = await rows()
    await user.click(within(row).getByText('3'))
    expect(await screen.findByText('The page of patient 5')).toBeInTheDocument()
  })

  it('opens a patient from their name without the row opening them a second time', async () => {
    const { user } = show([summary()])
    const [row] = await rows()
    await user.click(within(row).getByRole('link', { name: 'Maria Lopez' }))
    expect(await screen.findByText('The page of patient 5')).toBeInTheDocument()
  })

  it('counts the patients, and those with sessions to review', async () => {
    show([summary(), summary({ id: 6, display_name: 'Sam Reed', open_flags: 2 })])
    await rows()
    expect(screen.getByText('2 patients')).toBeInTheDocument()
    expect(screen.getByText('1 with sessions to review')).toBeInTheDocument()
  })

  it('explains what a flag is', () => {
    show([])
    expect(screen.getByText(/^A flag is a session whose recommendation told the patient to contact you/)).toBeInTheDocument()
  })

  it('says it is loading, then shows why the list could not be loaded', async () => {
    vi.spyOn(api, 'ptPatients').mockRejectedValue(new ApiError(403, 'Only physical therapists can see this'))
    renderApp(<Patients />, { auth: fakeAuth({ account: therapistAccount }) })
    expect(screen.getByRole('status')).toHaveTextContent('Loading…')
    expect(await screen.findByRole('alert')).toHaveTextContent('Only physical therapists can see this')
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })
})

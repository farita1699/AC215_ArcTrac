import { screen, within } from '@testing-library/react'
import { Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, api } from '../../api/client'
import type { ProgressPoint, TherapistPatientDetail } from '../../api/types'
import { fmtDate } from '../../components/format'
import { makeAdherence, makePatient, makePlan, makeSummary, makeUpdate, therapistAccount } from '../../test/fixtures'
import { fakeAuth, renderApp } from '../../test/render'
import PatientDetail from './PatientDetail'

const detail = (over: Partial<TherapistPatientDetail> = {}): TherapistPatientDetail => ({
  patient: makePatient({ id: 5, surgery_date: '2026-10-14', affected_side: 'left', therapist_name: 'Dr. Alex Chen' }),
  plan: [makePlan({ exercise: 'abduction', source: 'therapist' })],
  health_updates: [],
  sessions: [],
  adherence: makeAdherence({ '2026-12-01': 1 }),
  ...over,
})

const points: ProgressPoint[] = [
  { session_id: 1, exercise: 'abduction', recorded_at: '2026-11-24T14:30:00Z', peak_angle_deg: 100, recovery_score: 70 },
  { session_id: 2, exercise: 'abduction', recorded_at: '2026-12-01T14:30:00Z', peak_angle_deg: 115, recovery_score: 80 },
]

function show(data: TherapistPatientDetail = detail()) {
  const load = vi.spyOn(api, 'ptPatient').mockResolvedValue(data)
  const progress = vi
    .spyOn(api, 'ptProgress')
    .mockImplementation(async (_id, exercise) => ({ points: points.filter((p) => p.exercise === exercise) }))
  const view = renderApp(
    <Routes>
      <Route path="/pt/patients/:id" element={<PatientDetail />} />
    </Routes>,
    { route: '/pt/patients/5', auth: fakeAuth({ account: therapistAccount }) },
  )
  return { ...view, load, progress }
}

const card = (title: string | RegExp) => screen.getByRole('heading', { name: title }).closest('section') as HTMLElement
const loaded = () => screen.findByRole('heading', { level: 1, name: 'Maria Lopez' })

afterEach(() => {
  vi.useRealTimers()
})

describe('the patient', () => {
  it('is fetched by the id in the address', async () => {
    const { load } = show()
    await loaded()
    expect(load).toHaveBeenCalledWith(5)
    expect(screen.getByRole('link', { name: 'Patients' })).toHaveAttribute('href', '/pt')
  })

  it('is introduced with the surgery date, the side and the medical history', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 2, 12, 0))
    show()
    await loaded()
    expect(screen.getByText('Surgery Oct 14, 2026 (7 weeks ago) · left shoulder')).toBeInTheDocument()
    expect(screen.getByText('Rotator cuff repair, right shoulder.')).toBeInTheDocument()
  })

  it('says so when no surgery date was entered', async () => {
    show(detail({ patient: makePatient({ surgery_date: null, affected_side: null, medical_history: null }) }))
    await loaded()
    expect(screen.getByText('No surgery date entered yet')).toBeInTheDocument()
  })

  it('is refused when the patient is not linked with this therapist', async () => {
    vi.spyOn(api, 'ptPatient').mockRejectedValue(new ApiError(404, 'Not found'))
    renderApp(
      <Routes>
        <Route path="/pt/patients/:id" element={<PatientDetail />} />
      </Routes>,
      { route: '/pt/patients/99', auth: fakeAuth({ account: therapistAccount }) },
    )
    expect(await screen.findByText('This patient is not linked with your account.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Patients' })).toHaveAttribute('href', '/pt')
  })
})

describe('exercise targets', () => {
  const targets = () => within(card('Exercise targets'))

  it('are saved for this patient and then fetched again', async () => {
    const save = vi.spyOn(api, 'ptSavePlan').mockResolvedValue(makePlan({ exercise: 'flexion' }))
    const { user, load } = show()
    await loaded()
    const flexion = within(targets().getByText('Flexion').closest('li') as HTMLElement)
    await user.click(flexion.getByRole('button', { name: 'Add targets' }))
    await user.type(flexion.getByLabelText('Target angle (°)'), '140')
    await user.type(flexion.getByLabelText('Do not exceed (°)'), '150')
    await user.click(flexion.getByRole('button', { name: 'Save targets' }))

    expect(save).toHaveBeenCalledWith(5, 'flexion', { phase: 'phase_2', target_rom_deg: 140, target_reps: 10, max_rom_deg: 150 })
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2))
  })

  it('are removed for this patient', async () => {
    const remove = vi.spyOn(api, 'ptDeletePlan').mockResolvedValue(undefined)
    const { user, load } = show()
    await loaded()
    await user.click(targets().getByRole('button', { name: 'Remove' }))
    await user.click(screen.getByRole('button', { name: 'Remove targets' }))
    expect(remove).toHaveBeenCalledWith(5, 'abduction')
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2))
  })
})

describe('practice and progress', () => {
  /** The row of buttons that picks the exercise the chart shows. */
  const shownExercise = () => screen.getByRole('group', { name: 'Exercise shown in the chart' })

  it("shows the patient's practice days against their goal", async () => {
    show()
    await loaded()
    expect(screen.getByText('of 4 days this week')).toBeInTheDocument()
    expect(screen.getByText(/The goal is the patient's weekly number of practice days\./)).toBeInTheDocument()
  })

  it('charts the first exercise that has targets', async () => {
    const { progress } = show()
    await loaded()
    const chart = card('Recovery score')
    expect(within(shownExercise()).getByRole('button', { pressed: true })).toHaveTextContent('Abduction')
    expect(await within(chart).findByText('Nov 24')).toBeInTheDocument()
    expect(progress).toHaveBeenCalledWith(5, 'abduction')
  })

  it('charts another exercise when it is chosen', async () => {
    const { user, progress } = show()
    await loaded()
    await user.click(within(shownExercise()).getByRole('button', { name: 'External rotation' }))
    expect(within(shownExercise()).getByRole('button', { pressed: true })).toHaveTextContent('External rotation')
    expect(progress).toHaveBeenLastCalledWith(5, 'external_rotation')
    expect(await screen.findByText('No analysed sessions yet. Record one to see progress.')).toBeInTheDocument()
  })

  it('charts flexion when the patient has no targets', async () => {
    const { progress } = show(detail({ plan: [] }))
    await loaded()
    expect(within(shownExercise()).getByRole('button', { pressed: true })).toHaveTextContent('Flexion')
    await vi.waitFor(() => expect(progress).toHaveBeenCalledWith(5, 'flexion'))
  })
})

describe('sessions', () => {
  it('link to the report of each session, with score, flag and status', async () => {
    show(
      detail({
        sessions: [
          makeSummary({ id: 9, exercise: 'abduction', recorded_at: '2026-12-01T14:30:00Z', recovery_score: 81.6, escalated: true }),
          makeSummary({ id: 8, status: 'needs_retake', recorded_at: null, created_at: '2026-11-28T10:00:00Z', recovery_score: null }),
        ],
      }),
    )
    await loaded()
    const [flagged, retake] = within(card('Sessions')).getAllByRole('listitem')

    expect(within(flagged).getByRole('link', { name: `Abduction · ${fmtDate('2026-12-01T14:30:00Z')}` })).toHaveAttribute(
      'href',
      '/pt/patients/5/sessions/9',
    )
    expect(within(flagged).getByText('82')).toBeInTheDocument()
    expect(within(flagged).getByText('Flagged')).toBeInTheDocument()
    expect(within(flagged).getByText('Complete')).toBeInTheDocument()

    expect(within(retake).getByRole('link', { name: `Flexion · ${fmtDate('2026-11-28T10:00:00Z')}` })).toBeInTheDocument()
    expect(within(retake).queryByText('Flagged')).not.toBeInTheDocument()
    expect(within(retake).getByText('Retake needed')).toBeInTheDocument()
  })

  it('say so when there are no recordings', async () => {
    show()
    await loaded()
    expect(within(card('Sessions')).getByText('No recordings yet.')).toBeInTheDocument()
  })
})

describe('health check-ins', () => {
  it('are listed with the pain score and notes, and charted', async () => {
    show(
      detail({
        health_updates: [
          makeUpdate({ id: 2, pain_score: 6, notes: 'Sore after gardening', recorded_at: '2026-12-01T13:00:00Z' }),
          makeUpdate({ id: 1, pain_score: 3, notes: null, recorded_at: '2026-11-28T13:00:00Z' }),
        ],
      }),
    )
    await loaded()
    const checkIns = card('Health check-ins')
    const [latest, earlier] = within(checkIns).getAllByRole('listitem')
    expect(latest).toHaveTextContent(fmtDate('2026-12-01T13:00:00Z'))
    expect(latest).toHaveTextContent('Pain 6/10')
    expect(latest).toHaveTextContent('Sore after gardening')
    expect(earlier).toHaveTextContent('Pain 3/10')
    // the trend chart, oldest first
    expect(within(checkIns).getByText('Nov 28')).toBeInTheDocument()
  })

  it('say so when there are none', async () => {
    show()
    await loaded()
    expect(within(card('Health check-ins')).getByText('No check-ins yet.')).toBeInTheDocument()
  })
})

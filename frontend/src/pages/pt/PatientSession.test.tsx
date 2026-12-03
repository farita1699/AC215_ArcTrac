import { screen } from '@testing-library/react'
import { Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { ApiError, api } from '../../api/client'
import type { Session } from '../../api/types'
import { fmtDate } from '../../components/format'
import { guide, makeAdherence, makePatient, makePlan, makeSession, therapistAccount } from '../../test/fixtures'
import { fakeAuth, renderApp } from '../../test/render'
import PatientSession from './PatientSession'

function show(session: Session = makeSession({ id: 9 })) {
  const loadPatient = vi.spyOn(api, 'ptPatient').mockResolvedValue({
    patient: makePatient({ id: 5 }),
    plan: [makePlan({ exercise: 'flexion', target_rom_deg: 150, max_rom_deg: 160 })],
    health_updates: [],
    sessions: [],
    adherence: makeAdherence(),
  })
  const loadSession = vi.spyOn(api, 'ptSession').mockResolvedValue(session)
  vi.spyOn(api, 'exerciseGuide').mockResolvedValue(guide)
  const view = renderApp(
    <Routes>
      <Route path="/pt/patients/:id/sessions/:sid" element={<PatientSession />} />
    </Routes>,
    { route: '/pt/patients/5/sessions/9', auth: fakeAuth({ account: therapistAccount }) },
  )
  return { ...view, loadPatient, loadSession }
}

describe('PatientSession', () => {
  it('fetches the session of the patient named in the address', async () => {
    const { loadPatient, loadSession } = show()
    expect(await screen.findByRole('heading', { level: 1, name: `Flexion · ${fmtDate('2026-12-01T14:30:00Z')}` })).toBeInTheDocument()
    expect(loadSession).toHaveBeenCalledWith(5, 9)
    expect(loadPatient).toHaveBeenCalledWith(5)
  })

  it('leads back to the patient, by name', async () => {
    show()
    expect(await screen.findByRole('link', { name: 'Maria Lopez' })).toHaveAttribute('href', '/pt/patients/5')
  })

  it("shows the report against the patient's targets, with nothing to send", async () => {
    show()
    expect(await screen.findByRole('heading', { name: 'Recommendation' })).toBeInTheDocument()
    expect(await screen.findByText('Prescribed: 10 repetitions to 150°, never past 160°.')).toBeInTheDocument()
    expect(screen.getByText('Complete')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Send report/ })).not.toBeInTheDocument()
  })

  it('uses the upload time for a session without a recording time', async () => {
    show(makeSession({ id: 9, recorded_at: null, created_at: '2026-11-28T10:00:00Z' }))
    expect(await screen.findByRole('heading', { level: 1, name: `Flexion · ${fmtDate('2026-11-28T10:00:00Z')}` })).toBeInTheDocument()
  })

  it('says when the recommendation was made with limited services', async () => {
    show(
      makeSession({
        id: 9,
        service_issues: [
          { service: 'llm', detail: 'timeout' },
          { service: 'literature_search', detail: 'timeout' },
        ],
      }),
    )
    expect(
      await screen.findByText(/This recommendation was made with limited services \(llm, literature search unavailable\)/),
    ).toBeInTheDocument()
  })

  it('has no such notice when every service answered', async () => {
    show()
    await screen.findByRole('heading', { name: 'Recommendation' })
    expect(screen.queryByText(/limited services/)).not.toBeInTheDocument()
  })

  it('says so when the session does not exist', async () => {
    vi.spyOn(api, 'ptPatient').mockRejectedValue(new ApiError(404, 'Not found'))
    vi.spyOn(api, 'ptSession').mockRejectedValue(new ApiError(404, 'Not found'))
    renderApp(
      <Routes>
        <Route path="/pt/patients/:id/sessions/:sid" element={<PatientSession />} />
      </Routes>,
      { route: '/pt/patients/5/sessions/404', auth: fakeAuth({ account: therapistAccount }) },
    )
    expect(await screen.findByText('Session not found.')).toBeInTheDocument()
  })
})

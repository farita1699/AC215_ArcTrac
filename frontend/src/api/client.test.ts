import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, SIGNED_OUT_EVENT, api, tzOffsetMin } from './client'

const fetchMock = vi.fn<typeof fetch>()

const json = (body: unknown, status = 200, statusText = '') =>
  new Response(JSON.stringify(body), { status, statusText, headers: { 'Content-Type': 'application/json' } })

/** The request the client made, as [address, options]. */
const sent = (call = 0) => fetchMock.mock.calls[call]

/** The error a failing call rejects with. */
async function failure(call: Promise<unknown>): Promise<ApiError> {
  const error = await call.then(
    () => null,
    (err: unknown) => err,
  )
  expect(error).toBeInstanceOf(ApiError)
  return error as ApiError
}

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  vi.useRealTimers()
})

describe('ApiError', () => {
  it('is an Error that carries the HTTP status', () => {
    const error = new ApiError(404, 'Session not found')
    expect(error).toBeInstanceOf(Error)
    expect(error.name).toBe('ApiError')
    expect(error.status).toBe(404)
    expect(error.message).toBe('Session not found')
  })
})

describe('requests', () => {
  it('asks under /api/v1 and answers with the JSON body', async () => {
    fetchMock.mockResolvedValue(json({ id: 5, display_name: 'Maria Lopez' }))
    await expect(api.me()).resolves.toEqual({ id: 5, display_name: 'Maria Lopez' })
    expect(sent()).toEqual(['/api/v1/patients/me', undefined])
  })

  it('sends a body as JSON', async () => {
    fetchMock.mockResolvedValue(json({ id: 1 }))
    await api.login('maria', 'correct horse')
    const [url, init] = sent()
    expect(url).toBe('/api/v1/auth/login')
    expect(init).toEqual({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'maria', password: 'correct horse' }),
    })
  })

  it('sends no body and no content type when there is nothing to send', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }))
    await api.logout()
    expect(sent()).toEqual(['/api/v1/auth/logout', { method: 'POST' }])
  })

  it('answers undefined for an empty 204 response', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }))
    await expect(api.deleteSession(7)).resolves.toBeUndefined()
    expect(sent()).toEqual(['/api/v1/sessions/7', { method: 'DELETE' }])
  })

  it('uploads a recording as a form, leaving the content type to the browser', async () => {
    fetchMock.mockResolvedValue(json({ id: 42 }))
    const video = new File(['clip'], 'raise.mp4', { type: 'video/mp4' })
    await api.uploadSession('abduction', video)
    const [url, init] = sent()
    expect(url).toBe('/api/v1/sessions')
    expect(init?.method).toBe('POST')
    expect(init?.headers).toBeUndefined()
    const form = init?.body as FormData
    expect(form.get('exercise')).toBe('abduction')
    expect((form.get('video') as File).name).toBe('raise.mp4')
  })

  it('sends empty check-in notes as null', async () => {
    fetchMock.mockResolvedValue(json({ id: 1 }))
    await api.addHealthUpdate(4, '')
    expect(sent()[1]?.body).toBe(JSON.stringify({ pain_score: 4, notes: null }))
  })

  it('sends a cleared therapist email as null', async () => {
    fetchMock.mockResolvedValue(json({ id: 5 }))
    await api.updatePTContact(null)
    expect(sent()).toEqual([
      '/api/v1/patients/me/pt-contact',
      { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pt_email: null }) },
    ])
  })

  it('puts the exercise in the address when saving and removing targets', async () => {
    fetchMock.mockImplementation(async () => json({ id: 1 }))
    const body = { phase: 'phase_2' as const, target_rom_deg: 120, target_reps: 10, max_rom_deg: null }
    await api.savePlan('scaption', body)
    await api.ptSavePlan(5, 'scaption', body)
    await api.ptDeletePlan(5, 'flexion')
    expect(sent(0)[0]).toBe('/api/v1/patients/me/plan/scaption')
    expect(sent(0)[1]?.method).toBe('PUT')
    expect(sent(1)[0]).toBe('/api/v1/therapist/patients/5/plan/scaption')
    expect(sent(2)).toEqual(['/api/v1/therapist/patients/5/plan/flexion', { method: 'DELETE' }])
  })

  it('adds the filters to the address only when they are given', async () => {
    fetchMock.mockImplementation(async () => json({}))
    await api.news()
    await api.news('virtual reality & robots')
    await api.progress()
    await api.progress('external_rotation')
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      '/api/v1/news',
      '/api/v1/news?topic=virtual%20reality%20%26%20robots',
      '/api/v1/progress',
      '/api/v1/progress?exercise=external_rotation',
    ])
  })

  it("tells the server the browser's time zone where days are counted", async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-02T12:00:00Z'))
    fetchMock.mockImplementation(async () => json({}))
    await api.adherence()
    await api.roadmap()
    await api.ptPatient(5)
    // New York in winter is five hours behind UTC.
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      '/api/v1/adherence?tz_offset_min=-300',
      '/api/v1/guide/roadmap?tz_offset_min=-300',
      '/api/v1/therapist/patients/5?tz_offset_min=-300',
    ])
  })
})

describe('the address and method of each call', () => {
  const plan = { phase: 'phase_2' as const, target_rom_deg: 120, target_reps: 10, max_rom_deg: null }

  it.each<[string, () => Promise<unknown>, string, string]>([
    ['who is signed in', () => api.account(), 'GET', '/auth/me'],
    ['changing the password', () => api.changePassword('old', 'new'), 'POST', '/auth/password'],
    ['updating the profile', () => api.updateProfile({ weekly_goal: 5 }), 'PATCH', '/patients/me'],
    ['linking a therapist', () => api.linkTherapist('PT4X9K'), 'POST', '/patients/me/therapist'],
    ['unlinking the therapist', () => api.unlinkTherapist(), 'DELETE', '/patients/me/therapist'],
    ['the targets', () => api.plan(), 'GET', '/patients/me/plan'],
    ['removing targets', () => api.deletePlan('flexion'), 'DELETE', '/patients/me/plan/flexion'],
    ['the check-ins', () => api.healthUpdates(), 'GET', '/health-updates'],
    ['one session', () => api.session(7), 'GET', '/sessions/7'],
    ['sending a report to the PT', () => api.forward(7), 'POST', '/sessions/7/forward'],
    ['the exercise guide', () => api.exerciseGuide(), 'GET', '/guide/exercises'],
    ['the handbooks', () => api.handbooks(), 'GET', '/resources/handbooks'],
    ['the library', () => api.library(), 'GET', '/resources/library'],
    ['the conversation', () => api.chatMessages(), 'GET', '/chat/messages'],
    ['asking a question', () => api.sendChat('Is stiffness normal?'), 'POST', '/chat/messages'],
    ['clearing the conversation', () => api.clearChat(), 'DELETE', '/chat/messages'],
    ['the patients of a therapist', () => api.ptPatients(), 'GET', '/therapist/patients'],
    ['the progress of a patient', () => api.ptProgress(5, 'scaption'), 'GET', '/therapist/patients/5/progress?exercise=scaption'],
    ['one session of a patient', () => api.ptSession(5, 9), 'GET', '/therapist/patients/5/sessions/9'],
    ['saving the targets of a patient', () => api.ptSavePlan(5, 'flexion', plan), 'PUT', '/therapist/patients/5/plan/flexion'],
  ])('%s', async (_what, call, method, path) => {
    fetchMock.mockResolvedValue(json({}))
    await call()
    const [url, init] = sent()
    expect(url).toBe(`/api/v1${path}`)
    // A plain read passes no options at all, which fetch takes as GET.
    expect(init?.method ?? 'GET').toBe(method)
  })

  it('sends what was entered with each change', async () => {
    fetchMock.mockImplementation(async () => json({}))
    await api.changePassword('old password', 'new password')
    await api.linkTherapist('PT4X9K')
    await api.sendChat('Is stiffness normal?')
    await api.updateProfile({ weekly_goal: 5, surgery_date: null })
    expect(fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init?.body)))).toEqual([
      { current_password: 'old password', new_password: 'new password' },
      { code: 'PT4X9K' },
      { content: 'Is stiffness normal?' },
      { weekly_goal: 5, surgery_date: null },
    ])
  })
})

describe('tzOffsetMin', () => {
  const zone = process.env.TZ
  afterEach(() => {
    process.env.TZ = zone
  })

  it('is the minutes east of UTC', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-02T12:00:00Z'))
    process.env.TZ = 'Asia/Tokyo'
    expect(tzOffsetMin()).toBe(540)
    process.env.TZ = 'America/Los_Angeles'
    expect(tzOffsetMin()).toBe(-480)
  })

  it('follows daylight saving time', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-07-01T12:00:00Z'))
    process.env.TZ = 'America/Los_Angeles'
    expect(tzOffsetMin()).toBe(-420)
  })
})

describe('errors', () => {
  it('reports a request that never reached the server with status 0', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))
    const error = await failure(api.sessions())
    expect(error.status).toBe(0)
    expect(error.message).toBe('Could not reach ArcTrac. Check your connection and try again.')
  })

  it("uses the server's explanation as the message", async () => {
    fetchMock.mockResolvedValue(json({ detail: 'That username is already taken' }, 409, 'Conflict'))
    const error = await failure(api.register({ username: 'maria', password: 'x', display_name: 'M', role: 'patient' }))
    expect(error.status).toBe(409)
    expect(error.message).toBe('That username is already taken')
  })

  it('drops the field name in front of an explanation', async () => {
    fetchMock.mockResolvedValue(json({ detail: 'target_rom_deg: must be below the limit' }, 422))
    expect((await failure(api.plan())).message).toBe('must be below the limit')
  })

  it('joins the messages of a validation error list', async () => {
    const detail = [
      { loc: ['body', 'password'], msg: 'Value error, The password needs at least 8 characters' },
      { loc: ['body', 'username'], msg: 'Field required' },
      'not an object',
    ]
    fetchMock.mockResolvedValue(json({ detail }, 422, 'Unprocessable Entity'))
    expect((await failure(api.plan())).message).toBe('The password needs at least 8 characters. Field required')
  })

  it('falls back to the status text when the list has no messages', async () => {
    fetchMock.mockResolvedValue(json({ detail: [{ loc: ['body'] }] }, 422, 'Unprocessable Entity'))
    expect((await failure(api.plan())).message).toBe('Unprocessable Entity')
  })

  it('falls back to the status text when the error body is not JSON', async () => {
    fetchMock.mockResolvedValue(new Response('<html>Bad gateway</html>', { status: 502, statusText: 'Bad Gateway' }))
    const error = await failure(api.sessions())
    expect(error.status).toBe(502)
    expect(error.message).toBe('Bad Gateway')
  })

  it('names the status code when there is nothing else to say', async () => {
    fetchMock.mockResolvedValue(new Response('', { status: 500 }))
    expect((await failure(api.sessions())).message).toBe('Request failed (500)')
  })
})

describe('a 401 answer', () => {
  const signedOut = vi.fn()
  const reload = vi.fn()

  beforeEach(() => {
    signedOut.mockReset()
    reload.mockReset()
    window.addEventListener(SIGNED_OUT_EVENT, signedOut)
    // jsdom cannot reload; the stub stands in for the page's location.
    vi.stubGlobal('location', { reload })
  })
  afterEach(() => {
    window.removeEventListener(SIGNED_OUT_EVENT, signedOut)
  })

  it('announces that the sign-in ended', async () => {
    fetchMock.mockResolvedValue(json({ detail: 'Not signed in' }, 401, 'Unauthorized'))
    const error = await failure(api.sessions())
    expect(error.status).toBe(401)
    expect(error.message).toBe('Not signed in')
    expect(signedOut).toHaveBeenCalledTimes(1)
    expect(reload).not.toHaveBeenCalled()
  })

  it('announces nothing for the sign-in requests themselves', async () => {
    fetchMock.mockImplementation(async () => json({ detail: 'Wrong username or password' }, 401, 'Unauthorized'))
    expect((await failure(api.login('maria', 'wrong'))).message).toBe('Wrong username or password')
    await failure(api.account())
    expect(signedOut).not.toHaveBeenCalled()
    expect(reload).not.toHaveBeenCalled()
  })

  it("reloads the page when the gateway's access code ran out", async () => {
    fetchMock.mockResolvedValue(json({ detail: 'access code required' }, 401, 'Unauthorized'))
    const error = await failure(api.sessions())
    expect(error.status).toBe(401)
    expect(reload).toHaveBeenCalledTimes(1)
    expect(signedOut).not.toHaveBeenCalled()
  })

  it('announces nothing for other failures', async () => {
    fetchMock.mockResolvedValue(json({ detail: 'Not your session' }, 403, 'Forbidden'))
    await failure(api.session(9))
    expect(signedOut).not.toHaveBeenCalled()
  })
})

import type {
  Account,
  Adherence,
  ChatMessage,
  ChatReply,
  Exercise,
  ExerciseGuide,
  ExercisePlan,
  Handbook,
  HealthUpdate,
  LibrarySource,
  LiveSummary,
  News,
  Patient,
  PatientProfileInput,
  PlanInput,
  ProgressPoint,
  RegisterInput,
  Roadmap,
  Session,
  SessionSummary,
  TherapistPatientDetail,
  TherapistPatientSummary,
} from './types'

const BASE = import.meta.env.VITE_API_BASE ?? '/api/v1'

/** Fired on window when the server says the sign-in is no longer valid. */
export const SIGNED_OUT_EVENT = 'arctrac:signed-out'

export class ApiError extends Error {
  status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

/** The server's explanation as one line. Our own errors are strings, some as
 *  "field: what is wrong"; FastAPI's validation errors are a list. */
function explain(detail: unknown, fallback: string): string {
  if (typeof detail === 'string') return detail.replace(/^[a-z_]+: /, '')
  if (Array.isArray(detail)) {
    const lines = detail
      .map((d) => (d && typeof d === 'object' && 'msg' in d ? String(d.msg).replace(/^Value error, /, '') : ''))
      .filter(Boolean)
    if (lines.length) return lines.join('. ')
  }
  return fallback
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(`${BASE}${path}`, init)
  } catch {
    throw new ApiError(0, 'Could not reach ArcTrac. Check your connection and try again.')
  }
  if (!res.ok) {
    let detail: unknown
    try {
      detail = (await res.json()).detail
    } catch {
      /* non-JSON error body */
    }
    if (res.status === 401) {
      // The gateway's access code ran out: reloading shows its code page.
      if (detail === 'access code required') window.location.reload()
      else if (!path.startsWith('/auth/')) window.dispatchEvent(new Event(SIGNED_OUT_EVENT))
    }
    throw new ApiError(res.status, explain(detail, res.statusText || `Request failed (${res.status})`))
  }
  if (res.status === 204) return undefined as T
  return res.json() as Promise<T>
}

const send = (method: string, body?: unknown): RequestInit =>
  body === undefined
    ? { method }
    : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }

/** Minutes east of UTC, so the server counts days in the browser's time zone. */
export const tzOffsetMin = () => -new Date().getTimezoneOffset()

export const api = {
  // ---- account
  account: () => request<Account>('/auth/me'),
  login: (username: string, password: string) =>
    request<Account>('/auth/login', send('POST', { username, password })),
  register: (body: RegisterInput) => request<Account>('/auth/register', send('POST', body)),
  logout: () => request<void>('/auth/logout', send('POST')),
  changePassword: (current_password: string, new_password: string) =>
    request<void>('/auth/password', send('POST', { current_password, new_password })),

  // ---- patient profile, plan, therapist link
  me: () => request<Patient>('/patients/me'),
  updateProfile: (body: PatientProfileInput) => request<Patient>('/patients/me', send('PATCH', body)),
  updatePTContact: (pt_email: string | null) =>
    request<Patient>('/patients/me/pt-contact', send('PATCH', { pt_email })),
  linkTherapist: (code: string) => request<Patient>('/patients/me/therapist', send('POST', { code })),
  unlinkTherapist: () => request<Patient>('/patients/me/therapist', send('DELETE')),
  plan: () => request<ExercisePlan[]>('/patients/me/plan'),
  savePlan: (exercise: Exercise, body: PlanInput) =>
    request<ExercisePlan>(`/patients/me/plan/${exercise}`, send('PUT', body)),
  deletePlan: (exercise: Exercise) => request<void>(`/patients/me/plan/${exercise}`, send('DELETE')),
  adherence: () => request<Adherence>(`/adherence?tz_offset_min=${tzOffsetMin()}`),

  healthUpdates: () => request<HealthUpdate[]>('/health-updates'),
  addHealthUpdate: (pain_score: number, notes: string) =>
    request<HealthUpdate>('/health-updates', send('POST', { pain_score, notes: notes || null })),

  // ---- sessions
  sessions: () => request<SessionSummary[]>('/sessions'),
  session: (id: number) => request<Session>(`/sessions/${id}`),
  uploadSession: (exercise: Exercise, video: File, live?: LiveSummary | null) => {
    const form = new FormData()
    form.append('exercise', exercise)
    form.append('video', video)
    if (live) form.append('live_summary', JSON.stringify(live)) // what live coaching counted, for the record
    return request<Session>('/sessions', { method: 'POST', body: form })
  },
  forward: (id: number) => request<Session>(`/sessions/${id}/forward`, send('POST')),
  deleteSession: (id: number) => request<void>(`/sessions/${id}`, send('DELETE')),
  progress: (exercise?: Exercise) =>
    request<{ points: ProgressPoint[] }>(`/progress${exercise ? `?exercise=${exercise}` : ''}`),

  // ---- guidance
  exerciseGuide: () => request<ExerciseGuide>('/guide/exercises'),
  roadmap: () => request<Roadmap>(`/guide/roadmap?tz_offset_min=${tzOffsetMin()}`),
  handbooks: () => request<{ handbooks: Handbook[] }>('/resources/handbooks'),
  library: () => request<{ sources: LibrarySource[] }>('/resources/library'),
  news: (topic?: string) => request<News>(`/news${topic ? `?topic=${encodeURIComponent(topic)}` : ''}`),

  // ---- chat
  chatMessages: () => request<ChatMessage[]>('/chat/messages'),
  sendChat: (content: string) => request<ChatReply>('/chat/messages', send('POST', { content })),
  clearChat: () => request<void>('/chat/messages', send('DELETE')),

  // ---- therapist portal
  ptPatients: () => request<TherapistPatientSummary[]>('/therapist/patients'),
  ptPatient: (id: number) =>
    request<TherapistPatientDetail>(`/therapist/patients/${id}?tz_offset_min=${tzOffsetMin()}`),
  ptProgress: (id: number, exercise: Exercise) =>
    request<{ points: ProgressPoint[] }>(`/therapist/patients/${id}/progress?exercise=${exercise}`),
  ptSession: (id: number, sessionId: number) =>
    request<Session>(`/therapist/patients/${id}/sessions/${sessionId}`),
  ptSavePlan: (id: number, exercise: Exercise, body: PlanInput) =>
    request<ExercisePlan>(`/therapist/patients/${id}/plan/${exercise}`, send('PUT', body)),
  ptDeletePlan: (id: number, exercise: Exercise) =>
    request<void>(`/therapist/patients/${id}/plan/${exercise}`, send('DELETE')),
}

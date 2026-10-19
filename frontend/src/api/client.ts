import type {
  Exercise,
  ExercisePlan,
  HealthUpdate,
  Patient,
  ProgressPoint,
  Session,
  SessionSummary,
} from './types'

const BASE = import.meta.env.VITE_API_BASE ?? '/api/v1'

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, init)
  if (!res.ok) {
    let detail = res.statusText
    try {
      detail = (await res.json()).detail ?? detail
    } catch {
      /* non-JSON error body */
    }
    throw new Error(`${res.status}: ${detail}`)
  }
  if (res.status === 204) return undefined as T
  return res.json() as Promise<T>
}

const json = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

export const api = {
  me: () => request<Patient>('/patients/me'),
  updatePTContact: (pt_email: string | null) => request<Patient>('/patients/me/pt-contact', {
    ...json({ pt_email }), method: 'PATCH',
  }),
  plan: () => request<ExercisePlan[]>('/patients/me/plan'),

  healthUpdates: () => request<HealthUpdate[]>('/health-updates'),
  addHealthUpdate: (pain_score: number, notes: string) =>
    request<HealthUpdate>('/health-updates', json({ pain_score, notes: notes || null })),

  sessions: () => request<SessionSummary[]>('/sessions'),
  session: (id: number) => request<Session>(`/sessions/${id}`),
  uploadSession: (exercise: Exercise, video: File) => {
    const form = new FormData()
    form.append('exercise', exercise)
    form.append('video', video)
    return request<Session>('/sessions', { method: 'POST', body: form })
  },
  forward: (id: number) => request<Session>(`/sessions/${id}/forward`, { method: 'POST' }),
  deleteSession: (id: number) => request<void>(`/sessions/${id}`, { method: 'DELETE' }),

  progress: (exercise?: Exercise) =>
    request<{ points: ProgressPoint[] }>(`/progress${exercise ? `?exercise=${exercise}` : ''}`),
}

// Sample data for the tests, shaped like the server's answers (src/api/types.ts).
// Each maker takes the fields a test cares about and fills in the rest.

import type {
  Account,
  Adherence,
  AdherenceDay,
  ChatMessage,
  ExerciseGuide,
  ExercisePlan,
  HealthUpdate,
  Patient,
  Recommendation,
  Roadmap,
  Session,
  SessionMetrics,
  SessionSummary,
} from '../api/types'

export const patientAccount: Account = {
  id: 1,
  username: 'maria',
  display_name: 'Maria Lopez',
  role: 'patient',
  link_code: null,
}

export const therapistAccount: Account = {
  id: 2,
  username: 'dr.chen',
  display_name: 'Dr. Alex Chen',
  role: 'therapist',
  link_code: 'PT4X9K',
}

export const makePatient = (over: Partial<Patient> = {}): Patient => ({
  id: 5,
  display_name: 'Maria Lopez',
  medical_history: 'Rotator cuff repair, right shoulder.',
  pt_email: null,
  surgery_date: '2026-09-01',
  affected_side: 'right',
  weekly_goal: 4,
  therapist_name: null,
  ...over,
})

export const makePlan = (over: Partial<ExercisePlan> = {}): ExercisePlan => ({
  id: 1,
  exercise: 'flexion',
  phase: 'phase_2',
  target_rom_deg: 150,
  target_reps: 10,
  max_rom_deg: 160,
  source: 'patient',
  ...over,
})

export const makeSummary = (over: Partial<SessionSummary> = {}): SessionSummary => ({
  id: 1,
  exercise: 'flexion',
  status: 'complete',
  created_at: '2026-12-01T15:00:00Z',
  recorded_at: '2026-12-01T14:30:00Z',
  recorded_at_source: 'upload',
  recovery_score: 82,
  escalated: false,
  ...over,
})

export const makeMetrics = (over: Partial<SessionMetrics> = {}): SessionMetrics => ({
  peak_angle_deg: 127.6,
  mean_angle_deg: 110.2,
  rep_count: 10,
  quality_score: 0.91,
  quality_passed: true,
  recovery_score: 82.4,
  raw: {},
  ...over,
})

export const makeRecommendation = (over: Partial<Recommendation> = {}): Recommendation => ({
  summary: 'Good progress this week.',
  body: 'Keep to your current repetitions.\nAdd a rest day if the shoulder is sore.',
  citations: [],
  escalate: false,
  escalation_reason: null,
  forwarded_to_pt_at: null,
  created_at: '2026-12-01T15:05:00Z',
  ...over,
})

export const makeSession = (over: Partial<Session> = {}): Session => ({
  id: 7,
  exercise: 'flexion',
  status: 'complete',
  error_message: null,
  created_at: '2026-12-01T15:00:00Z',
  recorded_at: '2026-12-01T14:30:00Z',
  recorded_at_source: 'upload',
  live_summary: null,
  metrics: makeMetrics(),
  recommendation: makeRecommendation(),
  service_issues: [],
  ...over,
})

export const makeUpdate = (over: Partial<HealthUpdate> = {}): HealthUpdate => ({
  id: 1,
  pain_score: 3,
  notes: null,
  recorded_at: '2026-12-01T13:00:00Z',
  ...over,
})

const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** Practice days as the server sends them: every day from a Monday up to
 *  Wednesday 2 December 2026, with the week of that day starting on 30 November.
 *  `practised` maps a date to its number of sessions; other days have none. */
export function makeAdherence(practised: Record<string, number> = {}, over: Partial<Adherence> = {}): Adherence {
  const days: AdherenceDay[] = []
  for (let d = new Date(2026, 8, 14); iso(d) <= '2026-12-02'; d.setDate(d.getDate() + 1)) {
    days.push({ date: iso(d), sessions: practised[iso(d)] ?? 0 })
  }
  return {
    weekly_goal: 4,
    days_this_week: days.filter((d) => d.date >= '2026-11-30' && d.sessions > 0).length,
    streak_days: 0,
    week_start: '2026-11-30',
    days,
    ...over,
  }
}

export const makeRoadmap = (over: Partial<Roadmap> = {}): Roadmap => ({
  surgery_date: '2026-10-14',
  weeks_since_surgery: 7,
  current_stage: 'active_motion',
  stages: [
    { key: 'protection', title: 'Protection', from_week: 0, to_week: 6, summary: 'The repair heals in a sling.' },
    { key: 'active_motion', title: 'Active motion', from_week: 6, to_week: 12, summary: 'You start to lift the arm yourself.' },
    { key: 'strengthening', title: 'Strengthening', from_week: 12, to_week: 20, summary: 'Light resistance is added.' },
    { key: 'return', title: 'Return to activity', from_week: 20, to_week: null, summary: 'Back to sport and heavy work.' },
  ],
  source: 'AAOS rotator cuff rehabilitation guide',
  note: 'Your surgeon may set a different pace.',
  ...over,
})

export const guide: ExerciseGuide = {
  note: 'Stop if you feel sharp pain.',
  exercises: [
    {
      exercise: 'flexion',
      name: 'Forward raise',
      clinical_name: 'Shoulder flexion',
      summary: 'Raise the arm straight in front of you.',
      camera: 'Stand side-on to the camera.',
      steps: ['Stand tall.', 'Raise the arm forward.'],
      checks: [
        { check: 'shoulder_hike', title: 'Shoulder stays down', cue: 'Keep the shoulder away from the ear.' },
        { check: 'elbow_bend', title: 'Elbow stays straight', cue: 'Keep the arm long.' },
      ],
    },
    {
      exercise: 'abduction',
      name: 'Side raise',
      clinical_name: 'Shoulder abduction',
      summary: 'Raise the arm out to the side.',
      camera: 'Face the camera squarely.',
      steps: ['Stand tall.', 'Raise the arm sideways.'],
      checks: [{ check: 'trunk_lean', title: 'Body stays upright', cue: 'Do not lean away from the arm.' }],
    },
  ],
}

export const makeMessage = (over: Partial<ChatMessage> = {}): ChatMessage => ({
  id: 1,
  role: 'assistant',
  content: 'Strengthening usually starts around week 12.',
  citations: [],
  escalate: false,
  created_at: '2026-12-02T10:00:00Z',
  meta: {},
  ...over,
})

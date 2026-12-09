// Mirrors backend/app/schemas.py. Keep in sync (or generate from /openapi.json).

export type Exercise = 'flexion' | 'abduction' | 'scaption' | 'external_rotation'
export const EXERCISES: Exercise[] = ['flexion', 'abduction', 'scaption', 'external_rotation']

export type SessionStatus = 'queued' | 'processing' | 'needs_retake' | 'complete' | 'failed'

// ---- accounts -----------------------------------------------------------------

export type Role = 'patient' | 'therapist'
export type Side = 'left' | 'right'

export interface Account {
  id: number
  username: string
  display_name: string
  role: Role
  link_code: string | null // therapists: the code patients link with
}

export interface RegisterInput {
  username: string
  password: string
  display_name: string
  role: Role
  surgery_date?: string | null
  affected_side?: Side | null
  therapist_code?: string | null
}

// ---- patient ------------------------------------------------------------------

export interface Patient {
  id: number
  display_name: string
  medical_history: string | null
  pt_email: string | null
  surgery_date: string | null // YYYY-MM-DD
  affected_side: Side | null
  weekly_goal: number // practice days per week
  therapist_name: string | null
}

export interface PatientProfileInput {
  display_name?: string
  medical_history?: string | null
  surgery_date?: string | null
  affected_side?: Side | null
  weekly_goal?: number
}

export type PlanPhase = 'phase_1' | 'phase_2' | 'phase_3' | 'phase_4'
export const PHASES: PlanPhase[] = ['phase_1', 'phase_2', 'phase_3', 'phase_4']

export interface ExercisePlan {
  id: number
  exercise: Exercise
  phase: string
  target_rom_deg: number
  target_reps: number
  max_rom_deg: number | null
  source: 'therapist' | 'patient' | null
}

export interface PlanInput {
  phase: PlanPhase
  target_rom_deg: number
  target_reps: number
  max_rom_deg: number | null
}

export interface HealthUpdate {
  id: number
  pain_score: number
  notes: string | null
  recorded_at: string
}

export interface AdherenceDay {
  date: string // YYYY-MM-DD
  sessions: number
}

export interface Adherence {
  weekly_goal: number
  days_this_week: number
  streak_days: number
  week_start: string
  days: AdherenceDay[] // every day of the last 12 weeks, oldest first, starting on a Monday
}

// ---- sessions -----------------------------------------------------------------

// How the exercise was performed (services/cv-pipeline/app/movement.py).
export interface MovementCheck {
  check: string
  status: 'ok' | 'flagged' | 'not_assessed'
  value?: number
  threshold?: number
  unit?: string
  severity?: string
  reps?: number[]
  detail?: string
  reason?: string
}

export interface SessionMetrics {
  peak_angle_deg: number
  mean_angle_deg: number
  rep_count: number
  quality_score: number
  quality_passed: boolean
  recovery_score: number | null
  raw: {
    quality_issues?: string[]
    angle_series?: number[]
    red_flags?: string[]
    movement?: { side?: string | null; camera_view?: string | null; checks?: MovementCheck[] }
    pt_delivery?: { recipient: string; accepted_at: string }
  }
}

export interface Citation {
  id: number
  source_id: string
  title: string
  section: string | null
}

export interface Recommendation {
  summary: string
  body: string
  citations: Citation[]
  escalate: boolean
  escalation_reason: string | null
  forwarded_to_pt_at: string | null
  created_at: string
}

// A cloud service that failed while the recommendation was made (the agent fell
// back to a simpler path). service: 'llm' | 'literature_search' | 'reranking'.
export interface ServiceIssue {
  service: string
  detail: string
}

// When the exercise was recorded: 'metadata' = from the video file, 'upload' = upload time.
export type RecordedAtSource = 'metadata' | 'upload'

/** What live coaching counted while a recording was made (frontend src/live).
 *  Sent along with the recording and shown next to its report as "live
 *  estimates"; the score and the recommendation never use it. */
export interface LiveSummary {
  version: string
  /** Why the set ended: repetitions done, a long pause, the Finish button, the pain button. */
  ended: 'target' | 'pause' | 'manual' | 'pain'
  reps: number
  target_reps: number
  target_rom_deg: number
  /** The top of each repetition, in degrees. */
  peaks_deg: number[]
  /** How many repetitions reached the target. */
  target_hits: number
  side: Side | null
  camera_view: 'front' | 'side' | 'oblique' | 'unknown'
  /** Coaching points by movement check code, each with the repetitions it showed in. */
  faults: Record<string, number[]>
}

export interface Session {
  id: number
  exercise: Exercise
  status: SessionStatus
  error_message: string | null
  created_at: string
  recorded_at: string | null
  recorded_at_source: RecordedAtSource | null
  live_summary: LiveSummary | null
  metrics: SessionMetrics | null
  recommendation: Recommendation | null
  service_issues: ServiceIssue[]
}

export interface SessionSummary {
  id: number
  exercise: Exercise
  status: SessionStatus
  created_at: string
  recorded_at: string | null
  recorded_at_source: RecordedAtSource | null
  recovery_score: number | null
  escalated: boolean // the recommendation told the patient to contact their PT
}

export interface ProgressPoint {
  session_id: number
  exercise: Exercise
  recorded_at: string
  peak_angle_deg: number
  recovery_score: number | null
}

// ---- guide, roadmap, resources ---------------------------------------------------

export interface GuideExercise {
  exercise: Exercise
  name: string
  clinical_name: string
  summary: string
  camera: string
  steps: string[]
  /** `live_cue` is the short form shown and spoken during live coaching, where a check has one. */
  checks: { check: string; title: string; cue: string; live_cue?: string | null }[]
}

export interface ExerciseGuide {
  note: string
  exercises: GuideExercise[]
}

export interface RoadmapStage {
  key: string
  title: string
  from_week: number
  to_week: number | null
  summary: string
}

export interface Roadmap {
  surgery_date: string | null
  weeks_since_surgery: number | null
  current_stage: string | null
  stages: RoadmapStage[]
  source: string
  note: string
}

export interface Handbook {
  title: string
  publisher: string
  kind: string
  url: string
}

export interface LibrarySource {
  source_id: string
  title: string
  year: number | null
  evidence_level: string | null
  intervention_type: string | null
}

// ---- chat ---------------------------------------------------------------------

export interface ChatMessage {
  id: number
  role: 'user' | 'assistant'
  content: string
  citations: Citation[]
  escalate: boolean
  created_at: string
  meta: { model_version?: string; service_issues?: ServiceIssue[] }
}

export interface ChatReply {
  user: ChatMessage
  assistant: ChatMessage
}

// ---- news ---------------------------------------------------------------------

export interface NewsItem {
  id: number
  topic: string
  title: string
  journal: string | null
  authors: string | null
  published_on: string | null
  abstract: string | null
  url: string
  open_access: boolean
}

export interface News {
  items: NewsItem[]
  topics: { key: string; label: string }[]
  refreshed_at: string | null
  refreshing: boolean
}

// ---- therapist portal -----------------------------------------------------------

export interface TherapistPatientSummary {
  id: number
  display_name: string
  surgery_date: string | null
  affected_side: Side | null
  last_session_at: string | null
  latest_score: number | null
  sessions_7d: number
  open_flags: number
  latest_pain: number | null
  latest_pain_at: string | null
}

export interface TherapistPatientDetail {
  patient: Patient
  plan: ExercisePlan[]
  health_updates: HealthUpdate[]
  sessions: SessionSummary[]
  adherence: Adherence
}

// Mirrors backend/app/schemas.py. Keep in sync (or generate from /openapi.json).

export type Exercise = 'flexion' | 'abduction' | 'scaption' | 'external_rotation'
export const EXERCISES: Exercise[] = ['flexion', 'abduction', 'scaption', 'external_rotation']

export type SessionStatus = 'queued' | 'processing' | 'needs_retake' | 'complete' | 'failed'

export interface Patient {
  id: number
  display_name: string
  medical_history: string | null
  pt_email: string | null
}

export interface ExercisePlan {
  id: number
  exercise: Exercise
  phase: string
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
    pt_delivery?: { recipient: string; accepted_at: string }
  }
}

export interface Recommendation {
  summary: string
  body: string
  citations: { id: number; source_id: string; title: string; section: string | null }[]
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

export interface Session {
  id: number
  exercise: Exercise
  status: SessionStatus
  error_message: string | null
  created_at: string
  recorded_at: string | null
  recorded_at_source: RecordedAtSource | null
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
}

export interface ProgressPoint {
  session_id: number
  exercise: Exercise
  recorded_at: string
  peak_angle_deg: number
  recovery_score: number | null
}

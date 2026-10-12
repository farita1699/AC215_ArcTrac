import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { api } from '../api/client'
import { EXERCISES, type Exercise } from '../api/types'
import { Button, Card, exerciseLabel } from '../components/ui'

/** Milestone 2: file upload. Milestone 3+: in-browser capture via
 *  navigator.mediaDevices.getUserMedia + MediaRecorder, posting the Blob. */
export default function Record() {
  const [exercise, setExercise] = useState<Exercise>('flexion')
  const [file, setFile] = useState<File | null>(null)
  const plan = useQuery({ queryKey: ['plan'], queryFn: api.plan })
  const qc = useQueryClient()
  const nav = useNavigate()

  const upload = useMutation({
    mutationFn: () => api.uploadSession(exercise, file!),
    onSuccess: (s) => {
      qc.invalidateQueries({ queryKey: ['sessions'] })
      nav(`/sessions/${s.id}`)
    },
  })

  const target = plan.data?.find((p) => p.exercise === exercise)

  return (
    <div className="space-y-4 max-w-xl">
      <h1 className="text-xl font-semibold">Record an exercise</h1>
      <Card title="1. Choose the prescribed exercise">
        <div className="grid grid-cols-2 gap-2">
          {EXERCISES.map((e) => (
            <button
              key={e}
              type="button"
              onClick={() => setExercise(e)}
              className={`rounded-md border px-3 py-2 text-sm text-left ${
                e === exercise ? 'border-[var(--series-1)] bg-blue-50' : 'border-neutral-200 hover:bg-neutral-50'
              }`}
            >
              {exerciseLabel(e)}
            </button>
          ))}
        </div>
        {target && (
          <p className="text-xs text-neutral-600 mt-3">
            Plan: {target.phase.replace('_', ' ')} · target {target.target_rom_deg}° × {target.target_reps} reps
            {target.max_rom_deg && ` · do not exceed ${target.max_rom_deg}°`}
          </p>
        )}
      </Card>

      <Card title="2. Upload your recording">
        <p className="text-xs text-neutral-600 mb-2">
          {exercise === 'flexion' ? 'Stand side-on to the camera' : 'Face the camera'}, head to hips in frame,
          8–12 repetitions. Short clips or recordings where your arm is hidden will be rejected by the quality check.
        </p>
        <input
          type="file"
          accept="video/*"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          className="block text-sm"
        />
      </Card>

      <div className="flex items-center gap-3">
        <Button onClick={() => upload.mutate()} disabled={!file || upload.isPending}>
          {upload.isPending ? 'Uploading…' : 'Analyse session'}
        </Button>
        {upload.isError && <span className="text-sm text-red-700">{(upload.error as Error).message}</span>}
      </div>
    </div>
  )
}

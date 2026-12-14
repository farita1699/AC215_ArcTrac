import { useState, type FormEvent } from 'react'
import { useMutation } from '@tanstack/react-query'
import { EXERCISES, PHASES, type Exercise, type ExercisePlan, type PlanInput, type PlanPhase } from '../api/types'
import ExerciseFigure from './ExerciseFigure'
import { exerciseLabel, inputClass, phaseLabel } from './format'
import { Badge, Button, ConfirmDialog, ErrorText, Field } from './ui'

const describe = (p: ExercisePlan) =>
  `${phaseLabel(p.phase)} · target ${p.target_rom_deg}° × ${p.target_reps} reps` +
  (p.max_rom_deg ? ` · do not exceed ${p.max_rom_deg}°` : '')

const sourceLabel: Record<string, string> = { therapist: 'Set by therapist', patient: 'Entered by patient' }

/** What is typed in a number field, as a number for the figure; nothing while the field is empty or not a number. */
const typed = (text: string) => (text.trim() === '' || Number.isNaN(Number(text)) ? undefined : Number(text))

function PlanForm({
  exercise,
  plan,
  busy,
  error,
  onSubmit,
  onCancel,
}: {
  exercise: Exercise
  plan?: ExercisePlan
  busy: boolean
  error: unknown
  onSubmit: (body: PlanInput) => void
  onCancel: () => void
}) {
  const known = PHASES.includes(plan?.phase as PlanPhase)
  const [phase, setPhase] = useState<PlanPhase>(known ? (plan!.phase as PlanPhase) : 'phase_2')
  const [target, setTarget] = useState(String(plan?.target_rom_deg ?? ''))
  const [reps, setReps] = useState(String(plan?.target_reps ?? 10))
  const [limit, setLimit] = useState(plan?.max_rom_deg ? String(plan.max_rom_deg) : '')

  const submit = (e: FormEvent) => {
    e.preventDefault()
    onSubmit({
      phase,
      target_rom_deg: Number(target),
      target_reps: Number(reps),
      max_rom_deg: limit === '' ? null : Number(limit),
    })
  }

  // The figure and the fields show the same two numbers: dragging a mark fills in its field, and typing moves the mark.
  const targetDeg = typed(target)
  const limitDeg = typed(limit)

  return (
    <form onSubmit={submit} className="mt-3 grid gap-4 rounded-lg bg-neutral-50 p-3 sm:grid-cols-[12.5rem_minmax(0,1fr)] sm:items-start">
      <div>
        <div className="mx-auto w-48 rounded-2xl bg-white p-1.5 ring-1 ring-line sm:w-full">
          <ExerciseFigure
            scale
            exercise={exercise}
            angle={targetDeg}
            target={targetDeg}
            limit={limitDeg}
            onTarget={(deg) => setTarget(String(deg))}
            onLimit={(deg) => setLimit(String(deg))}
            className="h-auto w-full"
          />
        </div>
        <p className="mt-2 text-xs leading-relaxed text-neutral-500">
          {targetDeg === undefined
            ? 'Click the scale to place the target, or type it.'
            : 'Drag the ring to set the target. Arrow keys move it by one degree.'}{' '}
          {limitDeg === undefined ? 'Type a limit to add its red mark.' : 'The red mark is the limit, and can be dragged too.'}
        </p>
      </div>
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Phase">
            <select className={inputClass} value={phase} onChange={(e) => setPhase(e.target.value as PlanPhase)}>
              {PHASES.map((p) => (
                <option key={p} value={p}>{phaseLabel(p)}</option>
              ))}
            </select>
          </Field>
          <Field label="Target angle (°)">
            <input className={inputClass} type="number" inputMode="numeric" min={5} max={180} required value={target}
              onChange={(e) => setTarget(e.target.value)} />
          </Field>
          <Field label="Repetitions">
            <input className={inputClass} type="number" inputMode="numeric" min={1} max={30} required value={reps}
              onChange={(e) => setReps(e.target.value)} />
          </Field>
          <Field label="Do not exceed (°)">
            <input className={inputClass} type="number" inputMode="numeric" min={target || 5} max={200} value={limit}
              placeholder="No limit" onChange={(e) => setLimit(e.target.value)} />
          </Field>
        </div>
        <ErrorText error={error} />
        <div className="flex gap-2">
          <Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save targets'}</Button>
          <Button variant="secondary" onClick={onCancel} disabled={busy}>Cancel</Button>
        </div>
      </div>
    </form>
  )
}

/** The targets for each exercise. Used on the patient's profile (until a therapist
 *  is linked) and in the therapist's portal; `save` and `remove` say whose API. */
export default function PlanEditor({
  plans,
  editable,
  save,
  remove,
  onChanged,
}: {
  plans: ExercisePlan[]
  editable: boolean
  save: (exercise: Exercise, body: PlanInput) => Promise<ExercisePlan>
  remove: (exercise: Exercise) => Promise<void>
  onChanged: () => void
}) {
  const [editing, setEditing] = useState<Exercise | null>(null)
  /** The exercise whose targets are about to be removed, until the question is answered. */
  const [doomed, setDoomed] = useState<Exercise | null>(null)
  const saving = useMutation({
    mutationFn: ({ exercise, body }: { exercise: Exercise; body: PlanInput }) => save(exercise, body),
    onSuccess: () => {
      setEditing(null)
      onChanged()
    },
  })
  const removing = useMutation({ mutationFn: remove, onSuccess: onChanged })

  const open = (exercise: Exercise | null) => {
    saving.reset()
    removing.reset()
    setEditing(exercise)
  }

  return (
    <div>
      <ul className="divide-y divide-line">
        {EXERCISES.map((exercise) => {
          const plan = plans.find((p) => p.exercise === exercise)
          return (
            <li key={exercise} className="py-3 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-sm font-medium">{exerciseLabel(exercise)}</div>
                  <div className="text-sm text-neutral-600">{plan ? describe(plan) : 'No targets set'}</div>
                </div>
                <div className="flex items-center gap-2">
                  {plan?.source && <Badge>{sourceLabel[plan.source] ?? plan.source}</Badge>}
                  {editable && editing !== exercise && (
                    <>
                      <Button variant="secondary" onClick={() => open(exercise)}>{plan ? 'Edit' : 'Add targets'}</Button>
                      {plan && (
                        <Button
                          variant="quiet"
                          disabled={removing.isPending}
                          onClick={() => setDoomed(exercise)}
                        >
                          Remove
                        </Button>
                      )}
                    </>
                  )}
                </div>
              </div>
              {editable && editing === exercise && (
                <PlanForm
                  exercise={exercise}
                  plan={plan}
                  busy={saving.isPending}
                  error={saving.error}
                  onSubmit={(body) => saving.mutate({ exercise, body })}
                  onCancel={() => open(null)}
                />
              )}
            </li>
          )
        })}
      </ul>
      <ErrorText error={removing.error} />
      {doomed && (
        <ConfirmDialog
          title={`Remove the targets for ${exerciseLabel(doomed).toLowerCase()}?`}
          confirmLabel="Remove targets"
          cancelLabel="Keep them"
          onCancel={() => setDoomed(null)}
          onConfirm={() => {
            removing.mutate(doomed)
            setDoomed(null)
          }}
        >
          Recordings of it can then no longer be scored.
        </ConfirmDialog>
      )}
    </div>
  )
}

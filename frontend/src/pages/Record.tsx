import { useCallback, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { api } from '../api/client'
import { EXERCISES, type Exercise, type LiveSummary } from '../api/types'
import CameraRecorder from '../components/CameraRecorder'
import Icon from '../components/Icon'
import LiveCoach from '../components/LiveCoach'
import MovingFigure from '../components/MovingFigure'
import { exerciseLabel, phaseLabel } from '../components/format'
import { Button, Card, ErrorText, Loading, Notice, PageHeader } from '../components/ui'

type Source = 'camera' | 'live' | 'file'

const SOURCES: { value: Source; label: string; icon: 'camera' | 'record' | 'upload' }[] = [
  { value: 'camera', label: 'Use the camera', icon: 'camera' },
  { value: 'live', label: 'Live coaching', icon: 'record' },
  { value: 'file', label: 'Upload a video file', icon: 'upload' },
]

/** One of `allowed`, or null: for a value that came in with the address. */
const oneOf = <T extends string>(allowed: readonly T[], value: string | null): T | null => allowed.find((a) => a === value) ?? null

export default function Record() {
  const plan = useQuery({ queryKey: ['plan'], queryFn: api.plan })
  const guide = useQuery({ queryKey: ['guide'], queryFn: api.exerciseGuide, staleTime: Infinity })
  const me = useQuery({ queryKey: ['me'], queryFn: api.me })
  // A link here can say where the video comes from and which exercise it is
  // (?source=live&exercise=flexion, from the dashboard). Anything else in the
  // address is ignored, and so is an exercise that has no targets.
  const [asked] = useSearchParams()
  const [picked, setPicked] = useState<Exercise | null>(null)
  const [source, setSource] = useState<Source>(() => oneOf(SOURCES.map((s) => s.value), asked.get('source')) ?? 'camera')
  const [clip, setClip] = useState<File | null>(null)
  const [live, setLive] = useState<LiveSummary | null>(null) // what live coaching counted in `clip`
  const [coaching, setCoaching] = useState(false) // the live picture is up: it gets the whole width
  const qc = useQueryClient()
  const nav = useNavigate()

  const planned = new Map((plan.data ?? []).map((p) => [p.exercise, p]))
  const wanted = oneOf(EXERCISES, asked.get('exercise'))
  const exercise = picked ?? (wanted && planned.has(wanted) ? wanted : null) ?? plan.data?.[0]?.exercise ?? null
  const target = exercise ? planned.get(exercise) : undefined
  const how = guide.data?.exercises.find((e) => e.exercise === exercise)
  const cameraTip = how?.camera ?? 'Face the camera.'

  const upload = useMutation({
    mutationFn: () => api.uploadSession(exercise!, clip!, source === 'live' ? live : null),
    onSuccess: (s) => {
      for (const key of ['sessions', 'adherence']) qc.invalidateQueries({ queryKey: [key] })
      nav(`/sessions/${s.id}`)
    },
  })

  const choose = (e: Exercise) => {
    // The recorder, or the live coach, starts over for another exercise.
    if (e !== exercise && source !== 'file') {
      setClip(null)
      setLive(null)
    }
    setPicked(e)
    upload.reset()
  }
  const switchSource = (s: Source) => {
    setSource(s)
    setClip(null) // a clip from the other source is not carried over
    setLive(null)
    upload.reset()
  }
  const onClip = useCallback((file: File | null) => setClip(file), [])
  const onLiveClip = useCallback((file: File | null, summary: LiveSummary | null) => {
    setClip(file)
    setLive(summary)
  }, [])

  if (plan.isLoading) return <Loading />

  return (
    <div className="space-y-5">
      <PageHeader title="Record an exercise" subtitle="Choose the exercise, record it or upload a video, and ArcTrac measures your range of motion. Live coaching guides you while you move." />

      {plan.data?.length === 0 && (
        <Notice tone="warn">
          No exercise has targets yet, and a recording is scored against its targets.{' '}
          {me.data?.therapist_name
            ? `${me.data.therapist_name} sets them for you in ArcTrac.`
            : <>Enter the targets your physical therapist gave you on your <Link to="/profile" className="font-medium underline">profile</Link>.</>}
        </Notice>
      )}

      {/* Wide screens: the choice and the set-up on the left, the camera beside them,
          so nothing has to be scrolled to. While live coaching runs, the camera has it all. */}
      <div className={coaching ? '' : 'grid gap-5 lg:grid-cols-[21rem_minmax(0,1fr)] lg:items-start'}>
        <div className={coaching ? 'hidden' : 'space-y-5'}>
          <Card title="1. Choose the exercise">
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-1">
              {EXERCISES.map((e) => {
                const p = planned.get(e)
                const name = guide.data?.exercises.find((g) => g.exercise === e)?.name
                return (
                  <button
                    key={e}
                    type="button"
                    disabled={!p}
                    aria-pressed={e === exercise}
                    onClick={() => choose(e)}
                    className={`flex items-center gap-3 rounded-xl border p-2 text-left font-sans transition-colors disabled:cursor-not-allowed disabled:opacity-55 ${
                      e === exercise ? 'border-brand bg-brand-soft ring-1 ring-brand' : 'border-neutral-200 bg-white hover:border-neutral-300 hover:bg-neutral-50'
                    }`}
                  >
                    <span className="w-12 shrink-0 rounded-lg bg-white ring-1 ring-line">
                      {/* The chosen exercise shows its movement, the others stand still. */}
                    <MovingFigure exercise={e} playing={e === exercise} className="h-auto w-full" />
                    </span>
                    <span className="min-w-0">
                      <span className="block leading-snug">
                        <span className="text-[1.02rem] font-semibold text-ink">{name ?? exerciseLabel(e)}</span>{' '}
                        <span className="text-[0.85rem] italic text-neutral-500">{exerciseLabel(e)}</span>
                      </span>
                      <span className="mt-0.5 block font-ui text-[0.75rem] leading-snug text-neutral-600">
                        {p
                          ? `${phaseLabel(p.phase)} · target ${p.target_rom_deg}° × ${p.target_reps} reps${p.max_rom_deg ? ` · do not exceed ${p.max_rom_deg}°` : ''}`
                          : 'No targets set'}
                      </span>
                    </span>
                  </button>
                )
              })}
            </div>
          </Card>

          {exercise && (
            <Card
              title="2. Set up"
              action={
                <Link to="/guide" className="font-ui text-[0.8rem] font-semibold text-brand-strong no-underline hover:underline">
                  How to do this exercise
                </Link>
              }
            >
              <ul className="list-disc space-y-1 pl-5 text-[0.95rem] leading-snug text-neutral-800 marker:text-brand">
                <li>{cameraTip}</li>
                <li>Head to hips in the picture for the whole recording, in good light.</li>
                <li>
                  Do {target ? `your ${target.target_reps} repetitions` : '8 to 12 repetitions'} at your usual pace.
                  {target?.max_rom_deg ? ` Stay below ${target.max_rom_deg}°.` : ''}
                </li>
                <li>Stop if you feel sharp pain. A recording is never worth pushing through it.</li>
              </ul>
            </Card>
          )}
        </div>

        {exercise && (
          <Card title="3. Record, practise live or upload">
            <div role="tablist" aria-label="Where the video comes from" className="mb-4 inline-flex max-w-full flex-wrap gap-1 rounded-xl bg-neutral-100 p-1">
              {SOURCES.map(({ value, label, icon }) => (
                <button
                  key={value}
                  type="button"
                  role="tab"
                  aria-selected={source === value}
                  onClick={() => switchSource(value)}
                  className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-[0.8rem] font-semibold transition-colors ${
                    source === value ? 'bg-white text-ink shadow-sm ring-1 ring-line' : 'text-neutral-600 hover:text-ink'
                  }`}
                >
                  <Icon name={icon} size={16} />
                  {label}
                </button>
              ))}
            </div>

            {source === 'camera' ? (
              <CameraRecorder key={exercise} tip={cameraTip} onChange={onClip} />
            ) : source === 'live' ? (
              // Only an exercise with targets can be chosen, so `target` is there; rotation is not an elevation angle.
              exercise === 'external_rotation' || !target ? (
                <Notice tone="neutral">
                  Live coaching cannot follow this exercise yet. Record it with the camera or upload a video.
                </Notice>
              ) : (
                <LiveCoach key={exercise} plan={target} tip={cameraTip} preferredSide={me.data?.affected_side} guidance={how?.checks} onClip={onLiveClip} onActive={setCoaching} />
              )
            ) : (
              <div>
                <input
                  type="file"
                  accept="video/*"
                  aria-label="Video file"
                  onChange={(e) => { setClip(e.target.files?.[0] ?? null); upload.reset() }}
                  className="block w-full rounded-xl border border-dashed border-neutral-300 bg-neutral-50 p-4 text-[0.85rem] file:mr-3 file:rounded-lg file:border file:border-solid file:border-neutral-300 file:bg-white file:px-3 file:py-1.5 file:font-ui file:text-[0.8rem] file:font-semibold file:text-neutral-800"
                />
                <p className="mt-2 text-[0.85rem] text-neutral-500">
                  A clip from your phone's camera app works well. Very short clips, or ones where your arm is hidden, are
                  turned back by the quality check.
                </p>
              </div>
            )}

            {/* Live coaching has something to send only once a set has been recorded. */}
            {(source !== 'live' || clip) && (
              <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-line pt-4">
                <Button onClick={() => upload.mutate()} disabled={!clip || upload.isPending}>
                  {upload.isPending ? 'Sending…' : 'Analyse this recording'}
                  {!upload.isPending && <Icon name="arrowRight" size={16} />}
                </Button>
                {clip && !upload.isPending && (
                  <span className="font-ui text-xs text-neutral-500">{(clip.size / 1_048_576).toFixed(1)} MB ready to send</span>
                )}
                <ErrorText error={upload.error} />
              </div>
            )}
          </Card>
        )}
      </div>
    </div>
  )
}

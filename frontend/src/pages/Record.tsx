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

export default function Record() {
  const plan = useQuery({ queryKey: ['plan'], queryFn: api.plan })
  const guide = useQuery({ queryKey: ['guide'], queryFn: api.exerciseGuide, staleTime: Infinity })
  const me = useQuery({ queryKey: ['me'], queryFn: api.me })
  const [picked, setPicked] = useState<Exercise | null>(null)
  const [source, setSource] = useState<Source>('camera')
  const [clip, setClip] = useState<File | null>(null)
  const [live, setLive] = useState<LiveSummary | null>(null) // what live coaching counted in `clip`
  const [coaching, setCoaching] = useState(false) // the live picture is up: it gets the whole width
  const qc = useQueryClient()
  const nav = useNavigate()
  const [params] = useSearchParams()

  const planned = new Map((plan.data ?? []).map((p) => [p.exercise, p]))
  // "Record this exercise" in the guide names it in the address; it is taken if it has targets.
  const asked = EXERCISES.find((e) => e === params.get('exercise') && planned.has(e))
  const exercise = picked ?? asked ?? plan.data?.[0]?.exercise ?? null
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
      <div className={coaching ? '' : 'grid gap-5 lg:grid-cols-[22.5rem_minmax(0,1fr)] lg:items-start 2xl:grid-cols-[27rem_minmax(0,1fr)]'}>
        <div className={coaching ? 'hidden' : 'space-y-5'}>
          <Card step={1} title="Choose the exercise">
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-1">
              {EXERCISES.map((e) => {
                const p = planned.get(e)
                const name = guide.data?.exercises.find((g) => g.exercise === e)?.name
                const limit = p?.max_rom_deg ? ` · do not exceed ${p.max_rom_deg}°` : ''
                return (
                  <button
                    key={e}
                    type="button"
                    disabled={!p}
                    aria-pressed={e === exercise}
                    onClick={() => choose(e)}
                    className={`flex items-center gap-3 rounded-lg border p-2 text-left font-sans transition-colors disabled:cursor-not-allowed disabled:opacity-55 ${
                      e === exercise ? 'border-brand bg-brand-soft ring-1 ring-brand' : 'border-neutral-200 bg-white hover:border-neutral-300 hover:bg-neutral-50'
                    }`}
                  >
                    <span className="w-12 shrink-0 rounded-lg bg-white ring-1 ring-line">
                      {/* The chosen exercise shows its movement, the others stand still. */}
                    <MovingFigure exercise={e} playing={e === exercise} className="h-auto w-full" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block leading-snug">
                        <span className="text-[1.02rem] font-semibold text-ink">{name ?? exerciseLabel(e)}</span>{' '}
                        <span className="text-[0.85rem] italic text-neutral-500">{exerciseLabel(e)}</span>
                      </span>
                      {/* Read out in one piece; drawn as a line under the name and the target at the right. */}
                      {p && <span className="sr-only">{`${phaseLabel(p.phase)} · target ${p.target_rom_deg}° × ${p.target_reps} reps${limit}`}</span>}
                      <span aria-hidden={!!p} className="mt-0.5 flex flex-wrap items-center gap-x-2 font-ui text-[0.75rem] leading-snug text-neutral-600">
                        {p ? phaseLabel(p.phase) : 'No targets set'}
                        {limit && (
                          <span className="inline-flex items-center gap-1">
                            <span className="h-2.5 w-0.5 rounded-full bg-[var(--critical)]" />
                            limit {p!.max_rom_deg}°
                          </span>
                        )}
                      </span>
                    </span>
                    {p && (
                      <span aria-hidden="true" className="shrink-0 pr-1 text-right">
                        <span className="block text-[1.3rem] font-semibold leading-none tabular-nums text-ink">{p.target_rom_deg}°</span>
                        <span className="mt-1 block font-ui text-[0.7rem] font-medium text-neutral-500">× {p.target_reps} reps</span>
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          </Card>

          {exercise && (
            <Card
              step={2}
              title="Set up"
              action={
                <Link to={`/guide#${exercise}`} className="font-ui text-[0.8rem] font-semibold text-brand-strong no-underline hover:underline">
                  How to do this exercise
                </Link>
              }
            >
              <ul className="list-disc space-y-1.5 pl-5 text-[0.95rem] leading-snug text-neutral-800 marker:text-brand">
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
          <Card step={3} title="Record, practise live or upload">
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
              <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-neutral-300 bg-neutral-50/70 px-4 py-10 text-center">
                <span aria-hidden="true" className="flex h-11 w-11 items-center justify-center rounded-full bg-brand-soft text-brand-strong">
                  <Icon name="upload" size={20} />
                </span>
                <p className="max-w-md text-[0.95rem] leading-relaxed text-neutral-700">
                  A clip from your phone's camera app works well. Very short clips, or ones where your arm is hidden, are
                  turned back by the quality check.
                </p>
                <input
                  type="file"
                  accept="video/*"
                  aria-label="Video file"
                  onChange={(e) => { setClip(e.target.files?.[0] ?? null); upload.reset() }}
                  className="max-w-full cursor-pointer text-[0.85rem] text-neutral-600 file:mr-3 file:cursor-pointer file:rounded-lg file:border file:border-solid file:border-neutral-300 file:bg-white file:px-3.5 file:py-2 file:font-ui file:text-[0.82rem] file:font-semibold file:text-neutral-800 file:shadow-sm hover:file:border-neutral-400 hover:file:bg-neutral-50"
                />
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
                  <span className="inline-flex items-center gap-1.5 font-ui text-[0.8rem] font-medium text-teal-strong">
                    <Icon name="check" size={15} />
                    <span>{(clip.size / 1_048_576).toFixed(1)} MB ready to send</span>
                  </span>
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

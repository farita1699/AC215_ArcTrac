import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { api } from '../api/client'
import { useAssistant } from '../assistant/context'
import { EXERCISES, type Exercise } from '../api/types'
import AdherenceCard from '../components/AdherenceCard'
import { ScaleKey } from '../components/ExerciseFigure'
import Icon from '../components/Icon'
import MotionCloud from '../components/motion/MotionCloud'
import ProgressChart from '../components/ProgressChart'
import RoadmapSteps from '../components/RoadmapSteps'
import { exerciseLabel, fmtDate } from '../components/format'
import { Badge, Button, ButtonLink, Card, Empty, Notice, Segmented, Stat, StatusBadge } from '../components/ui'

export default function Dashboard() {
  const me = useQuery({ queryKey: ['me'], queryFn: api.me })
  const plan = useQuery({ queryKey: ['plan'], queryFn: api.plan })
  const adherence = useQuery({ queryKey: ['adherence'], queryFn: api.adherence })
  const roadmap = useQuery({ queryKey: ['roadmap'], queryFn: api.roadmap })
  const sessions = useQuery({ queryKey: ['sessions'], queryFn: api.sessions })
  const assistant = useAssistant()

  // Offer the exercises that have targets; before any are set, all four.
  const offered = plan.data?.length ? EXERCISES.filter((e) => plan.data.some((p) => p.exercise === e)) : EXERCISES
  // The movement card opens on the exercise analysed last, so that it has something
  // to show; before any recording, on the first exercise that has targets. Then it
  // follows what the patient picks. (Sessions come newest first.)
  const [picked, setPicked] = useState<Exercise | null>(null)
  const recent = sessions.data?.find((s) => s.status === 'complete' && offered.includes(s.exercise))?.exercise
  const exercise = picked ?? recent ?? plan.data?.[0]?.exercise ?? 'flexion'
  // Not asked for until the plan and the sessions say which exercise that is.
  const progress = useQuery({
    queryKey: ['progress', exercise],
    queryFn: () => api.progress(exercise),
    enabled: !plan.isPending && !sessions.isPending,
  })

  const points = progress.data?.points ?? []
  const latest = points.at(-1)
  const target = plan.data?.find((p) => p.exercise === exercise)
  const stage = roadmap.data?.stages.find((s) => s.key === roadmap.data?.current_stage)
  const week = roadmap.data?.weeks_since_surgery
  const flagged = sessions.data?.find((s) => s.escalated)
  const newestFlagged = flagged && sessions.data?.[0]?.id === flagged.id

  return (
    <div className="space-y-6">
      {/* Wide screens: the greeting and the roadmap side by side, so the movement card starts higher up. */}
      <section className="relative overflow-hidden rounded-xl border border-sand-line bg-sand shadow-card @container">
        <div className="@5xl:grid @5xl:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
          <div className="relative px-5 py-6 sm:px-8 sm:py-7">
            {week != null && (
              <p className="font-ui text-[0.82rem] font-semibold text-sand-strong">
                Week {week} since surgery
              </p>
            )}
            <h1 className="mt-1 text-[1.9rem] font-semibold leading-tight tracking-tight text-ink sm:text-[2.3rem]">
              Hello, {me.data?.display_name ?? '…'}
            </h1>
            <p className="mt-2 max-w-xl text-[1.05rem] leading-relaxed text-neutral-700">
              {stage ? (
                <>
                  You are in the stage of <strong className="font-semibold text-ink">{stage.title.toLowerCase()}</strong>. {stage.summary}
                </>
              ) : me.data && !me.data.surgery_date ? (
                <>
                  <Link to="/profile" className="font-semibold text-brand-strong">Add your surgery date</Link> to see where you are in recovery.
                </>
              ) : (
                'Record your exercises, see how far your shoulder moves, and keep your physical therapist in the picture.'
              )}
            </p>
            <div className="mt-5 flex flex-wrap gap-3">
              <ButtonLink to="/record">
                <Icon name="record" size={17} />
                Record an exercise
              </ButtonLink>
              {assistant && (
                <Button variant="secondary" onClick={assistant.open}>
                  <Icon name="chat" size={17} />
                  Ask the assistant
                </Button>
              )}
            </div>
          </div>
          {roadmap.data && roadmap.data.current_stage && (
            <div className="relative border-t border-sand-line bg-surface/75 px-5 py-5 sm:px-8 @5xl:flex @5xl:flex-col @5xl:justify-center @5xl:border-l @5xl:border-t-0">
              <div className="mb-4 flex items-center justify-between gap-3">
                <h2 className="text-[1.05rem] font-semibold text-ink">Recovery roadmap</h2>
                <Link to="/guide" className="font-ui text-[0.8rem] font-semibold text-brand-strong no-underline hover:underline">
                  What each stage means
                </Link>
              </div>
              <RoadmapSteps roadmap={roadmap.data} compact />
            </div>
          )}
        </div>
      </section>

      {plan.data?.length === 0 && (
        <Notice tone="warn">
          No exercise targets are set yet, so recordings cannot be scored.{' '}
          {me.data?.therapist_name
            ? `${me.data.therapist_name} sets them for you in ArcTrac.`
            : <>Enter the targets your physical therapist gave you on your <Link to="/profile" className="font-medium underline">profile</Link>, or link your therapist there.</>}
        </Notice>
      )}
      {newestFlagged && (
        <Notice tone="danger" role="alert">
          Your latest session asked you to contact your physical therapist before continuing.{' '}
          <Link to={`/sessions/${flagged.id}`} className="font-medium underline">Open that session</Link>
        </Notice>
      )}

      {/* Wide screens: the movement card with practice days beside it, so both are in view at once. */}
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)] xl:items-start">
        <Card
          title="Your movement"
          className="@container"
          action={
            <Segmented
              label="Exercise shown"
              value={exercise}
              onChange={setPicked}
              options={offered.map((e) => ({ value: e, label: exerciseLabel(e) }))}
            />
          }
        >
          {/* The turning figure needs room for its captions, so the numbers and the chart go under it; in a card wide enough, the key sits beside it. */}
          <div className="grid gap-8">
            <div className="flex flex-col gap-5 @lg:flex-row @lg:items-center @lg:gap-7">
              <MotionCloud
                exercise={exercise}
                side={me.data?.affected_side}
                reached={latest?.peak_angle_deg}
                target={target?.target_rom_deg}
                limit={target?.max_rom_deg}
                className="mx-auto aspect-[3/4] w-full max-w-[20rem] shrink-0 @lg:mx-0 @lg:w-[19rem]"
              />
              <div className="min-w-0 flex-1">
                <p className="text-[0.95rem] text-neutral-700">
                  {latest ? `Latest recording, ${fmtDate(latest.recorded_at)}` : 'No analysed recording of this exercise yet.'}
                </p>
                {latest ? (
                  <div className="my-4 grid grid-cols-3 items-end gap-4 border-y border-line py-4 @lg:grid-cols-1 @lg:gap-3.5 @2xl:grid-cols-3">
                    <Stat label="Recovery score" value={latest.recovery_score?.toFixed(0) ?? '–'} unit="/100" />
                    <Stat label="Peak angle" value={latest.peak_angle_deg.toFixed(0)} unit="°" />
                    <Stat label="Target angle" value={target ? target.target_rom_deg : '–'} unit="°" />
                  </div>
                ) : (
                  // Nothing measured yet: the target alone, not a row of dashes.
                  <div className="my-4 border-y border-line py-4">
                    <Stat label="Target angle" value={target ? target.target_rom_deg : '–'} unit="°" />
                  </div>
                )}
                <ScaleKey reached={latest?.peak_angle_deg} target={target?.target_rom_deg} limit={target?.max_rom_deg} />
                {!latest && target && (
                  <div className="mt-5">
                    <ButtonLink to={`/record?exercise=${exercise}`} variant="secondary">
                      <Icon name="record" size={17} />
                      Record this exercise
                    </ButtonLink>
                  </div>
                )}
              </div>
            </div>

            {points.length > 0 && (
              <div className="min-w-0">
                <h3 className="eyebrow mb-2">Recovery score, session by session</h3>
                <ProgressChart points={points} />
              </div>
            )}
          </div>
        </Card>

        <div className="grid gap-6">
          {adherence.data && <AdherenceCard data={adherence.data} />}

          <Card
            title="Recent sessions"
            action={
              <Link to="/sessions" className="font-ui text-[0.8rem] font-semibold text-brand-strong no-underline hover:underline">
                All sessions
              </Link>
            }
          >
            {sessions.data?.length ? (
              <ul className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-1">
                {sessions.data.slice(0, 5).map((s) => (
                  <li key={s.id}>
                    <Link
                      to={`/sessions/${s.id}`}
                      className="flex h-full items-center justify-between gap-3 rounded-lg border border-line bg-white px-3.5 py-2.5 text-ink no-underline transition-colors hover:border-brand/50 hover:bg-brand-soft/40"
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-semibold">{exerciseLabel(s.exercise)}</span>
                        <span className="block truncate text-[0.88rem] text-neutral-600">{fmtDate(s.recorded_at ?? s.created_at)}</span>
                        <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          <StatusBadge status={s.status} />
                          {s.escalated && <Badge tone="danger">Contact PT</Badge>}
                        </span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1.5">
                        {s.recovery_score != null && (
                          <span className="text-right">
                            <span className="block text-[1.35rem] font-semibold leading-none tabular-nums">{s.recovery_score.toFixed(0)}</span>
                            <span className="block font-ui text-[0.68rem] font-semibold text-neutral-500">score</span>
                          </span>
                        )}
                        <Icon name="arrowRight" size={15} className="text-neutral-400" />
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <Empty action={<ButtonLink to="/record">Record your first exercise</ButtonLink>}>
                No sessions yet. Your recordings and what the analysis found will be listed here.
              </Empty>
            )}
          </Card>
        </div>
      </div>
    </div>
  )
}

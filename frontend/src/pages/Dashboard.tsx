import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { api } from '../api/client'
import { useAssistant } from '../assistant/context'
import { EXERCISES, type Exercise } from '../api/types'
import AdherenceCard from '../components/AdherenceCard'
import ArcMotif from '../components/ArcMotif'
import ExerciseFigure, { ScaleKey } from '../components/ExerciseFigure'
import Icon from '../components/Icon'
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

  // The movement card follows the first exercise that has targets, until the patient picks one.
  const [picked, setPicked] = useState<Exercise | null>(null)
  const exercise = picked ?? plan.data?.[0]?.exercise ?? 'flexion'
  const progress = useQuery({ queryKey: ['progress', exercise], queryFn: () => api.progress(exercise) })

  const points = progress.data?.points ?? []
  const latest = points.at(-1)
  const target = plan.data?.find((p) => p.exercise === exercise)
  const stage = roadmap.data?.stages.find((s) => s.key === roadmap.data?.current_stage)
  const week = roadmap.data?.weeks_since_surgery
  const flagged = sessions.data?.find((s) => s.escalated)
  const newestFlagged = flagged && sessions.data?.[0]?.id === flagged.id
  // Offer the exercises that have targets; before any are set, all four.
  const offered = plan.data?.length ? EXERCISES.filter((e) => plan.data.some((p) => p.exercise === e)) : EXERCISES

  return (
    <div className="space-y-8">
      <section className="relative overflow-hidden rounded-2xl border border-sand-line bg-sand shadow-card">
        <ArcMotif onLight className="pointer-events-none absolute -bottom-24 -right-10 hidden w-[26rem] -scale-x-100 sm:block" />
        <div className="relative px-6 py-8 sm:px-10 sm:py-12">
          {week != null && (
            <p className="font-ui text-[0.68rem] font-semibold uppercase tracking-[0.18em] text-sand-strong">
              Week {week} since surgery
            </p>
          )}
          <h1 className="mt-3 text-[2.2rem] font-normal leading-[1.1] tracking-[-0.01em] text-ink sm:text-[2.9rem]">
            Hello, <em className="italic text-navy">{me.data?.display_name ?? '…'}</em>
          </h1>
          <p className="mt-4 max-w-xl text-[1.05rem] leading-relaxed text-neutral-700">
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
          <div className="mt-7 flex flex-wrap gap-3">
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
          <div className="relative border-t border-sand-line bg-white/80 px-6 py-6 sm:px-10 sm:py-7">
            <div className="mb-5 flex items-center justify-between gap-3">
              <h2 className="text-[1.2rem] font-normal text-ink">Recovery roadmap</h2>
              <Link to="/guide" className="font-ui text-[0.8rem] font-semibold text-brand-strong no-underline hover:underline">
                What each stage means
              </Link>
            </div>
            <RoadmapSteps roadmap={roadmap.data} compact />
          </div>
        )}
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

      <Card
        title="Your movement"
        action={
          <Segmented
            label="Exercise shown"
            value={exercise}
            onChange={setPicked}
            options={offered.map((e) => ({ value: e, label: exerciseLabel(e) }))}
          />
        }
      >
        <div className="grid gap-8 lg:grid-cols-[15rem_minmax(0,1fr)]">
          <div className="flex flex-row items-center gap-5 lg:flex-col lg:items-start lg:gap-3">
            <div className="w-40 shrink-0 rounded-2xl bg-neutral-50 p-2 ring-1 ring-line lg:w-full">
              <ExerciseFigure
                scale
                exercise={exercise}
                angle={latest?.peak_angle_deg}
                target={target?.target_rom_deg}
                limit={target?.max_rom_deg}
                className="h-auto w-full"
              />
            </div>
            <div>
              <p className="mb-2 text-[0.95rem] text-neutral-700">
                {latest ? `Latest recording, ${fmtDate(latest.recorded_at)}` : 'No analysed recording of this exercise yet.'}
              </p>
              <ScaleKey reached={latest?.peak_angle_deg} target={target?.target_rom_deg} limit={target?.max_rom_deg} />
            </div>
          </div>

          <div className="min-w-0">
            <div className="mb-5 grid grid-cols-3 items-end gap-4">
              <Stat label="Recovery score" value={latest?.recovery_score?.toFixed(0) ?? '–'} unit="/100" />
              <Stat label="Peak angle" value={latest ? latest.peak_angle_deg.toFixed(0) : '–'} unit="°" />
              <Stat label="Target angle" value={target ? target.target_rom_deg : '–'} unit="°" />
            </div>
            <h3 className="mb-2 eyebrow">
              Recovery score, session by session
            </h3>
            <ProgressChart points={points} />
          </div>
        </div>
      </Card>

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
          <ul className="divide-y divide-line">
            {sessions.data.slice(0, 5).map((s) => (
              <li key={s.id}>
                <Link
                  to={`/sessions/${s.id}`}
                  className="-mx-2 flex items-center justify-between gap-3 rounded-lg px-2 py-3.5 text-ink no-underline transition-colors hover:bg-neutral-50"
                >
                  <span className="min-w-0 truncate">
                    <span className="font-medium">{exerciseLabel(s.exercise)}</span>
                    <span className="ml-2 text-[0.92rem] text-neutral-600">{fmtDate(s.recorded_at ?? s.created_at)}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    {s.escalated && <Badge tone="danger">Contact PT</Badge>}
                    <StatusBadge status={s.status} />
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
  )
}

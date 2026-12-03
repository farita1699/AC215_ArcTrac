import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { api } from '../api/client'
import { useAuth } from '../auth/context'
import ExerciseFigure from '../components/ExerciseFigure'
import RoadmapSteps from '../components/RoadmapSteps'
import { Card, ErrorText, Loading, Notice, PageHeader } from '../components/ui'

const VIEW: Record<string, string> = {
  flexion: 'Side view',
  abduction: 'Front view',
  scaption: 'Front view, arm about 30° forward of the side',
  external_rotation: 'Seen from above',
}
const heading = 'mt-5 font-ui text-[0.72rem] font-semibold uppercase tracking-[0.06em] text-neutral-500'

export default function Guide() {
  const { account } = useAuth()
  const isPatient = account?.role === 'patient'
  const roadmap = useQuery({ queryKey: ['roadmap'], queryFn: api.roadmap })
  const guide = useQuery({ queryKey: ['guide'], queryFn: api.exerciseGuide, staleTime: Infinity })

  return (
    <div className="space-y-6">
      <PageHeader title="Exercise guide" subtitle="The usual stages of recovery after rotator cuff repair, and how to do and record each exercise." />

      <Card title="Recovery roadmap">
        {roadmap.isLoading && <Loading />}
        <ErrorText error={roadmap.error} />
        {roadmap.data && (
          <>
            {isPatient && roadmap.data.weeks_since_surgery == null && (
              <div className="mb-4">
                <Notice>
                  <Link to="/profile" className="font-medium underline">Add your surgery date</Link> on your profile to see
                  which stage you are in.
                </Notice>
              </div>
            )}
            <RoadmapSteps roadmap={roadmap.data} />
            <p className="mt-6 border-t border-line pt-4 text-[0.95rem] leading-relaxed text-neutral-700">{roadmap.data.note}</p>
            <p className="mt-1 text-[0.82rem] italic text-neutral-500">Source: {roadmap.data.source}.</p>
          </>
        )}
      </Card>

      {guide.isLoading && <Loading />}
      <ErrorText error={guide.error} />
      {guide.data && (
        <>
          <Notice tone="warn">{guide.data.note}</Notice>
          <div className="grid gap-6 xl:grid-cols-2">
            {guide.data.exercises.map((e) => (
              <Card key={e.exercise}>
                <div className="flex items-start gap-4">
                  <figure className="w-28 shrink-0 sm:w-32">
                    <div className="rounded-2xl bg-neutral-50 p-1.5 ring-1 ring-line">
                      <ExerciseFigure exercise={e.exercise} className="h-auto w-full" />
                    </div>
                    <figcaption className="mt-1.5 text-center font-ui text-[0.68rem] leading-snug text-neutral-500">{VIEW[e.exercise]}</figcaption>
                  </figure>
                  <div className="min-w-0">
                    <h2 className="text-[1.35rem] font-semibold leading-tight text-ink">{e.name}</h2>
                    <p className="mt-0.5 text-[0.92rem] italic text-neutral-500">{e.clinical_name}</p>
                    <p className="mt-2 leading-relaxed text-neutral-700">{e.summary}</p>
                  </div>
                </div>

                <h3 className={heading}>How to do it</h3>
                <ol className="mt-2 list-decimal space-y-1.5 pl-5 leading-relaxed text-neutral-800 marker:font-semibold marker:text-brand-strong">
                  {e.steps.map((step) => (
                    <li key={step} className="pl-1">{step}</li>
                  ))}
                </ol>

                <h3 className={heading}>Recording it</h3>
                <p className="mt-2 leading-relaxed text-neutral-800">{e.camera} Keep head to hips in the picture.</p>

                <h3 className={heading}>What ArcTrac looks at</h3>
                <dl className="mt-2 space-y-2.5">
                  {e.checks.map((c) => (
                    <div key={c.check}>
                      <dt className="font-semibold text-ink">{c.title}</dt>
                      <dd className="text-[0.95rem] leading-relaxed text-neutral-700">{c.cue}</dd>
                    </div>
                  ))}
                </dl>
              </Card>
            ))}
          </div>
        </>
      )}
    </div>
  )
}

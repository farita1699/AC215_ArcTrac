import { useQuery } from '@tanstack/react-query'
import { useEffect } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { api } from '../api/client'
import { useAuth } from '../auth/context'
import ExerciseFigure from '../components/ExerciseFigure'
import Icon from '../components/Icon'
import RoadmapSteps from '../components/RoadmapSteps'
import { ButtonLink, Card, ErrorText, Loading, Notice, PageHeader } from '../components/ui'

const VIEW: Record<string, string> = {
  flexion: 'Side view',
  abduction: 'Front view',
  scaption: 'Front view, arm about 30° forward of the side',
  external_rotation: 'Seen from above',
}

export default function Guide() {
  const { account } = useAuth()
  const isPatient = account?.role === 'patient'
  const roadmap = useQuery({ queryKey: ['roadmap'], queryFn: api.roadmap })
  const guide = useQuery({ queryKey: ['guide'], queryFn: api.exerciseGuide, staleTime: Infinity })

  // A link that names an exercise ("/guide#scaption", from the Record page) opens on its sheet.
  const { hash } = useLocation()
  const sheets = guide.data
  useEffect(() => {
    if (sheets && hash) document.getElementById(hash.slice(1))?.scrollIntoView()
  }, [sheets, hash])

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

          <nav aria-label="Exercises" className="flex flex-wrap items-center gap-2">
            <span className="eyebrow mr-1">Jump to</span>
            {guide.data.exercises.map((e) => (
              <a
                key={e.exercise}
                href={`#${e.exercise}`}
                className="rounded-full border border-neutral-300 bg-surface px-3 py-1 font-ui text-[0.82rem] font-medium text-neutral-800 no-underline transition-colors hover:border-brand/60 hover:bg-brand-soft/50 hover:text-brand-strong"
              >
                {e.name}
              </a>
            ))}
          </nav>

          {/* One sheet for each exercise. On a wide screen its three parts stand side by side,
              in the same places on every sheet, so two exercises are easy to compare. */}
          <div className="space-y-6">
            {guide.data.exercises.map((e) => (
              <Card key={e.exercise} id={e.exercise} className="scroll-mt-20 @container lg:scroll-mt-6">
                <div className="grid gap-x-10 gap-y-6 @2xl:grid-cols-2 @4xl:grid-cols-[15rem_minmax(0,1fr)_minmax(0,1.2fr)]">
                  <div className="flex items-start gap-4 @2xl:col-span-2 @4xl:col-span-1 @4xl:block">
                    <figure className="w-28 shrink-0 sm:w-32 @4xl:mb-4 @4xl:w-36">
                      <div className="rounded-xl bg-neutral-50 p-1.5 ring-1 ring-line">
                        <ExerciseFigure exercise={e.exercise} className="h-auto w-full" />
                      </div>
                      <figcaption className="mt-1.5 text-center font-ui text-[0.7rem] leading-snug text-neutral-500">{VIEW[e.exercise]}</figcaption>
                    </figure>
                    <div className="min-w-0">
                      <h2 className="text-[1.4rem] font-semibold leading-tight text-ink">{e.name}</h2>
                      <p className="mt-0.5 text-[0.92rem] italic text-neutral-500">{e.clinical_name}</p>
                      <p className="mt-2 leading-relaxed text-neutral-700">{e.summary}</p>
                      {isPatient && (
                        <div className="mt-4">
                          <ButtonLink to={`/record?exercise=${e.exercise}`} variant="secondary">
                            <Icon name="record" size={16} />
                            Record this exercise
                          </ButtonLink>
                        </div>
                      )}
                    </div>
                  </div>

                  <div>
                    <h3 className="eyebrow">How to do it</h3>
                    <ol className="mt-2 list-decimal space-y-1.5 pl-5 leading-relaxed text-neutral-800 marker:font-semibold marker:text-brand-strong">
                      {e.steps.map((step) => (
                        <li key={step} className="pl-1">{step}</li>
                      ))}
                    </ol>

                    <h3 className="eyebrow mt-5">Recording it</h3>
                    <p className="mt-2 leading-relaxed text-neutral-800">{e.camera} Keep head to hips in the picture.</p>
                  </div>

                  <div>
                    <h3 className="eyebrow">What ArcTrac looks at</h3>
                    <dl className="mt-2 divide-y divide-line">
                      {e.checks.map((c) => (
                        <div key={c.check} className="py-2.5 first:pt-0 last:pb-0">
                          <dt className="font-semibold text-ink">{c.title}</dt>
                          <dd className="text-[0.95rem] leading-relaxed text-neutral-700">{c.cue}</dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                </div>
              </Card>
            ))}
          </div>
        </>
      )}
    </div>
  )
}

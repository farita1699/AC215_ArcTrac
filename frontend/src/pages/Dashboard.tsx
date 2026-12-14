import { useState, type CSSProperties, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { api } from '../api/client'
import { EXERCISES, type Exercise, type Roadmap } from '../api/types'
import AdherenceCard from '../components/AdherenceCard'
import PeakChart from '../components/PeakChart'
import { STATUS, exerciseLabel, fmtDate, stageWeeks } from '../components/format'
import { useFullWidth } from '../components/pageFrame'
import { barAt, overlay, sceneExercise, stageFraction, wholeAngle } from './firstLight'
import './first-light.css'
// The artwork of the scene, put into the page as markup: the style sheet moves the classes inside it.
import landscape from './landscape.svg?raw'

/** The half circle the hand travels, from 0 degrees (arm down) to 180 (overhead). */
const ARC = 'M900 558 A170 170 0 0 0 900 218'

const RecordIcon = () => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
    <circle cx="12" cy="12" r="8" />
    <circle cx="12" cy="12" r="3" fill="currentColor" />
  </svg>
)

/** What the opening scene has to show: nothing yet, nothing to be had, the
 *  latest recording, the target (no recording yet), or neither. */
type Scene = 'loading' | 'error' | 'measured' | 'target' | 'new'

function RoadmapCard({ roadmap }: { roadmap: Roadmap }) {
  const here = roadmap.stages.findIndex((s) => s.key === roadmap.current_stage)
  const week = roadmap.weeks_since_surgery ?? 0
  return (
    <section className="fl-card fl-rv fl-card-rm" aria-labelledby="fl-rm-h">
      <div className="fl-head">
        <h2 id="fl-rm-h" className="fl-h2">
          Recovery roadmap
        </h2>
        <Link className="fl-link" to="/guide">
          What each stage means
        </Link>
      </div>
      <ol className="fl-rm" style={{ '--stages': roadmap.stages.length } as CSSProperties}>
        {roadmap.stages.map((s, i) => {
          const state = i < here ? 'done' : i === here ? 'here' : 'ahead'
          const frac = state === 'done' ? 1 : state === 'here' ? stageFraction(s, week) : 0
          return (
            <li key={s.key} data-state={state} aria-current={state === 'here' ? 'step' : undefined} style={{ '--i': i, '--frac': frac } as CSSProperties}>
              <div className="fl-rm-track" aria-hidden="true">
                {state !== 'ahead' && <div className="fl-rm-line" />}
              </div>
              <div className="fl-rm-dot" aria-hidden="true">
                {state === 'done' && (
                  <svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="#FFFFFF" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M4 10.5l4 4 8-9" />
                  </svg>
                )}
              </div>
              {state === 'here' && (
                <div className="fl-rm-here">
                  <b>You are here: week {week}</b>
                  <i aria-hidden="true" />
                </div>
              )}
              <div className="fl-rm-weeks">{stageWeeks(s)}</div>
              <div className="fl-rm-title">{s.title}</div>
            </li>
          )
        })}
      </ol>
      <div className="fl-rm-note">
        <p>{roadmap.stages[here].summary}</p>
        <p>{roadmap.note}</p>
      </div>
    </section>
  )
}

/** The patient's start page, "First light": a scene of a figure at sunrise whose
 *  arm rises, as the page scrolls, to the angle the patient last reached; then
 *  the roadmap, the movement, the practice days and the recent sessions on
 *  cards; then a closing scene that leads to recording. All the motion is in
 *  first-light.css, driven by the scroll position; this file only says what is
 *  there. On a phone, in a short window, or for someone who asked for reduced
 *  motion, the same markup reads from top to bottom. */
export default function Dashboard() {
  useFullWidth()
  const me = useQuery({ queryKey: ['me'], queryFn: api.me })
  const plan = useQuery({ queryKey: ['plan'], queryFn: api.plan })
  const adherence = useQuery({ queryKey: ['adherence'], queryFn: api.adherence })
  const roadmap = useQuery({ queryKey: ['roadmap'], queryFn: api.roadmap })
  const sessions = useQuery({ queryKey: ['sessions'], queryFn: api.sessions })
  // Which exercise to ask about is known once the plan is (or cannot be had).
  const planned = !plan.isPending

  // The scenes show the first exercise in the plan that raises the arm; they do not follow the card's picker.
  const shown = sceneExercise(plan.data)
  const sceneProgress = useQuery({ queryKey: ['progress', shown], queryFn: () => api.progress(shown), enabled: planned })
  // The movement card follows the first exercise that has targets, until the patient picks one.
  const [picked, setPicked] = useState<Exercise | null>(null)
  const exercise = picked ?? plan.data?.[0]?.exercise ?? 'flexion'
  const progress = useQuery({ queryKey: ['progress', exercise], queryFn: () => api.progress(exercise), enabled: planned })

  const name = me.data?.display_name ?? '…'
  const stage = roadmap.data?.stages.find((s) => s.key === roadmap.data?.current_stage)
  const week = roadmap.data?.weeks_since_surgery
  const flagged = sessions.data?.find((s) => s.escalated)
  const newestFlagged = flagged && sessions.data?.[0]?.id === flagged.id
  // Offer the exercises that have targets; before any are set, all four.
  const offered = plan.data?.length ? EXERCISES.filter((e) => plan.data.some((p) => p.exercise === e)) : EXERCISES

  // ---- the scene ----
  const sceneTarget = plan.data?.find((p) => p.exercise === shown)
  const sceneLatest = sceneProgress.data?.points.at(-1)
  const scene: Scene =
    plan.isError || sceneProgress.isError ? 'error' : plan.isPending || sceneProgress.isPending ? 'loading' : sceneLatest ? 'measured' : sceneTarget ? 'target' : 'new'
  const peak = sceneLatest ? wholeAngle(sceneLatest.peak_angle_deg) : null
  const goal = sceneTarget?.target_rom_deg
  const limit = sceneTarget?.max_rom_deg
  const rise = scene === 'measured' ? peak! : scene === 'target' ? wholeAngle(goal!) : scene === 'new' ? 90 : 0
  const marks = overlay({ rise, target: goal, limit })
  const shownName = exerciseLabel(shown)

  // ---- the movement card ----
  const points = progress.data?.points ?? []
  const latest = points.at(-1)
  const target = plan.data?.find((p) => p.exercise === exercise)

  const failed = [me, plan, adherence, roadmap, sessions, sceneProgress, progress].filter((q) => q.isError)
  const recordTo = (source: string) => (sceneTarget ? `/record?source=${source}&exercise=${shown}` : `/record?source=${source}`)

  let readout: ReactNode
  if (scene === 'loading') {
    readout = (
      <p className="fl-status" role="status">
        Loading your recordings…
      </p>
    )
  } else if (scene === 'error') {
    readout = <p className="fl-status">Your recordings could not be loaded.</p>
  } else if (scene === 'new') {
    readout = (
      <div>
        <div className="fl-peak-title">Your range of motion</div>
        <div className="fl-none">No recordings yet</div>
      </div>
    )
  } else {
    readout = (
      <div>
        <div className="fl-peak-title">
          {shownName}, {scene === 'measured' ? 'latest recording' : 'your target'}
        </div>
        {/* The digits are written by the style sheet, from the arm's angle; this says the number they end on. */}
        <div className="fl-num" role="img" aria-label={`${rise} degrees`} />
        <div className="fl-bar">
          {scene === 'measured' && <div className="fl-fill" />}
          {goal != null && <div className="fl-mark fl-mark-target" aria-hidden="true" style={{ left: barAt(goal) }} />}
          {limit != null && <div className="fl-mark fl-mark-limit" aria-hidden="true" style={{ left: barAt(limit) }} />}
        </div>
        {goal != null && (
          <div className="fl-key">
            <span>
              <i className="fl-key-target" aria-hidden="true" />
              Target {goal}°
            </span>
            {limit != null && (
              <span>
                <i className="fl-key-limit" aria-hidden="true" />
                Do not go past {limit}°
              </span>
            )}
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="fl-world" data-state={scene} style={{ '--rise': rise, '--len': Math.max(6, name.length) } as CSSProperties}>
      <div className="fl-stage" aria-hidden="true">
        <div className="fl-sky fl-sky-dawn" />
        <div className="fl-sky fl-sky-day fl-day" />
        <div className="fl-art" dangerouslySetInnerHTML={{ __html: landscape }} />
        {/* The parts that depend on the patient's numbers: the scale, target, limit, measured arc and arm.
            Same viewBox and wrappers as the landscape, so they move with the figure. */}
        <svg className="fl-scene fl-overlay" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" focusable="false">
          <defs>
            <linearGradient id="fl-gArc" gradientUnits="userSpaceOnUse" x1="900" y1="558" x2={marks.arcEnd[0]} y2={marks.arcEnd[1]}>
              <stop offset="0" stopColor="#5B3DF5" />
              <stop offset="0.6" stopColor="#FF6B4A" />
              <stop offset="1" stopColor="#FFC24A" />
            </linearGradient>
          </defs>
          <g className="fl-pan">
            <g className="fl-L fl-L-fore">
              {/* the scale, with a tick every 30 degrees */}
              <path d={ARC} fill="none" stroke="#FFFFFF" strokeOpacity="0.6" strokeWidth="1.5" />
              <path d={ARC} fill="none" stroke="#FFFFFF" strokeOpacity="0.85" strokeWidth="8" strokeDasharray="1.5 28.171" />
              {/* target and limit spokes: closing scene only */}
              <g className="fl-live">
                {marks.target && (
                  <>
                    <line x1="900" y1="388" x2={marks.target.dot[0]} y2={marks.target.dot[1]} stroke="#FFFFFF" strokeWidth="4" strokeLinecap="round" />
                    <line x1="900" y1="388" x2={marks.target.dot[0]} y2={marks.target.dot[1]} stroke="#F59E0B" strokeWidth="2" strokeDasharray="2 6" strokeLinecap="round" />
                  </>
                )}
                {marks.limit && (
                  <>
                    <line x1="900" y1="388" x2={marks.limit.spoke[0]} y2={marks.limit.spoke[1]} stroke="#FFFFFF" strokeWidth="4" strokeLinecap="round" />
                    <line x1="900" y1="388" x2={marks.limit.spoke[0]} y2={marks.limit.spoke[1]} stroke="#E11D48" strokeWidth="2" strokeLinecap="round" />
                  </>
                )}
              </g>
              {/* the measured arc: one unit of dash per degree, uncovered up to the arm */}
              {scene === 'measured' && (
                <g data-part="measured">
                  <path className="fl-arc" pathLength="180" d={ARC} fill="none" stroke="#FFFFFF" strokeOpacity="0.9" strokeWidth="11" strokeLinecap="round" />
                  <path className="fl-arc" pathLength="180" d={ARC} fill="none" stroke="url(#fl-gArc)" strokeWidth="6.5" strokeLinecap="round" />
                </g>
              )}
              {/* limit: a rose tick across the arc. target: a ringed dot on it */}
              {marks.limit && (
                <g data-part="limit">
                  <line x1={marks.limit.tick[0][0]} y1={marks.limit.tick[0][1]} x2={marks.limit.tick[1][0]} y2={marks.limit.tick[1][1]} stroke="#FFFFFF" strokeWidth="9.5" strokeLinecap="round" />
                  <line x1={marks.limit.tick[0][0]} y1={marks.limit.tick[0][1]} x2={marks.limit.tick[1][0]} y2={marks.limit.tick[1][1]} stroke="#E11D48" strokeWidth="5.5" strokeLinecap="round" />
                </g>
              )}
              {marks.target && <circle data-part="target" cx={marks.target.dot[0]} cy={marks.target.dot[1]} r="8" fill="#FFFFFF" stroke="#FFB020" strokeWidth="4.5" />}
              <g className="fl-live">
                {[
                  marks.target && { ...marks.target.label, ink: '#8A4B00' },
                  marks.limit && { ...marks.limit.label, ink: '#BE123C' },
                ].map(
                  (l) =>
                    l && (
                      <g key={l.text} className="fl-lbl" style={{ transformOrigin: `${l.origin[0]}px ${l.origin[1]}px` }}>
                        <rect x={l.x} y={l.y} width={l.width} height="27" rx="13.5" fill="#FFFFFF" />
                        <text x={l.textX} y={l.textY} textAnchor="middle" fill={l.ink} fontSize="13.5" fontWeight="700">
                          {l.text}
                        </text>
                      </g>
                    ),
                )}
              </g>
              {/* the arm: drawn hanging straight down and turned by the style sheet */}
              <g className="fl-arm">
                <g className="fl-rim" transform="translate(2.2,-1)" stroke="#FFD27A" fill="#FFD27A" strokeLinecap="round">
                  <line x1="900" y1="388" x2="900" y2="445" strokeWidth="17" />
                  <line x1="900" y1="445" x2="900" y2="499" strokeWidth="13.5" />
                  <circle cx="900" cy="508" r="8.5" />
                </g>
                <g stroke="#33287A" fill="#33287A" strokeLinecap="round">
                  <line x1="900" y1="388" x2="900" y2="445" strokeWidth="17" />
                  <line x1="900" y1="445" x2="900" y2="499" strokeWidth="13.5" />
                  <circle cx="900" cy="508" r="8.5" />
                </g>
                <polyline points="900,388 900,445 900,499" fill="none" stroke="#FFFFFF" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
                <polyline points="900,388 900,445 900,499" fill="none" stroke="#1B1240" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                <circle cx="900" cy="445" r="5" fill="#FFFFFF" stroke="#1B1240" strokeWidth="2.5" />
                <circle cx="900" cy="499" r="5" fill="#FFFFFF" stroke="#1B1240" strokeWidth="2.5" />
                <circle className="fl-ping" cx="900" cy="558" r="9" fill="none" stroke="#FFFFFF" strokeWidth="2.5" />
                <circle cx="900" cy="558" r="7.5" fill="#FFFFFF" stroke="#1B1240" strokeWidth="3" />
              </g>
              <circle cx="900" cy="388" r="6.5" fill="#FFFFFF" stroke="#1B1240" strokeWidth="2.5" />
            </g>
          </g>
        </svg>
        <div className="fl-wash" />
      </div>

      <div className="fl-rail" aria-hidden="true">
        <i />
      </div>

      <div className="fl-tracks">
        {/* ---- opening scene ---- */}
        <section className="fl-t-hero" aria-label="Where you are today">
          <div className="fl-pin">
            <div className="fl-hero-in">
              <div className="fl-notices">
                {failed.length > 0 && (
                  <div className="fl-notice fl-notice-danger" role="alert">
                    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#BE123C" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <circle cx="12" cy="12" r="9" />
                      <path d="M12 7.5v5M12 16v.3" />
                    </svg>
                    <div>
                      Part of this page could not be loaded: {failed[0].error?.message}{' '}
                      <button type="button" onClick={() => failed.forEach((q) => void q.refetch())}>
                        Try again
                      </button>
                    </div>
                  </div>
                )}
                {plan.data?.length === 0 && (
                  <div className="fl-notice fl-notice-warn">
                    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#B45309" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M12 4l9 16H3z" />
                      <path d="M12 10v4M12 17.2v.3" />
                    </svg>
                    <div>
                      No exercise targets are set yet, so recordings cannot be scored.{' '}
                      {me.data?.therapist_name
                        ? `${me.data.therapist_name} sets them for you in ArcTrac.`
                        : <>Enter the targets your physical therapist gave you on your <Link to="/profile">profile</Link>, or link your therapist there.</>}
                    </div>
                  </div>
                )}
                {newestFlagged && (
                  <div className="fl-notice fl-notice-danger" role="alert">
                    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#BE123C" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <circle cx="12" cy="12" r="9" />
                      <path d="M12 7.5v5M12 16v.3" />
                    </svg>
                    <div>
                      Your latest session asked you to contact your physical therapist before continuing.{' '}
                      <Link to={`/sessions/${flagged.id}`}>Open that session</Link>
                    </div>
                  </div>
                )}
              </div>

              <div className="fl-swap">
                <div className="fl-hello">
                  {week != null && (
                    <div className="fl-week">
                      <span className="fl-week-dot" aria-hidden="true" />
                      Week {week} since surgery
                    </div>
                  )}
                  <h1 className="fl-h1">
                    Hello, <span className="fl-name">{name}</span>
                  </h1>
                  <p className="fl-lede">
                    {stage ? (
                      <>
                        You are in the stage of <strong>{stage.title.toLowerCase()}</strong>.
                      </>
                    ) : me.data && !me.data.surgery_date ? (
                      <>
                        <Link to="/profile">Add your surgery date</Link> to see where you are in recovery.
                      </>
                    ) : (
                      'Record your exercises, see how far your shoulder moves, and keep your physical therapist in the picture.'
                    )}
                    {/* Shown only while the scene follows the scroll. */}
                    {scene === 'measured' && <span className="fl-cine"> Scroll to raise your arm and see how far it moves now.</span>}
                    {scene === 'target' && <span className="fl-cine"> Scroll to see the angle you are working towards.</span>}
                    {scene === 'new' && <span className="fl-cine"> Scroll to begin.</span>}
                  </p>
                </div>

                <div className="fl-peak">
                  {readout}
                  <div className="fl-more">
                    {scene === 'measured' && (
                      <p>
                        Recorded {fmtDate(sceneLatest!.recorded_at)}.
                        {goal != null && (peak! >= goal ? ` You reached your target of ${goal}°.` : ` You are ${goal - peak!}° below your target.`)}
                      </p>
                    )}
                    {scene === 'target' && <p>No analysed recording of this exercise yet.</p>}
                    {scene === 'new' && <p>Record an exercise and ArcTrac measures how far your arm moves.</p>}
                    <div className="fl-actions">
                      <Link className="fl-btn fl-btn-primary" to="/record">
                        <RecordIcon />
                        Record an exercise
                      </Link>
                      <Link className="fl-btn" to="/chat">
                        Ask the assistant
                      </Link>
                    </div>
                  </div>
                </div>
              </div>
            </div>
            <div className="fl-hint" aria-hidden="true">
              <span>
                Scroll
                <svg className="fl-bob" viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M5 7l5 6 5-6" />
                </svg>
              </span>
            </div>
          </div>
        </section>

        {/* ---- content cards ---- */}
        <div className="fl-t-mid">
          {roadmap.data && stage && <RoadmapCard roadmap={roadmap.data} />}

          <section className="fl-card fl-rv-tilt fl-card-mv" aria-labelledby="fl-mv-h">
            <div className="fl-head fl-head-mid">
              <h2 id="fl-mv-h" className="fl-h2">
                Your movement
              </h2>
              <div className="fl-seg" role="group" aria-label="Exercise shown">
                {offered.map((e) => (
                  <button key={e} type="button" aria-pressed={e === exercise} onClick={() => setPicked(e)}>
                    {exerciseLabel(e)}
                  </button>
                ))}
              </div>
            </div>
            <div className="fl-mv">
              <div className="fl-mv-stats">
                <div>
                  <div className="fl-stat-n">
                    {latest?.recovery_score?.toFixed(0) ?? '–'}
                    <small> /100</small>
                  </div>
                  <div className="fl-stat-l">Recovery score</div>
                </div>
                <div>
                  <div className="fl-stat-n fl-stat-peak">{latest ? latest.peak_angle_deg.toFixed(0) : '–'}°</div>
                  <div className="fl-stat-l">Peak angle</div>
                </div>
                <div>
                  <div className="fl-stat-n fl-stat-target">{target ? target.target_rom_deg : '–'}°</div>
                  <div className="fl-stat-l">Target angle</div>
                  {target?.max_rom_deg != null && <div className="fl-stat-limit">Do not go past {target.max_rom_deg}°</div>}
                </div>
              </div>
              <div className="fl-mv-chart">
                {latest ? (
                  <>
                    <h3 className="fl-mv-h3">Peak angle, session by session</h3>
                    <PeakChart exercise={exercise} points={points} target={target?.target_rom_deg} limit={target?.max_rom_deg} />
                    <div className="fl-mv-latest">Latest recording, {fmtDate(latest.recorded_at)}</div>
                  </>
                ) : (
                  <div className="fl-empty">
                    {progress.isError ? (
                      <div className="fl-empty-s">Your recordings could not be loaded.</div>
                    ) : progress.isPending ? (
                      <div className="fl-empty-s">Loading your recordings…</div>
                    ) : (
                      <>
                        <div className="fl-empty-t">No analysed sessions yet.</div>
                        <div className="fl-empty-s">Record one to see progress.</div>
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>
          </section>

          <div className="fl-pair">
            {adherence.data && <AdherenceCard data={adherence.data} look="first-light" />}

            <section className="fl-card fl-rv fl-card-rs" aria-labelledby="fl-rs-h">
              <div className="fl-head">
                <h2 id="fl-rs-h" className="fl-h2 fl-h2-sm">
                  Recent sessions
                </h2>
                <Link className="fl-link" to="/sessions">
                  All sessions
                </Link>
              </div>
              {sessions.isError ? (
                <p className="fl-status">Your sessions could not be loaded.</p>
              ) : sessions.isPending ? (
                <p className="fl-status">Loading your sessions…</p>
              ) : sessions.data.length ? (
                <ul className="fl-rows">
                  {sessions.data.slice(0, 5).map((s) => (
                    <li key={s.id}>
                      <Link className="fl-row" to={`/sessions/${s.id}`}>
                        <span className="fl-row-what">
                          <span className="fl-row-name">{exerciseLabel(s.exercise)}</span>
                          <span className="fl-row-date">{fmtDate(s.recorded_at ?? s.created_at)}</span>
                        </span>
                        {s.recovery_score != null ? (
                          <span className="fl-row-score">
                            <span className="fl-row-track">
                              <span className="fl-row-fill" style={{ width: `${Math.min(100, Math.max(0, s.recovery_score))}%` }} />
                            </span>
                            <span className="fl-row-words">
                              Recovery score <strong>{s.recovery_score.toFixed(0)}</strong> of 100
                            </span>
                          </span>
                        ) : (
                          <span className="fl-row-score">No score yet</span>
                        )}
                        <span className="fl-row-badges">
                          {s.escalated && <span className="fl-badge fl-badge-danger">Contact PT</span>}
                          <span className={`fl-badge fl-badge-${STATUS[s.status].tone}`}>{STATUS[s.status].label}</span>
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="fl-first">
                  <p>No sessions yet. Your recordings and what the analysis found will be listed here.</p>
                  <div>
                    <Link className="fl-btn fl-btn-primary" to="/record">
                      Record your first exercise
                    </Link>
                  </div>
                </div>
              )}
            </section>
          </div>
        </div>

        {/* ---- closing scene ---- */}
        <section className="fl-t-fin" aria-labelledby="fl-fin-h">
          <div className="fl-pin">
            <h2 id="fl-fin-h" className="fl-fhead">
              {sceneTarget ? (
                <>
                  Ready for
                  <br />
                  today’s set?
                </>
              ) : planned && !plan.isError ? (
                <>
                  Ready for your
                  <br />
                  first recording?
                </>
              ) : (
                'Ready to record?'
              )}
            </h2>

            <div className="fl-vf" aria-hidden="true">
              <i />
              <i />
              <i />
              <i />
            </div>

            {/* With targets for the exercise: a preview of the live-coaching screen. */}
            {sceneTarget && (
              <>
                <div className="fl-hud">
                  <div className="fl-hud-ring">
                    <svg viewBox="0 0 96 96" width="84" height="84" aria-hidden="true">
                      <circle cx="48" cy="48" r="40" fill="none" stroke="#ECE7FA" strokeWidth="9" />
                    </svg>
                    <b>0</b>
                  </div>
                  <div>
                    <div className="fl-hud-t">of {sceneTarget.target_reps} repetitions</div>
                    <div className="fl-hud-s">Live coaching, {shownName.toLowerCase()}</div>
                  </div>
                </div>
                <div className="fl-hud fl-hud-angle" aria-hidden="true">
                  <div className="fl-num" />
                  <div className="fl-hud-s">Shoulder angle, as live coaching shows it</div>
                </div>
                <div className="fl-cue-wrap" aria-hidden="true">
                  <div className="fl-cue">
                    <span className="fl-cue-tag">
                      <i />
                      Set-up
                    </span>
                    <span className="fl-cue-text">Raise your arm when you are ready.</span>
                  </div>
                </div>
              </>
            )}

            <div className="fl-cta-wrap">
              <div className="fl-cta">
                {sceneTarget && (
                  <Link className="fl-btn fl-btn-primary fl-btn-lg" to={recordTo('live')}>
                    <RecordIcon />
                    Start live coaching
                  </Link>
                )}
                <Link className={sceneTarget ? 'fl-btn fl-btn-lg fl-btn-alt' : 'fl-btn fl-btn-primary fl-btn-lg'} to={recordTo('camera')}>
                  {!sceneTarget && <RecordIcon />}
                  Use the camera
                </Link>
                <Link className="fl-btn fl-btn-lg fl-btn-alt" to={recordTo('file')}>
                  Upload a video file
                </Link>
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  )
}

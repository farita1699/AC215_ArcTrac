import { screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { api } from '../api/client'
import { AssistantContext } from '../assistant/context'
import type { Adherence, ExercisePlan, Patient, ProgressPoint, Roadmap, SessionSummary } from '../api/types'
import { fmtDate } from '../components/format'
import { makeAdherence, makePatient, makePlan, makeRoadmap, makeSummary } from '../test/fixtures'
import { renderApp } from '../test/render'
import Dashboard from './Dashboard'

const flexionPoints: ProgressPoint[] = [
  { session_id: 1, exercise: 'flexion', recorded_at: '2026-11-24T14:30:00Z', peak_angle_deg: 112.2, recovery_score: 70.4 },
  { session_id: 2, exercise: 'flexion', recorded_at: '2026-12-01T14:30:00Z', peak_angle_deg: 127.6, recovery_score: 82.4 },
]

interface Served {
  me: Patient
  plan: ExercisePlan[]
  adherence: Adherence
  roadmap: Roadmap
  sessions: SessionSummary[]
  points: ProgressPoint[]
}

/** Renders the dashboard with the server answering from `over` (a typical patient by default). */
function show(over: Partial<Served> = {}, assistant: { open: () => void } | null = null) {
  const served: Served = {
    me: makePatient(),
    plan: [makePlan({ exercise: 'flexion' }), makePlan({ id: 2, exercise: 'abduction', target_rom_deg: 120, max_rom_deg: null })],
    adherence: makeAdherence({ '2026-12-01': 1 }),
    roadmap: makeRoadmap(),
    sessions: [makeSummary()],
    points: flexionPoints,
    ...over,
  }
  vi.spyOn(api, 'me').mockResolvedValue(served.me)
  vi.spyOn(api, 'plan').mockResolvedValue(served.plan)
  vi.spyOn(api, 'adherence').mockResolvedValue(served.adherence)
  vi.spyOn(api, 'roadmap').mockResolvedValue(served.roadmap)
  vi.spyOn(api, 'sessions').mockResolvedValue(served.sessions)
  const progress = vi
    .spyOn(api, 'progress')
    .mockImplementation(async (exercise) => ({ points: served.points.filter((p) => p.exercise === exercise) }))
  const page = assistant ? <AssistantContext.Provider value={assistant}><Dashboard /></AssistantContext.Provider> : <Dashboard />
  return { ...renderApp(page), progress }
}

const card = (title: string) => screen.getByRole('heading', { name: title }).closest('section') as HTMLElement
const stat = (label: string) => screen.getByText(label).parentElement as HTMLElement

describe('the greeting', () => {
  it('greets the patient by name with the week and stage of recovery', async () => {
    show()
    expect(await screen.findByRole('heading', { level: 1, name: 'Hello, Maria Lopez' })).toBeInTheDocument()
    expect(await screen.findByText('Week 7 since surgery')).toBeInTheDocument()
    expect(screen.getByText('active motion').parentElement).toHaveTextContent(
      'You are in the stage of active motion. You start to lift the arm yourself.',
    )
  })

  it('shows the roadmap with the current stage marked', async () => {
    show()
    expect(await screen.findByRole('heading', { name: 'Recovery roadmap' })).toBeInTheDocument()
    expect(screen.getByText('You are here: week 7')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'What each stage means' })).toHaveAttribute('href', '/guide')
  })

  it('asks for the surgery date when it is missing', async () => {
    show({
      me: makePatient({ surgery_date: null }),
      roadmap: makeRoadmap({ surgery_date: null, weeks_since_surgery: null, current_stage: null }),
    })
    expect(await screen.findByRole('link', { name: 'Add your surgery date' })).toHaveAttribute('href', '/profile')
    expect(screen.queryByText(/since surgery/)).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Recovery roadmap' })).not.toBeInTheDocument()
  })

  it('falls back to a general line when the stage is not known', async () => {
    show({ roadmap: makeRoadmap({ current_stage: null, weeks_since_surgery: null }) })
    await screen.findByRole('heading', { name: 'Hello, Maria Lopez' })
    expect(
      screen.getByText('Record your exercises, see how far your shoulder moves, and keep your physical therapist in the picture.'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Add your surgery date' })).not.toBeInTheDocument()
  })

  it('leads to recording and opens the assistant', async () => {
    const open = vi.fn()
    const { user } = show({}, { open })
    expect(screen.getByRole('link', { name: 'Record an exercise' })).toHaveAttribute('href', '/record')
    await user.click(screen.getByRole('button', { name: 'Ask the assistant' }))
    expect(open).toHaveBeenCalledOnce()
  })

  it('offers no assistant button where there is no assistant', () => {
    show()
    expect(screen.queryByRole('button', { name: 'Ask the assistant' })).not.toBeInTheDocument()
  })
})

describe('notices', () => {
  it('says how to set targets when there are none', async () => {
    show({ plan: [] })
    const notice = await screen.findByText(/No exercise targets are set yet, so recordings cannot be scored\./)
    expect(within(notice).getByRole('link', { name: 'profile' })).toHaveAttribute('href', '/profile')
  })

  it('says the linked therapist sets the targets', async () => {
    show({ plan: [], me: makePatient({ therapist_name: 'Dr. Alex Chen' }) })
    expect(await screen.findByText(/Dr\. Alex Chen sets them for you in ArcTrac\./)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'profile' })).not.toBeInTheDocument()
  })

  it('has no such notice when targets are set', async () => {
    show()
    await screen.findByRole('heading', { name: 'Hello, Maria Lopez' })
    expect(screen.queryByText(/No exercise targets are set yet/)).not.toBeInTheDocument()
  })

  it('warns when the latest session said to contact the physical therapist', async () => {
    show({ sessions: [makeSummary({ id: 9, escalated: true }), makeSummary({ id: 8 })] })
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Your latest session asked you to contact your physical therapist before continuing.')
    expect(within(alert).getByRole('link', { name: 'Open that session' })).toHaveAttribute('href', '/sessions/9')
  })

  it('does not warn about a flagged session once a newer one exists', async () => {
    show({ sessions: [makeSummary({ id: 9 }), makeSummary({ id: 8, escalated: true })] })
    await screen.findByRole('heading', { name: 'Recent sessions' })
    await within(card('Recent sessions')).findAllByRole('listitem')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})

describe('the movement card', () => {
  it('opens on the exercise analysed last, so that there is something to see', async () => {
    const { progress } = show({ sessions: [makeSummary({ id: 4, exercise: 'abduction' }), makeSummary({ id: 3 })] })
    const choice = await screen.findByRole('group', { name: 'Exercise shown' })
    expect(await within(choice).findByRole('button', { name: 'Abduction' })).toHaveAttribute('aria-pressed', 'true')
    // Asked for once it is known which exercise that is, and for no other.
    expect(progress.mock.calls).toEqual([['abduction']])
  })

  it('passes over a recording still being analysed, or of an exercise without targets', async () => {
    show({
      sessions: [
        makeSummary({ id: 5, exercise: 'abduction', status: 'processing', recovery_score: null }),
        makeSummary({ id: 4, exercise: 'scaption' }),
        makeSummary({ id: 3 }),
      ],
    })
    await screen.findByText(/^Latest recording/)
    expect(screen.getByRole('button', { name: 'Flexion' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('offers the exercises that have targets and, before any recording, starts on the first', async () => {
    show({ sessions: [], points: [] })
    const choice = await screen.findByRole('group', { name: 'Exercise shown' })
    await within(choice).findByRole('button', { name: 'Abduction' })
    expect(within(choice).getAllByRole('button').map((b) => b.textContent)).toEqual(['Flexion', 'Abduction'])
    expect(within(choice).getByRole('button', { name: 'Flexion' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('offers all four exercises before any targets are set', async () => {
    show({ plan: [] })
    await screen.findByText(/No exercise targets are set yet/)
    const choice = screen.getByRole('group', { name: 'Exercise shown' })
    expect(within(choice).getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Flexion',
      'Abduction',
      'Scaption',
      'External rotation',
    ])
  })

  it('shows the latest recording against the target', async () => {
    show()
    expect(await screen.findByText(`Latest recording, ${fmtDate('2026-12-01T14:30:00Z')}`)).toBeInTheDocument()
    expect(stat('Recovery score')).toHaveTextContent('82/100')
    expect(stat('Peak angle')).toHaveTextContent('128°')
    expect(stat('Target angle')).toHaveTextContent('150°')
    expect(
      screen.getByRole('img', { name: 'The arm raised forward, a turning figure of points: reached 128°, target 150°, limit 160°' }),
    ).toBeInTheDocument()
    const movement = card('Your movement')
    expect(within(movement).getByText('Do not go past')).toHaveTextContent('Do not go past 160°')
    // the progress chart, one date per session
    expect(within(movement).getByText('Nov 24')).toBeInTheDocument()
    expect(within(movement).getByText('Dec 1')).toBeInTheDocument()
  })

  it('loads the other exercise when it is chosen', async () => {
    const { user, progress } = show()
    await screen.findByText(/^Latest recording/)
    await user.click(screen.getByRole('button', { name: 'Abduction' }))

    expect(progress).toHaveBeenLastCalledWith('abduction')
    expect(screen.getByRole('button', { name: 'Abduction' })).toHaveAttribute('aria-pressed', 'true')
    expect(await screen.findByText('No analysed recording of this exercise yet.')).toBeInTheDocument()
    // The target and the way to record it, not a row of dashes and an empty chart.
    expect(stat('Target angle')).toHaveTextContent('120°')
    expect(screen.queryByText('Recovery score')).not.toBeInTheDocument()
    expect(screen.queryByText('Peak angle')).not.toBeInTheDocument()
    expect(screen.queryByText('Recovery score, session by session')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Record this exercise' })).toHaveAttribute('href', '/record?exercise=abduction')
    expect(screen.getByRole('img', { name: 'The arm raised out to the side, a turning figure of points, target 120°' })).toBeInTheDocument()
  })
})

describe('practice days', () => {
  it('shows the practice days once they are known', async () => {
    show()
    expect(await screen.findByRole('heading', { name: 'Practice days' })).toBeInTheDocument()
    expect(screen.getByText('of 4 days this week')).toBeInTheDocument()
    expect(screen.getByText(/The goal is your weekly number of practice days/)).toBeInTheDocument()
  })
})

describe('recent sessions', () => {
  it('lists the five newest sessions with their status', async () => {
    const sessions = [
      makeSummary({ id: 16, exercise: 'abduction', recorded_at: '2026-12-02T14:00:00Z', escalated: true }),
      makeSummary({ id: 15, status: 'needs_retake', recorded_at: null, created_at: '2026-12-01T15:00:00Z' }),
      makeSummary({ id: 14, status: 'processing', recovery_score: null }),
      makeSummary({ id: 13 }),
      makeSummary({ id: 12 }),
      makeSummary({ id: 11, exercise: 'scaption' }),
    ]
    show({ sessions })
    const rows = await within(card('Recent sessions')).findAllByRole('listitem')
    expect(rows).toHaveLength(5)

    expect(within(rows[0]).getByRole('link')).toHaveAttribute('href', '/sessions/16')
    expect(rows[0]).toHaveTextContent(`Abduction${fmtDate('2026-12-02T14:00:00Z')}`)
    expect(within(rows[0]).getByText('Contact PT')).toBeInTheDocument()
    expect(within(rows[0]).getByText('Complete')).toBeInTheDocument()
    expect(rows[0]).toHaveTextContent(/82\s*score/)
    // A session that has no score yet shows none.
    expect(rows[2]).not.toHaveTextContent('score')

    // Without a recording time, the upload time is shown.
    expect(rows[1]).toHaveTextContent(fmtDate('2026-12-01T15:00:00Z'))
    expect(within(rows[1]).getByText('Retake needed')).toBeInTheDocument()
    expect(within(rows[1]).queryByText('Contact PT')).not.toBeInTheDocument()
    expect(within(rows[2]).getByText('Processing')).toBeInTheDocument()
    expect(screen.queryByText('Scaption')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'All sessions' })).toHaveAttribute('href', '/sessions')
  })

  it('invites a first recording when there are none', async () => {
    show({ sessions: [] })
    expect(
      await screen.findByText('No sessions yet. Your recordings and what the analysis found will be listed here.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Record your first exercise' })).toHaveAttribute('href', '/record')
  })
})

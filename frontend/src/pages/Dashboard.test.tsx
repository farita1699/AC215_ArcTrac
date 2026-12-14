import { screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ApiError, api } from '../api/client'
import type { Adherence, ExercisePlan, Patient, ProgressPoint, Roadmap, SessionSummary } from '../api/types'
import { fmtDate } from '../components/format'
import { makeAdherence, makePatient, makePlan, makeRoadmap, makeSummary } from '../test/fixtures'
import { renderApp } from '../test/render'
import Dashboard from './Dashboard'
import { polar } from './firstLight'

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

/** A request that is never answered. */
const never = <T,>() => new Promise<T>(() => {})
const down = () => new ApiError(500, 'The server had a problem.')

/** Renders the dashboard with the server answering from `over` (a typical
 *  patient by default). `rig` changes single answers before the page asks. */
function show(over: Partial<Served> = {}, rig: () => void = () => {}) {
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
  rig()
  return { ...renderApp(<Dashboard />), progress }
}

const card = (title: string) => screen.getByRole('heading', { name: title }).closest('section') as HTMLElement
const stat = (label: string) => screen.getByText(label).parentElement as HTMLElement
const world = (container: HTMLElement) => container.querySelector('.fl-world') as HTMLElement
/** The opening scene, once it shows `state`. */
async function scene(container: HTMLElement, state: string) {
  await waitFor(() => expect(world(container)).toHaveAttribute('data-state', state))
  return within(screen.getByRole('region', { name: 'Where you are today' }))
}
const closing = () => within(screen.getByRole('heading', { level: 2, name: /^Ready / }).closest('section') as HTMLElement)

describe('the greeting', () => {
  it('greets the patient by name with the week and stage of recovery', async () => {
    show()
    expect(await screen.findByRole('heading', { level: 1, name: 'Hello, Maria Lopez' })).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(await screen.findByText('Week 7 since surgery')).toBeInTheDocument()
    expect(screen.getByText('active motion').parentElement).toHaveTextContent(/^You are in the stage of active motion\./)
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
      screen.getByText(/^Record your exercises, see how far your shoulder moves, and keep your physical therapist in the picture\./),
    ).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Add your surgery date' })).not.toBeInTheDocument()
  })

  it('leads to recording and to the assistant', () => {
    show()
    expect(screen.getByRole('link', { name: 'Record an exercise' })).toHaveAttribute('href', '/record')
    expect(screen.getByRole('link', { name: 'Ask the assistant' })).toHaveAttribute('href', '/chat')
  })

  it('tells the scene how long the name is, and never less than six letters', async () => {
    const { container } = show({ me: makePatient({ display_name: 'Al' }) })
    // Until the name is known, a placeholder stands in for it.
    expect(screen.getByRole('heading', { level: 1, name: 'Hello, …' })).toBeInTheDocument()
    expect(world(container).style.getPropertyValue('--len')).toBe('6')
    await screen.findByRole('heading', { level: 1, name: 'Hello, Al' })
    expect(world(container).style.getPropertyValue('--len')).toBe('6')
  })

  it('gives the scene the length of a longer name', async () => {
    const { container } = show()
    await screen.findByRole('heading', { level: 1, name: 'Hello, Maria Lopez' })
    expect(world(container).style.getPropertyValue('--len')).toBe('11')
  })
})

describe('the opening scene', () => {
  it('keeps the drawing away from screen readers', () => {
    const { container } = show()
    expect(container.querySelector('.fl-stage')).toHaveAttribute('aria-hidden', 'true')
    // The artwork is there as markup, so that the style sheet can move its parts.
    expect(container.querySelector('.fl-stage .fl-art svg')).toBeInTheDocument()
    expect(container.querySelector('.fl-stage .fl-overlay .fl-arm')).toBeInTheDocument()
  })

  it('raises the arm to the angle of the latest recording', async () => {
    const { container } = show()
    const hero = await scene(container, 'measured')
    expect(world(container).style.getPropertyValue('--rise')).toBe('128')
    expect(hero.getByText('Flexion, latest recording')).toBeInTheDocument()
    expect(hero.getByRole('img', { name: '128 degrees' })).toBeInTheDocument()
    expect(hero.getByText(/^Recorded /)).toHaveTextContent(`Recorded ${fmtDate('2026-12-01T14:30:00Z')}. You are 22° below your target.`)
    expect(hero.getByText('Target 150°')).toBeInTheDocument()
    expect(hero.getByText('Do not go past 160°')).toBeInTheDocument()
    expect(hero.getByText(/Scroll to raise your arm and see how far it moves now\./)).toBeInTheDocument()

    // The bar under the number: filled to the angle, with the target and the limit marked on it.
    expect(container.querySelector('.fl-bar .fl-fill')).toBeInTheDocument()
    expect(container.querySelector('.fl-mark-target')).toHaveStyle({ left: '83.3%' })
    expect(container.querySelector('.fl-mark-limit')).toHaveStyle({ left: '88.9%' })
  })

  it('draws the measured arc, the target and the limit where the numbers put them', async () => {
    const { container } = show()
    await scene(container, 'measured')
    const drawing = container.querySelector('.fl-overlay') as SVGElement
    expect(drawing.querySelectorAll('[data-part="measured"] path.fl-arc')).toHaveLength(2)

    const [x, y] = polar(150)
    const target = drawing.querySelector('[data-part="target"]') as SVGElement
    expect(target).toHaveAttribute('cx', String(x))
    expect(target).toHaveAttribute('cy', String(y))

    const tick = drawing.querySelector('[data-part="limit"] line') as SVGElement
    expect([tick.getAttribute('x1'), tick.getAttribute('y1')]).toEqual(polar(160, 157).map(String))
    expect([tick.getAttribute('x2'), tick.getAttribute('y2')]).toEqual(polar(160, 186).map(String))

    // The colours of the arc end at the angle reached.
    const [endX, endY] = polar(128)
    const gradient = drawing.querySelector('linearGradient') as SVGElement
    expect(gradient).toHaveAttribute('x2', String(endX))
    expect(gradient).toHaveAttribute('y2', String(endY))
    expect([...drawing.querySelectorAll('.fl-lbl text')].map((t) => t.textContent)).toEqual(['Target 150°', 'Limit 160°'])
  })

  it('says when the target has been reached', async () => {
    const { container } = show({ points: [{ ...flexionPoints[1], peak_angle_deg: 150.4 }] })
    const hero = await scene(container, 'measured')
    expect(hero.getByText(/^Recorded /)).toHaveTextContent('You reached your target of 150°.')
    expect(world(container).style.getPropertyValue('--rise')).toBe('150')
  })

  it('shows a recording without a target on its own', async () => {
    // Targets for another exercise only: flexion has recordings and nothing to compare them with.
    const { container } = show({ plan: [makePlan({ exercise: 'external_rotation' })] })
    const hero = await scene(container, 'measured')
    expect(hero.getByText(/^Recorded /)).toHaveTextContent(new RegExp(`^Recorded ${fmtDate('2026-12-01T14:30:00Z')}\\.$`))
    expect(hero.queryByText(/^Target /)).not.toBeInTheDocument()
    expect(container.querySelector('.fl-mark')).not.toBeInTheDocument()
    expect(container.querySelector('[data-part="target"]')).not.toBeInTheDocument()
    expect(container.querySelector('[data-part="limit"]')).not.toBeInTheDocument()
  })

  it('raises the arm to the target when nothing has been recorded yet', async () => {
    const { container } = show({ points: [] })
    const hero = await scene(container, 'target')
    expect(world(container).style.getPropertyValue('--rise')).toBe('150')
    expect(hero.getByText('Flexion, your target')).toBeInTheDocument()
    expect(hero.getByRole('img', { name: '150 degrees' })).toBeInTheDocument()
    expect(hero.getByText('No analysed recording of this exercise yet.')).toBeInTheDocument()
    expect(hero.getByText(/Scroll to see the angle you are working towards\./)).toBeInTheDocument()
    // No arc and no filled bar: nothing was measured.
    expect(container.querySelector('[data-part="measured"]')).not.toBeInTheDocument()
    expect(container.querySelector('.fl-bar .fl-fill')).not.toBeInTheDocument()
    expect(container.querySelector('[data-part="target"]')).toBeInTheDocument()
  })

  it('leaves the limit out when the plan has none', async () => {
    const { container } = show({ plan: [makePlan({ exercise: 'abduction', target_rom_deg: 120, max_rom_deg: null })], points: [] })
    const hero = await scene(container, 'target')
    expect(hero.getByText('Abduction, your target')).toBeInTheDocument()
    expect(hero.getByText('Target 120°')).toBeInTheDocument()
    expect(hero.queryByText(/^Do not go past/)).not.toBeInTheDocument()
    expect(container.querySelector('.fl-mark-limit')).not.toBeInTheDocument()
    expect(container.querySelector('[data-part="limit"]')).not.toBeInTheDocument()
  })

  it('holds the arm level for a patient with no targets and no recordings', async () => {
    const { container } = show({ plan: [], points: [], sessions: [] })
    const hero = await scene(container, 'new')
    expect(world(container).style.getPropertyValue('--rise')).toBe('90')
    expect(hero.getByText('Your range of motion')).toBeInTheDocument()
    expect(hero.getByText('No recordings yet')).toBeInTheDocument()
    expect(hero.getByText('Record an exercise and ArcTrac measures how far your arm moves.')).toBeInTheDocument()
    expect(hero.getByText(/Scroll to begin\./)).toBeInTheDocument()
    // No number is made up.
    expect(hero.queryByRole('img')).not.toBeInTheDocument()
    expect(container.querySelector('[data-part]')).not.toBeInTheDocument()
  })

  it('shows the first exercise in the plan that raises the arm', async () => {
    const { container, progress } = show({
      plan: [makePlan({ exercise: 'external_rotation' }), makePlan({ id: 2, exercise: 'scaption', target_rom_deg: 100, max_rom_deg: null })],
      points: [],
    })
    const hero = await scene(container, 'target')
    expect(hero.getByText('Scaption, your target')).toBeInTheDocument()
    expect(progress).toHaveBeenCalledWith('scaption')
  })

  it('does not follow the exercise picked on the movement card', async () => {
    const { container, user } = show()
    const hero = await scene(container, 'measured')
    await user.click(screen.getByRole('button', { name: 'Abduction' }))
    await screen.findByText('No analysed sessions yet.')
    expect(hero.getByText('Flexion, latest recording')).toBeInTheDocument()
    expect(world(container).style.getPropertyValue('--rise')).toBe('128')
  })
})

describe('while the page loads', () => {
  it('rests at dawn with the greeting, and shows no numbers', async () => {
    const { container, progress } = show({}, () => {
      vi.spyOn(api, 'plan').mockReturnValue(never())
      vi.spyOn(api, 'sessions').mockReturnValue(never())
    })
    expect(await screen.findByRole('heading', { level: 1, name: 'Hello, Maria Lopez' })).toBeInTheDocument()
    expect(world(container)).toHaveAttribute('data-state', 'loading')
    expect(world(container).style.getPropertyValue('--rise')).toBe('0')
    expect(screen.getByRole('status')).toHaveTextContent('Loading your recordings…')
    expect(screen.queryByRole('img', { name: /degrees/ })).not.toBeInTheDocument()
    expect(container.querySelector('[data-part]')).not.toBeInTheDocument()
    // Which exercise to ask about is not known before the plan is.
    expect(progress).not.toHaveBeenCalled()

    expect(within(card('Your movement')).getByText('Loading your recordings…')).toBeInTheDocument()
    expect(stat('Target angle')).toHaveTextContent('–°')
    expect(within(card('Recent sessions')).getByText('Loading your sessions…')).toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: 'Practice days' })).toBeInTheDocument()

    expect(screen.getByRole('heading', { level: 2, name: 'Ready to record?' })).toBeInTheDocument()
    expect(closing().getByRole('link', { name: 'Use the camera' })).toHaveAttribute('href', '/record?source=camera')
    expect(closing().queryByRole('link', { name: 'Start live coaching' })).not.toBeInTheDocument()
  })

  it('waits for the recordings once the plan is known', async () => {
    const { container } = show({}, () => vi.spyOn(api, 'progress').mockReturnValue(never()))
    await screen.findByText('Target 150°')
    expect(world(container)).toHaveAttribute('data-state', 'loading')
    expect(screen.getByRole('status')).toHaveTextContent('Loading your recordings…')
  })
})

describe('when something cannot be loaded', () => {
  it('says so, shows no numbers, and loads again on request', async () => {
    const { container, user } = show({}, () => vi.spyOn(api, 'progress').mockRejectedValueOnce(down()))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Part of this page could not be loaded: The server had a problem.')
    expect(world(container)).toHaveAttribute('data-state', 'error')
    expect(world(container).style.getPropertyValue('--rise')).toBe('0')
    expect(screen.getAllByText('Your recordings could not be loaded.')).toHaveLength(2)
    expect(screen.queryByRole('img', { name: /degrees/ })).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'Hello, Maria Lopez' })).toBeInTheDocument()

    await user.click(within(alert).getByRole('button', { name: 'Try again' }))
    await scene(container, 'measured')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByRole('img', { name: '128 degrees' })).toBeInTheDocument()
  })

  it('still offers recording when the plan cannot be loaded', async () => {
    const { container } = show({}, () => vi.spyOn(api, 'plan').mockRejectedValue(down()))
    await scene(container, 'error')
    expect(screen.getByRole('alert')).toHaveTextContent('Part of this page could not be loaded: The server had a problem.')
    expect(screen.queryByText(/No exercise targets are set yet/)).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'Ready to record?' })).toBeInTheDocument()
    expect(closing().getByRole('link', { name: 'Upload a video file' })).toHaveAttribute('href', '/record?source=file')
  })

  it('says when the sessions are what is missing, and keeps the rest', async () => {
    const { container } = show({}, () => vi.spyOn(api, 'sessions').mockRejectedValue(down()))
    await scene(container, 'measured')
    expect(await within(card('Recent sessions')).findByText('Your sessions could not be loaded.')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('Part of this page could not be loaded')
    expect(screen.getByRole('img', { name: '128 degrees' })).toBeInTheDocument()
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

describe('the roadmap', () => {
  it('shows the stages with the current one marked once', async () => {
    show()
    expect(await screen.findByRole('heading', { name: 'Recovery roadmap' })).toBeInTheDocument()
    expect(screen.getAllByText('You are here: week 7')).toHaveLength(1)
    expect(screen.getByRole('link', { name: 'What each stage means' })).toHaveAttribute('href', '/guide')

    const stages = within(card('Recovery roadmap')).getAllByRole('listitem')
    expect(stages.map((li) => li.getAttribute('data-state'))).toEqual(['done', 'here', 'ahead', 'ahead'])
    expect(stages.map((li) => li.getAttribute('aria-current'))).toEqual([null, 'step', null, null])
    // How much of each stage is behind the patient, and the order the stages come in.
    expect(stages.map((li) => li.style.getPropertyValue('--frac'))).toEqual(['1', '0.167', '0', '0'])
    expect(stages.map((li) => li.style.getPropertyValue('--i'))).toEqual(['0', '1', '2', '3'])
    expect(stages[1]).toHaveTextContent('You are here: week 7')
    expect(stages[1]).toHaveTextContent('Weeks 6 to 12Active motion')
    expect(stages[3]).toHaveTextContent('From week 20Return to activity')
  })

  it('says what the current stage is about, and that the pace can differ', async () => {
    show()
    await screen.findByRole('heading', { name: 'Recovery roadmap' })
    const roadmap = within(card('Recovery roadmap'))
    expect(roadmap.getByText('You start to lift the arm yourself.')).toBeInTheDocument()
    expect(roadmap.getByText('Your surgeon may set a different pace.')).toBeInTheDocument()
  })
})

describe('the movement card', () => {
  it('offers the exercises that have targets and starts on the first', async () => {
    show()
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
    expect(stat('Recovery score')).toHaveTextContent('82 /100')
    expect(stat('Peak angle')).toHaveTextContent('128°')
    // The words are on the page once, with the number beside them.
    expect(screen.getAllByText('Target angle')).toHaveLength(1)
    expect(stat('Target angle')).toHaveTextContent('150°')
    expect(stat('Target angle')).toHaveTextContent('Do not go past 160°')

    // The chart of the peak angle, with the target and the limit drawn across it.
    const movement = within(card('Your movement'))
    expect(movement.getByRole('heading', { level: 3, name: 'Peak angle, session by session' })).toBeInTheDocument()
    const chart = movement.getByRole('img', {
      name: 'Peak flexion angle in 2 recordings, from 112 degrees on Nov 24 to 128 degrees on Dec 1. Target 150 degrees. Do not go past 160 degrees.',
    })
    expect(within(chart).getByText('Nov 24')).toBeInTheDocument()
    expect(within(chart).getByText('Dec 1')).toBeInTheDocument()
    expect(chart.querySelector('[data-mark="target"]')).toHaveTextContent('Target 150°')
    expect(chart.querySelector('[data-mark="limit"]')).toHaveTextContent('Do not go past 160°')
  })

  it('loads the other exercise when it is chosen', async () => {
    const { user, progress } = show()
    await screen.findByText(/^Latest recording/)
    await user.click(screen.getByRole('button', { name: 'Abduction' }))

    expect(progress).toHaveBeenLastCalledWith('abduction')
    expect(screen.getByRole('button', { name: 'Abduction' })).toHaveAttribute('aria-pressed', 'true')
    const movement = within(card('Your movement'))
    expect(await movement.findByText('No analysed sessions yet.')).toBeInTheDocument()
    expect(movement.getByText('Record one to see progress.')).toBeInTheDocument()
    expect(stat('Recovery score')).toHaveTextContent('– /100')
    expect(stat('Peak angle')).toHaveTextContent('–°')
    expect(stat('Target angle')).toHaveTextContent('120°')
    expect(stat('Target angle')).not.toHaveTextContent('Do not go past')
    expect(movement.queryByRole('img')).not.toBeInTheDocument()
    expect(movement.queryByText(/^Latest recording/)).not.toBeInTheDocument()
  })

  it('shows a dash for a recording that has no score', async () => {
    show({ points: [{ ...flexionPoints[1], recovery_score: null }] })
    await screen.findByText(/^Latest recording/)
    expect(stat('Recovery score')).toHaveTextContent('– /100')
    expect(stat('Peak angle')).toHaveTextContent('128°')
  })
})

describe('practice days', () => {
  it('shows the practice days once they are known', async () => {
    show()
    expect(await screen.findByRole('heading', { name: 'Practice days' })).toBeInTheDocument()
    const practice = card('Practice days')
    expect(practice).toHaveClass('fl-card')
    expect(practice).toHaveTextContent('1of 4 days this week')
    expect(within(practice).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '1')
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

    // The whole row is the link to the session.
    expect(within(rows[0]).getByRole('link')).toHaveAttribute('href', '/sessions/16')
    expect(within(rows[0]).getByRole('link')).toHaveTextContent(`Abduction${fmtDate('2026-12-02T14:00:00Z')}`)
    expect(within(rows[0]).getByText('Contact PT')).toHaveClass('fl-badge-danger')
    expect(within(rows[0]).getByText('Complete')).toHaveClass('fl-badge-ok')
    expect(rows[0]).toHaveTextContent('Recovery score 82 of 100')
    expect(rows[0].querySelector('.fl-row-fill')).toHaveStyle({ width: '82%' })
    // A session that has no score yet says so.
    expect(rows[2]).toHaveTextContent('No score yet')
    expect(rows[2]).not.toHaveTextContent('Recovery score')
    expect(rows[2].querySelector('.fl-row-fill')).not.toBeInTheDocument()

    // Without a recording time, the upload time is shown.
    expect(rows[1]).toHaveTextContent(fmtDate('2026-12-01T15:00:00Z'))
    expect(within(rows[1]).getByText('Retake needed')).toHaveClass('fl-badge-warn')
    expect(within(rows[1]).queryByText('Contact PT')).not.toBeInTheDocument()
    expect(within(rows[2]).getByText('Processing')).toHaveClass('fl-badge-info')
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

describe('the closing scene', () => {
  it('previews live coaching for the exercise of the scene, and leads to each way of recording it', async () => {
    const { container } = show()
    await scene(container, 'measured')
    expect(screen.getByRole('heading', { level: 2, name: /^Ready for\s*today’s set\?$/ })).toBeInTheDocument()
    expect(closing().getByText('of 10 repetitions')).toBeInTheDocument()
    expect(closing().getByText('Live coaching, flexion')).toBeInTheDocument()
    expect(closing().getByRole('link', { name: 'Start live coaching' })).toHaveAttribute('href', '/record?source=live&exercise=flexion')
    expect(closing().getByRole('link', { name: 'Use the camera' })).toHaveAttribute('href', '/record?source=camera&exercise=flexion')
    expect(closing().getByRole('link', { name: 'Upload a video file' })).toHaveAttribute('href', '/record?source=file&exercise=flexion')
    // The angle and the cue of the preview are decoration.
    expect(closing().getByText('Raise your arm when you are ready.').closest('[aria-hidden="true"]')).toBeInTheDocument()
  })

  it('names the exercise the scene shows, whatever the movement card shows', async () => {
    const { container, user } = show({
      plan: [makePlan({ exercise: 'external_rotation' }), makePlan({ id: 2, exercise: 'abduction', target_reps: 8 })],
      points: [],
    })
    await scene(container, 'target')
    await user.click(screen.getByRole('button', { name: 'External rotation' }))
    expect(closing().getByText('of 8 repetitions')).toBeInTheDocument()
    expect(closing().getByText('Live coaching, abduction')).toBeInTheDocument()
    expect(closing().getByRole('link', { name: 'Start live coaching' })).toHaveAttribute('href', '/record?source=live&exercise=abduction')
  })

  it('invites a first recording when no targets are set, without live coaching', async () => {
    const { container } = show({ plan: [], points: [], sessions: [] })
    await scene(container, 'new')
    expect(screen.getByRole('heading', { level: 2, name: /^Ready for your\s*first recording\?$/ })).toBeInTheDocument()
    expect(closing().queryByRole('link', { name: 'Start live coaching' })).not.toBeInTheDocument()
    expect(closing().queryByText(/repetitions/)).not.toBeInTheDocument()
    expect(closing().getByRole('link', { name: 'Use the camera' })).toHaveAttribute('href', '/record?source=camera')
    expect(closing().getByRole('link', { name: 'Upload a video file' })).toHaveAttribute('href', '/record?source=file')
  })
})

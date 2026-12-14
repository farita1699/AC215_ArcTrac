import { fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../api/client'
import type { LiveSummary, MovementCheck } from '../api/types'
import { guide, makeMetrics, makePlan, makeRecommendation, makeSession } from '../test/fixtures'
import { renderApp } from '../test/render'
import SessionReport from './SessionReport'

beforeEach(() => {
  vi.spyOn(api, 'exerciseGuide').mockResolvedValue(guide)
})

/** The card under a heading. */
const card = (title: string) => screen.getByRole('heading', { name: title }).closest('section') as HTMLElement
/** A measurement with its value, found by its label. */
const stat = (label: string) => screen.getByText(label).parentElement as HTMLElement

describe('status', () => {
  it.each(['queued', 'processing'] as const)('says a %s recording is being analysed', (status) => {
    renderApp(<SessionReport s={makeSession({ status, metrics: null, recommendation: null })} />)
    expect(screen.getByRole('status')).toHaveTextContent('Analysing the recording… this page updates by itself.')
    expect(screen.queryByRole('heading', { name: 'Measurements' })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Recommendation' })).not.toBeInTheDocument()
  })

  it('says why a failed analysis failed', () => {
    renderApp(
      <SessionReport
        s={makeSession({ status: 'failed', error_message: 'The video could not be read', metrics: null, recommendation: null })}
      />,
    )
    expect(screen.getByText('Analysis failed: The video could not be read')).toBeInTheDocument()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('lists what was wrong with a recording that needs a retake', () => {
    const metrics = makeMetrics({ quality_passed: false, raw: { quality_issues: ['Arm out of frame', 'Too dark'] } })
    renderApp(
      <SessionReport s={makeSession({ status: 'needs_retake', metrics, recommendation: null })} retake={<a href="/record">Record again</a>} />,
    )
    const retake = card('This recording needs a retake')
    expect(within(retake).getAllByRole('listitem').map((i) => i.textContent)).toEqual(['Arm out of frame', 'Too dark'])
    expect(within(retake).getByRole('link', { name: 'Record again' })).toBeInTheDocument()
  })

  it('gives a general reason for a retake when the analysis named none', () => {
    renderApp(<SessionReport s={makeSession({ status: 'needs_retake', metrics: null, recommendation: null })} />)
    expect(within(card('This recording needs a retake')).getByRole('listitem')).toHaveTextContent(
      'The recording could not be analysed reliably.',
    )
  })

  it('shows no status card for a complete session', () => {
    renderApp(<SessionReport s={makeSession()} />)
    expect(screen.queryByText(/Analysing the recording/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Analysis failed/)).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'This recording needs a retake' })).not.toBeInTheDocument()
  })
})

describe('measurements', () => {
  it('shows the numbers of the session, rounded', () => {
    renderApp(<SessionReport s={makeSession()} />)
    expect(stat('Peak angle')).toHaveTextContent('128°')
    expect(stat('Mean angle')).toHaveTextContent('110°')
    expect(stat('Repetitions')).toHaveTextContent('10')
    expect(stat('Recovery score')).toHaveTextContent('82/100')
    expect(screen.getByText('Recording quality 91% · passed the quality check')).toBeInTheDocument()
  })

  it('shows a dash when there is no recovery score', () => {
    renderApp(<SessionReport s={makeSession({ metrics: makeMetrics({ recovery_score: null }) })} />)
    expect(stat('Recovery score')).toHaveTextContent('–/100')
  })

  it('says when the recording failed the quality check', () => {
    renderApp(<SessionReport s={makeSession({ metrics: makeMetrics({ quality_score: 0.42, quality_passed: false }) })} />)
    expect(screen.getByText('Recording quality 42% · failed the quality check')).toBeInTheDocument()
  })

  it('sets the result against the prescribed targets', () => {
    renderApp(<SessionReport s={makeSession()} plan={makePlan({ target_rom_deg: 150, target_reps: 10, max_rom_deg: 160 })} />)
    expect(screen.getByText('Prescribed: 10 repetitions to 150°, never past 160°.')).toBeInTheDocument()
    expect(
      screen.getByRole('img', { name: 'The arm raised forward, side view: reached 128°, target 150°, limit 160°' }),
    ).toBeInTheDocument()
    const measurements = card('Measurements')
    expect(within(measurements).getByText('Reached')).toHaveTextContent('Reached 128°')
    expect(within(measurements).getByText('Target')).toHaveTextContent('Target 150°')
    expect(within(measurements).getByText('Do not go past')).toHaveTextContent('Do not go past 160°')
  })

  it('mentions no limit when the plan has none', () => {
    renderApp(<SessionReport s={makeSession()} plan={makePlan({ max_rom_deg: null })} />)
    expect(screen.getByText('Prescribed: 10 repetitions to 150°.')).toBeInTheDocument()
    expect(screen.queryByText('Do not go past')).not.toBeInTheDocument()
  })

  it('shows only what was reached when there are no targets', () => {
    renderApp(<SessionReport s={makeSession()} />)
    expect(screen.getByRole('img', { name: 'The arm raised forward, side view: reached 128°' })).toBeInTheDocument()
    expect(screen.queryByText(/^Prescribed/)).not.toBeInTheDocument()
  })
})

describe('the angle through the recording', () => {
  const traced = makeMetrics({ raw: { angle_series: [10, 60, 128, 60, 10] } })

  it('is charted for a complete session, with the target and limit', () => {
    renderApp(<SessionReport s={makeSession({ metrics: traced })} plan={makePlan()} />)
    const chart = card('Shoulder angle through the recording')
    expect(within(chart).getByText('Target 150°')).toBeInTheDocument()
    expect(within(chart).getByText('Limit 160°')).toBeInTheDocument()
  })

  it('can be replayed: the repetitions are marked, and a flagged one says why in the words of the guide', async () => {
    // Three raises, of which the analysis flagged the second.
    const angle_series = [10, 10, 50, 100, 50, 10, 10, 50, 95, 50, 10, 10, 50, 120, 50, 10, 10]
    const movement = { checks: [{ check: 'trunk_lean', status: 'flagged' as const, reps: [2] }] }
    renderApp(<SessionReport s={makeSession({ metrics: makeMetrics({ rep_count: 3, raw: { angle_series, movement } }) })} plan={makePlan()} />)
    const chart = card('Shoulder angle through the recording')
    expect(within(chart).getByRole('button', { name: 'Play' })).toBeInTheDocument()
    const reps = within(within(chart).getByRole('list', { name: 'Go to a repetition' })).getAllByRole('button')
    expect(reps.map((rep) => rep.getAttribute('aria-label'))).toEqual(['Repetition 1', 'Repetition 2, needs attention', 'Repetition 3'])

    fireEvent.click(reps[1])
    expect(within(chart).getByText('Repetition 2 of 3 · top 95°')).toBeInTheDocument()
    // The guide fixture names trunk lean "Body stays upright".
    expect(await within(chart).findByText('Body stays upright')).toBeInTheDocument()
  })

  it('names a flagged check itself in the replay while the guide is loading', () => {
    vi.spyOn(api, 'exerciseGuide').mockReturnValue(new Promise(() => {}))
    const angle_series = [10, 10, 50, 100, 50, 10, 10]
    const movement = { checks: [{ check: 'trunk_lean', status: 'flagged' as const, reps: [1] }] }
    renderApp(<SessionReport s={makeSession({ metrics: makeMetrics({ rep_count: 1, raw: { angle_series, movement } }) })} />)
    const chart = card('Shoulder angle through the recording')
    fireEvent.click(within(chart).getByRole('button', { name: 'Repetition 1, needs attention' }))
    expect(within(chart).getByText('Needs attention:').parentElement).toHaveTextContent('Needs attention: Trunk lean')
  })

  it('is left out when there is only one sample', () => {
    renderApp(<SessionReport s={makeSession({ metrics: makeMetrics({ raw: { angle_series: [128] } }) })} />)
    expect(screen.queryByRole('heading', { name: 'Shoulder angle through the recording' })).not.toBeInTheDocument()
  })

  it('is left out for a recording that needs a retake', () => {
    renderApp(<SessionReport s={makeSession({ status: 'needs_retake', metrics: traced, recommendation: null })} />)
    expect(screen.queryByRole('heading', { name: 'Shoulder angle through the recording' })).not.toBeInTheDocument()
  })
})

describe('movement checks', () => {
  const withChecks = (checks: MovementCheck[], status: 'complete' | 'needs_retake' = 'complete') =>
    makeSession({ status, metrics: makeMetrics({ raw: { movement: { checks } } }) })
  const rows = () => within(card('How the movement looked')).getAllByRole('listitem')

  it('names each check and says how it went', async () => {
    renderApp(
      <SessionReport
        s={withChecks([
          { check: 'shoulder_hike', status: 'flagged' },
          { check: 'elbow_bend', status: 'ok' },
          { check: 'trunk_lean', status: 'not_assessed', reason: 'the hips were out of the picture' },
        ])}
      />,
    )
    // The titles come from the exercise guide once it has loaded.
    await screen.findByText('Shoulder stays down')
    const [hike, elbow, lean] = rows()
    expect(hike).toHaveTextContent('Shoulder stays down')
    expect(hike).toHaveTextContent('Needs attention')
    expect(elbow).toHaveTextContent('Elbow stays straight')
    expect(elbow).toHaveTextContent('Looks good')
    expect(lean).toHaveTextContent('Body stays upright')
    expect(lean).toHaveTextContent('Not assessed')
  })

  it('gives the cue for a flagged check, with what was seen and in which repetitions', async () => {
    renderApp(
      <SessionReport
        s={withChecks([{ check: 'shoulder_hike', status: 'flagged', detail: 'the shoulder rose 3 cm', reps: [2, 4] }])}
      />,
    )
    await screen.findByText('Shoulder stays down')
    expect(rows()[0]).toHaveTextContent(
      'Keep the shoulder away from the ear. Seen: the shoulder rose 3 cm. Seen in repetitions 2, 4.',
    )
  })

  it('writes a single repetition in the singular', async () => {
    renderApp(<SessionReport s={withChecks([{ check: 'shoulder_hike', status: 'flagged', reps: [3] }])} />)
    await screen.findByText('Shoulder stays down')
    expect(rows()[0]).toHaveTextContent('Seen in repetition 3.')
    expect(rows()[0]).not.toHaveTextContent('Seen:')
  })

  it('gives no cue for a check that went well', async () => {
    renderApp(<SessionReport s={withChecks([{ check: 'elbow_bend', status: 'ok', detail: 'fine' }])} />)
    await screen.findByText('Elbow stays straight')
    expect(rows()[0]).not.toHaveTextContent('Keep the arm long.')
    expect(rows()[0]).not.toHaveTextContent('Seen')
  })

  it('says why a check could not be assessed', () => {
    renderApp(
      <SessionReport s={withChecks([{ check: 'trunk_lean', status: 'not_assessed', reason: 'the hips were out of the picture' }])} />,
    )
    expect(rows()[0]).toHaveTextContent('The hips were out of the picture.')
  })

  it('names a check the guide does not know by its key', async () => {
    renderApp(<SessionReport s={withChecks([{ check: 'wrist_drop', status: 'ok' }])} />)
    expect(await screen.findByText('Wrist drop')).toBeInTheDocument()
  })

  it('is left out when nothing was checked', () => {
    renderApp(<SessionReport s={makeSession()} />)
    expect(screen.queryByRole('heading', { name: 'How the movement looked' })).not.toBeInTheDocument()
  })

  it('is left out for a recording that needs a retake', () => {
    renderApp(<SessionReport s={withChecks([{ check: 'elbow_bend', status: 'ok' }], 'needs_retake')} />)
    expect(screen.queryByRole('heading', { name: 'How the movement looked' })).not.toBeInTheDocument()
  })
})

describe('recommendation', () => {
  it('shows the summary and the advice', () => {
    renderApp(<SessionReport s={makeSession()} />)
    const advice = card('Recommendation')
    expect(within(advice).getByText('Good progress this week.')).toBeInTheDocument()
    expect(advice).toHaveTextContent('Keep to your current repetitions.')
    expect(advice).toHaveTextContent('Add a rest day if the shoulder is sore.')
    expect(within(advice).queryByText('Sources')).not.toBeInTheDocument()
  })

  it('lists the sources it cites', () => {
    const recommendation = makeRecommendation({
      citations: [
        { id: 1, source_id: 'aaos-2019', title: 'AAOS rotator cuff guideline', section: 'Phase 2' },
        { id: 2, source_id: 'moon-2015', title: 'MOON shoulder protocol', section: null },
      ],
    })
    renderApp(<SessionReport s={makeSession({ recommendation })} />)
    const advice = card('Recommendation')
    expect(within(advice).getByText('Sources')).toBeInTheDocument()
    expect(within(advice).getAllByRole('listitem').map((i) => i.textContent)).toEqual([
      '[1] AAOS rotator cuff guideline, Phase 2',
      '[2] MOON shoulder protocol',
    ])
  })

  it('asks for clinician review, with the reason, when the session was escalated', () => {
    const recommendation = makeRecommendation({
      summary: 'Stop and contact your physical therapist.',
      escalate: true,
      escalation_reason: 'The recording went past the limit of 160°',
    })
    renderApp(<SessionReport s={makeSession({ recommendation })} />)
    const review = card('Clinician review required')
    expect(within(review).getByText('Stop and contact your physical therapist.')).toBeInTheDocument()
    expect(within(review).getByText('Reason: The recording went past the limit of 160°')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Recommendation' })).not.toBeInTheDocument()
  })

  it('gives no reason line for a recommendation that was not escalated', () => {
    renderApp(<SessionReport s={makeSession({ recommendation: makeRecommendation({ escalation_reason: 'left over' }) })} />)
    expect(screen.queryByText(/^Reason:/)).not.toBeInTheDocument()
  })

  it('puts the banner above the text and the children under it', () => {
    renderApp(
      <SessionReport s={makeSession()} banner={<p>Made with limited services</p>}>
        <button>Send report to my PT</button>
      </SessionReport>,
    )
    const advice = card('Recommendation')
    const banner = within(advice).getByText('Made with limited services')
    const summary = within(advice).getByText('Good progress this week.')
    const send = within(advice).getByRole('button', { name: 'Send report to my PT' })
    expect(banner.compareDocumentPosition(summary) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(summary.compareDocumentPosition(send) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('puts a card given as `after` under the recommendation', () => {
    renderApp(<SessionReport s={makeSession()} after={<section aria-label="Reports by email">Email card</section>} />)
    const after = screen.getByRole('region', { name: 'Reports by email' })
    expect(card('Recommendation').compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('shows neither card when there is no recommendation', () => {
    renderApp(<SessionReport s={makeSession({ recommendation: null })}><button>Send report to my PT</button></SessionReport>)
    expect(screen.queryByRole('heading', { name: 'Recommendation' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Send report to my PT' })).not.toBeInTheDocument()
  })
})

describe('a recording made with live coaching', () => {
  const live: LiveSummary = {
    version: 'live-1',
    ended: 'target',
    reps: 3,
    target_reps: 3,
    target_rom_deg: 120,
    peaks_deg: [118.4, 121, 122.6],
    target_hits: 2,
    side: 'left',
    camera_view: 'front',
    faults: {},
  }
  const title = 'During the recording: live coaching'
  /** The coaching points of the card, without the bars of the repetitions. */
  const points = (notes: HTMLElement) =>
    within(notes)
      .getAllByRole('listitem')
      .filter((item) => !item.closest('[aria-label="Top of each repetition"]'))
      .map((item) => item.textContent)

  it('has no live coaching card when the recording was made another way', () => {
    renderApp(<SessionReport s={makeSession()} />)
    expect(screen.queryByRole('heading', { name: title })).not.toBeInTheDocument()
  })

  it('shows what was counted as live estimates, apart from the measurements', () => {
    renderApp(<SessionReport s={makeSession({ live_summary: live })} />)
    const notes = card(title)
    expect(notes).toHaveTextContent(
      '3 of 3 repetitions counted, best 123°, target of 120° reached in 2 of 3. The set was completed.',
    )
    expect(notes).toHaveTextContent('Live estimates from the device that made the recording.')
    expect(notes).toHaveTextContent('come from the recording itself')
    expect(within(notes).queryByText('Coaching points given')).not.toBeInTheDocument()
    // One bar for each repetition as it was counted, against the target.
    const bars = within(within(notes).getByRole('list', { name: 'Top of each repetition' })).getAllByRole('listitem')
    expect(bars.map((bar) => bar.querySelector('.sr-only')?.textContent)).toEqual([
      'Repetition 1: 118°',
      'Repetition 2: 121°, target reached',
      'Repetition 3: 123°, target reached',
    ])
    expect(notes).toHaveTextContent('The dashed line is the target of 120°.')
    // The measured numbers are the session's own, whatever the live count was.
    expect(stat('Repetitions')).toHaveTextContent(String(makeMetrics().rep_count))
  })

  it.each([
    ['pause', 'The set ended after a long pause.'],
    ['manual', 'The set was ended with the Finish button.'],
  ] as const)('says how a set that ended by "%s" ended', (ended, words) => {
    renderApp(<SessionReport s={makeSession({ live_summary: { ...live, ended } })} />)
    expect(card(title)).toHaveTextContent(words)
    expect(within(card(title)).queryByText(/I feel pain/)).not.toBeInTheDocument()
  })

  it('says so when the set was stopped with the pain button', () => {
    renderApp(<SessionReport s={makeSession({ live_summary: { ...live, ended: 'pain', reps: 1, peaks_deg: [80], target_hits: 0 } })} />)
    const notes = card(title)
    expect(notes).toHaveTextContent('This set was stopped with the “Stop, I feel pain” button.')
    expect(notes).toHaveTextContent('1 of 3 repetitions counted, best 80°, target of 120° reached in 0 of 1.')
  })

  it('lists the coaching points in the order of the report, in the words of the guide', async () => {
    const faults = { fast_lowering: [2, 3], wobbling: [1], trunk_lean: [1, 2, 3], bent_elbow: [] }
    renderApp(<SessionReport s={makeSession({ live_summary: { ...live, faults } })} />)
    const notes = card(title)
    // The guide fixture names trunk lean "Body stays upright" and has no word on lowering.
    expect(await within(notes).findByText(/Body stays upright/)).toBeInTheDocument()
    expect(points(notes)).toEqual([
      'Body stays upright (in repetitions 1, 2 and 3)',
      'Lowering too fast (in repetitions 2 and 3)',
      'Wobbling (in repetition 1)',
    ])
  })

  it('names the coaching points itself while the guide is loading', () => {
    vi.spyOn(api, 'exerciseGuide').mockReturnValue(new Promise(() => {}))
    renderApp(<SessionReport s={makeSession({ live_summary: { ...live, faults: { shoulder_hiking: [2] } } })} />)
    expect(points(card(title))).toEqual(['Shrugging the shoulder (in repetition 2)'])
  })

  it('shows a set with no repetitions without a best angle', () => {
    renderApp(<SessionReport s={makeSession({ live_summary: { ...live, ended: 'manual', reps: 0, peaks_deg: [], target_hits: 0 } })} />)
    expect(card(title)).toHaveTextContent('0 of 3 repetitions counted. The set was ended with the Finish button.')
    expect(within(card(title)).queryByRole('list', { name: 'Top of each repetition' })).not.toBeInTheDocument()
  })

  it('still shows it when the recording needs a retake', () => {
    renderApp(<SessionReport s={makeSession({ status: 'needs_retake', metrics: null, recommendation: null, live_summary: live })} />)
    expect(card(title)).toHaveTextContent('3 of 3 repetitions counted')
  })
})

describe('on a wide screen', () => {
  /** The box that holds the cards of the report. */
  const columns = () => card('Measurements').parentElement!.parentElement as HTMLElement

  it('sets what was measured beside what it means, each side stacking by itself', () => {
    renderApp(<SessionReport s={makeSession()} plan={makePlan()} />)
    expect(columns()).toHaveClass('xl:grid', 'xl:grid-cols-2')
    expect(card('Measurements').parentElement).toHaveClass('contents', 'xl:flex')
    // The two sides are separate boxes: a long recommendation leaves no gap under the measurements.
    expect(card('Recommendation').parentElement).not.toBe(card('Measurements').parentElement)
    expect(card('Recommendation').parentElement!.parentElement).toBe(columns())
  })

  it('keeps the reading order of a phone: measurements, the curve, the checks, then the advice', () => {
    const checks: MovementCheck[] = [{ check: 'trunk_lean', status: 'ok', value: 3, threshold: 12, unit: 'deg' }]
    const metrics = makeMetrics({ raw: { angle_series: [10, 80, 10], movement: { checks } } })
    renderApp(<SessionReport s={makeSession({ metrics })} />)
    const order = (title: string) => [...card(title).classList].find((c) => c.startsWith('order-'))
    expect(['Measurements', 'Shoulder angle through the recording', 'How the movement looked', 'Recommendation'].map(order)).toEqual([
      'order-1',
      'order-2',
      'order-3',
      'order-5',
    ])
  })

  it('stays one column when there is only one side to show', () => {
    renderApp(<SessionReport s={makeSession({ status: 'needs_retake', recommendation: null })} />)
    expect(columns()).not.toHaveClass('xl:grid')
    expect(card('Measurements').parentElement).toHaveClass('contents')
    expect(card('Measurements').parentElement).not.toHaveClass('xl:flex')
  })
})

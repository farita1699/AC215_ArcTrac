import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { makeAdherence } from '../test/fixtures'
import AdherenceCard from './AdherenceCard'

// The sample runs to Wednesday 2 December 2026; its week started on Monday 30 November.
const thisWeek = () => within(screen.getByRole('list', { name: 'This week, Monday to Sunday' })).getAllByRole('listitem')

describe('AdherenceCard', () => {
  it('shows the practice days of this week against the goal', () => {
    render(<AdherenceCard data={makeAdherence({ '2026-11-30': 1, '2026-12-02': 2 })} />)
    expect(screen.getByRole('heading', { name: 'Practice days' })).toBeInTheDocument()
    expect(screen.getByText('of 4 days this week')).toBeInTheDocument()
    const bar = screen.getByRole('progressbar', { name: 'Practice days this week against the weekly goal' })
    expect(bar).toHaveAttribute('aria-valuenow', '2')
    expect(bar).toHaveAttribute('aria-valuemax', '4')
    expect(screen.queryByText('Goal met')).not.toBeInTheDocument()
  })

  it('says the goal is met and caps the bar at the goal', () => {
    render(<AdherenceCard data={makeAdherence({}, { days_this_week: 5, weekly_goal: 4 })} />)
    expect(screen.getByText('Goal met')).toBeInTheDocument()
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '4')
  })

  it('lists the week from Monday to Sunday, with the days still to come', () => {
    render(<AdherenceCard data={makeAdherence({ '2026-11-30': 1, '2026-12-02': 2 })} />)
    expect(thisWeek().map((day) => day.textContent)).toEqual([
      'Mpractised',
      'Tno practice',
      'Wpractised',
      'Tstill to come',
      'Fstill to come',
      'Sstill to come',
      'Sstill to come',
    ])
  })

  it('names the date and the sessions of each day of the week', () => {
    render(<AdherenceCard data={makeAdherence({ '2026-11-30': 1, '2026-12-02': 2 })} />)
    expect(thisWeek().map((day) => day.title)).toEqual([
      'Nov 30: 1 session',
      'Dec 1: no practice',
      'Dec 2: 2 sessions',
      'Still to come',
      'Still to come',
      'Still to come',
      'Still to come',
    ])
  })

  it('shows the current streak', () => {
    render(<AdherenceCard data={makeAdherence({}, { streak_days: 3 })} />)
    expect(screen.getByText('Current streak: 3 days in a row.')).toBeInTheDocument()
  })

  it('writes a streak of one day in the singular', () => {
    render(<AdherenceCard data={makeAdherence({}, { streak_days: 1 })} />)
    expect(screen.getByText('Current streak: 1 day in a row.')).toBeInTheDocument()
  })

  it('says how to start a streak when there is none', () => {
    render(<AdherenceCard data={makeAdherence()} />)
    expect(screen.getByText('No streak at the moment. A recording today starts one.')).toBeInTheDocument()
  })

  it('draws one cell for every day of the last 12 weeks and counts the practice days', () => {
    const data = makeAdherence({ '2026-09-14': 1, '2026-10-05': 3, '2026-12-02': 2 })
    render(<AdherenceCard data={data} />)
    const grid = screen.getByRole('img', { name: 'Practice on 3 days in the last 12 weeks' })
    expect(grid.children).toHaveLength(data.days.length)
    expect(within(grid).getByTitle('Sep 14: 1 session')).toBeInTheDocument()
    expect(within(grid).getByTitle('Oct 5: 3 sessions')).toBeInTheDocument()
    expect(within(grid).getByTitle('Sep 15: no practice')).toBeInTheDocument()
  })

  it('counts a single practice day in the singular', () => {
    render(<AdherenceCard data={makeAdherence({ '2026-12-01': 1 })} />)
    expect(screen.getByRole('img', { name: 'Practice on 1 day in the last 12 weeks' })).toBeInTheDocument()
  })

  it('says whose goal it is', () => {
    const { unmount } = render(<AdherenceCard data={makeAdherence()} />)
    expect(screen.getByText(/The goal is your weekly number of practice days\./)).toBeInTheDocument()
    unmount()
    render(<AdherenceCard data={makeAdherence()} whose="the patient's" />)
    expect(screen.getByText(/The goal is the patient's weekly number of practice days\./)).toBeInTheDocument()
  })
})

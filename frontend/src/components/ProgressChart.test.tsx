import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { ProgressPoint } from '../api/types'
import ProgressChart from './ProgressChart'

const point = (over: Partial<ProgressPoint>): ProgressPoint => ({
  session_id: 1,
  exercise: 'flexion',
  recorded_at: '2026-12-01T15:00:00Z',
  peak_angle_deg: 120,
  recovery_score: 80,
  ...over,
})

describe('ProgressChart', () => {
  it('says what to do when there are no analysed sessions', () => {
    render(<ProgressChart points={[]} />)
    expect(screen.getByText('No analysed sessions yet. Record one to see progress.')).toBeInTheDocument()
  })

  it('plots the recovery score of each session by date, on a scale to 100', () => {
    const { container } = render(
      <ProgressChart
        points={[
          point({ session_id: 1, recorded_at: '2026-11-24T15:00:00Z', recovery_score: 60 }),
          point({ session_id: 2, recorded_at: '2026-12-01T15:00:00Z', recovery_score: 80 }),
        ]}
      />,
    )
    expect(screen.queryByText(/No analysed sessions/)).not.toBeInTheDocument()
    expect(screen.getByText('Nov 24')).toBeInTheDocument()
    expect(screen.getByText('Dec 1')).toBeInTheDocument()
    expect(screen.getByText('100')).toBeInTheDocument()
    expect(container.querySelector('path.recharts-line-curve')).toBeInTheDocument()
  })
})

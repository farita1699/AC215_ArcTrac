import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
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

const plot = () => screen.getByRole('slider', { name: 'Recovery score, session by session' })
const empty = 'No analysed sessions yet. Record one to see progress.'

describe('ProgressChart', () => {
  it('says what to do when there are no analysed sessions', () => {
    render(<ProgressChart points={[]} />)
    expect(screen.getByText(empty)).toBeInTheDocument()
  })

  it('plots the recovery score of each session by date, on a scale to 100', () => {
    render(
      <ProgressChart
        points={[
          point({ session_id: 1, recorded_at: '2026-11-24T15:00:00Z', recovery_score: 60 }),
          point({ session_id: 2, recorded_at: '2026-12-01T15:00:00Z', recovery_score: 80 }),
        ]}
      />,
    )
    expect(screen.queryByText(empty)).not.toBeInTheDocument()
    expect(screen.getByText('Nov 24')).toBeInTheDocument()
    expect(screen.getByText('Dec 1')).toBeInTheDocument()
    expect(screen.getByText('100')).toBeInTheDocument()
    // 220 high: the plot is 198 and the scale takes 190 of it.
    expect(plot().querySelector('path')?.getAttribute('d')).toBe('M0 84L100 46')
    expect(plot().querySelectorAll('[data-dot]')).toHaveLength(2)
  })

  it('draws a curve through three sessions or more', () => {
    render(<ProgressChart points={[60, 70, 85].map((score, i) => point({ session_id: i, recovery_score: score }))} />)
    expect(plot().querySelector('path')?.getAttribute('d')).toContain('C')
  })

  it('reads out the score and the top angle of the session under the pointer', () => {
    render(<ProgressChart points={[point({ recovery_score: 61.6, peak_angle_deg: 118.4 }), point({ session_id: 2 })]} />)
    vi.spyOn(plot(), 'getBoundingClientRect').mockReturnValue({ left: 0, width: 400 } as DOMRect)
    fireEvent.pointerMove(plot(), { clientX: 0 })
    expect(plot()).toHaveAttribute('aria-valuetext', 'Dec 1: Recovery score 62, Top angle 118°')
  })

  it('leaves out a session that has no score', () => {
    render(<ProgressChart points={[point({ recovery_score: null }), point({ session_id: 2, recovery_score: 70 })]} />)
    expect(plot()).toHaveAttribute('aria-valuemax', '1')
    expect(plot().querySelector<HTMLElement>('[data-dot]')?.style.left).toBe('50%')
  })

  it('says there are no analysed sessions when none has a score', () => {
    render(<ProgressChart points={[point({ recovery_score: null })]} />)
    expect(screen.getByText(empty)).toBeInTheDocument()
  })
})

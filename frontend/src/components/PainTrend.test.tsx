import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { makeUpdate } from '../test/fixtures'
import PainTrend from './PainTrend'

const plot = () => screen.getByRole('slider', { name: 'Pain score at each check-in' })
// The server sends the newest first.
const updates = [
  makeUpdate({ id: 3, recorded_at: '2026-12-01T13:00:00Z', pain_score: 2 }),
  makeUpdate({ id: 2, recorded_at: '2026-11-28T13:00:00Z', pain_score: 5 }),
  makeUpdate({ id: 1, recorded_at: '2026-11-20T13:00:00Z', pain_score: 7 }),
]

describe('PainTrend', () => {
  it('draws nothing for fewer than two check-ins', () => {
    const { container } = render(<PainTrend updates={[makeUpdate()]} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('puts the check-ins on the date axis from oldest to newest', () => {
    render(<PainTrend updates={updates} />)
    const dates = screen.getAllByText(/^(Nov|Dec) \d+$/)
    expect(dates.map((date) => [date.textContent, date.style.left])).toEqual([
      ['Nov 20', '0%'],
      ['Nov 28', '50%'],
      ['Dec 1', '100%'],
    ])
    // The line falls with the pain: on screen, down is a larger y.
    expect(plot().querySelector('path')?.getAttribute('d')).toBe('M0 53L50 83L100 128')
    expect(plot().querySelectorAll('[data-dot]')).toHaveLength(3)
  })

  it('scales pain from 0 to 10', () => {
    render(<PainTrend updates={[makeUpdate({ id: 1 }), makeUpdate({ id: 2, recorded_at: '2026-12-02T13:00:00Z' })]} />)
    expect(screen.getByText('0')).toBeInTheDocument()
    expect(screen.getByText('10')).toBeInTheDocument()
  })

  it('reads out the pain of the check-in under the pointer', () => {
    render(<PainTrend updates={updates} />)
    vi.spyOn(plot(), 'getBoundingClientRect').mockReturnValue({ left: 0, width: 400 } as DOMRect)
    fireEvent.pointerMove(plot(), { clientX: 10 })
    expect(plot()).toHaveAttribute('aria-valuetext', 'Nov 20: Pain 7 / 10')
  })
})

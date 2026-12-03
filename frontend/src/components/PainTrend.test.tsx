import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { makeUpdate } from '../test/fixtures'
import PainTrend from './PainTrend'

describe('PainTrend', () => {
  it('draws nothing for fewer than two check-ins', () => {
    const { container } = render(<PainTrend updates={[makeUpdate()]} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('puts the check-ins on the date axis from oldest to newest', () => {
    // The server sends the newest first.
    const { container } = render(
      <PainTrend
        updates={[
          makeUpdate({ id: 3, recorded_at: '2026-12-01T13:00:00Z', pain_score: 2 }),
          makeUpdate({ id: 2, recorded_at: '2026-11-28T13:00:00Z', pain_score: 5 }),
          makeUpdate({ id: 1, recorded_at: '2026-11-20T13:00:00Z', pain_score: 7 }),
        ]}
      />,
    )
    const dates = Array.from(container.querySelectorAll('text'), (t) => t.textContent).filter((t) => /^[A-Z]/.test(t ?? ''))
    expect(dates).toEqual(['Nov 20', 'Nov 28', 'Dec 1'])
  })

  it('scales pain from 0 to 10', () => {
    render(<PainTrend updates={[makeUpdate({ id: 1 }), makeUpdate({ id: 2, recorded_at: '2026-12-02T13:00:00Z' })]} />)
    expect(screen.getByText('0')).toBeInTheDocument()
    expect(screen.getByText('10')).toBeInTheDocument()
  })
})

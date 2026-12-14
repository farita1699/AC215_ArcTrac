import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import AngleTrace from './AngleTrace'

const plot = () => screen.getByRole('slider', { name: 'Shoulder angle through the recording' })

describe('AngleTrace', () => {
  it('draws nothing for fewer than two samples', () => {
    const { container } = render(<AngleTrace series={[42]} target={150} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('draws the angle as one line through the recording', () => {
    render(<AngleTrace series={[10, 50, 120, 60, 10]} />)
    // The scale ends at 150°, drawn 170 pixels high.
    expect(plot().querySelector('path')?.getAttribute('d')).toBe('M0 166.67L25 121.33L50 42L75 110L100 166.67')
    expect(plot().querySelectorAll('[data-dot]')).toHaveLength(0)
  })

  it('labels the target and the limit on the chart', () => {
    render(<AngleTrace series={[10, 50, 120, 60, 10]} target={150} limit={160} />)
    expect(screen.getByText('Target 150°')).toBeInTheDocument()
    expect(screen.getByText('Limit 160°')).toBeInTheDocument()
    expect(plot().querySelector('[data-mark="Limit 160°"]')).toHaveClass('border-dotted')
    expect(screen.getByText('start of recording → end')).toBeInTheDocument()
  })

  it('leaves out the lines for a target or limit that is not set', () => {
    render(<AngleTrace series={[10, 50, 120, 60, 10]} limit={null} />)
    expect(screen.queryByText(/^Target/)).not.toBeInTheDocument()
    expect(screen.queryByText(/^Limit/)).not.toBeInTheDocument()
  })

  it('gives the angle axis room above the highest value, in degrees', () => {
    // Highest value 160: the axis ends at the next step above 170.
    render(<AngleTrace series={[10, 50, 120, 60, 10]} target={150} limit={160} />)
    expect(['0°', '60°', '120°', '180°'].map((tick) => screen.getByText(tick))).toHaveLength(4)
    expect(screen.queryByText('30°')).not.toBeInTheDocument()
  })

  it('ends the scale just above the highest value, even between two labels', () => {
    // Highest value 172: the scale ends at 210°, labelled up to 180°.
    render(<AngleTrace series={[10, 50, 172, 60, 10]} target={90} limit={120} />)
    expect(plot().querySelector('svg')).toHaveAttribute('viewBox', '0 0 100 178')
    expect(plot().querySelector('path')?.getAttribute('d')).toContain('L50 38.76') // 172 of 210, on 170 pixels
    expect(screen.getByText('180°')).toBeInTheDocument()
    expect(screen.queryByText('240°')).not.toBeInTheDocument()
  })

  it('labels a lower scale in steps of thirty', () => {
    render(<AngleTrace series={[10, 50, 85, 60, 10]} target={90} />)
    expect(['0°', '30°', '60°', '90°', '120°'].map((tick) => screen.getByText(tick))).toHaveLength(5)
  })

  it('is a scrubber for a replay: it shades the repetitions and says what each sample belongs to', () => {
    const onAt = vi.fn()
    const detail = (i: number) => (i === 2 ? 'repetition 1' : 'between repetitions')
    render(<AngleTrace series={[10, 50, 120, 60, 10]} bands={[{ from: 1, to: 3, label: '1', flagged: true }]} detail={detail} at={2} onAt={onAt} />)
    expect(plot()).toHaveAttribute('aria-valuenow', '3')
    expect(plot()).toHaveAttribute('aria-valuetext', '120°, repetition 1')
    expect(plot().querySelector('[data-band="1"]')).toHaveAttribute('data-flagged', 'true')
    vi.spyOn(plot(), 'getBoundingClientRect').mockReturnValue({ left: 0, width: 400 } as DOMRect)
    fireEvent.pointerDown(plot(), { clientX: 400 })
    expect(onAt).toHaveBeenCalledWith(4)
  })

  it('reads out the angle under the pointer', () => {
    render(<AngleTrace series={[10, 50, 120.4, 60, 10]} />)
    vi.spyOn(plot(), 'getBoundingClientRect').mockReturnValue({ left: 0, width: 400 } as DOMRect)
    fireEvent.pointerMove(plot(), { clientX: 200 })
    expect(plot()).toHaveAttribute('aria-valuetext', '120°, Shoulder angle')
    expect(plot().querySelector('[data-readout]')).toHaveTextContent('120°Shoulder angle')
  })
})

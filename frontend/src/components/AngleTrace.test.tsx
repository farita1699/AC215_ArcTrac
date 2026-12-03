import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import AngleTrace from './AngleTrace'

describe('AngleTrace', () => {
  it('draws nothing for fewer than two samples', () => {
    const { container } = render(<AngleTrace series={[42]} target={150} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('labels the target and the limit on the chart', () => {
    render(<AngleTrace series={[10, 50, 120, 60, 10]} target={150} limit={160} />)
    expect(screen.getByText('Target 150°')).toBeInTheDocument()
    expect(screen.getByText('Limit 160°')).toBeInTheDocument()
    expect(screen.getByText('start of recording → end')).toBeInTheDocument()
  })

  it('leaves out the lines for a target or limit that is not set', () => {
    render(<AngleTrace series={[10, 50, 120, 60, 10]} limit={null} />)
    expect(screen.queryByText(/^Target/)).not.toBeInTheDocument()
    expect(screen.queryByText(/^Limit/)).not.toBeInTheDocument()
  })

  it('gives the angle axis room above the highest value, in degrees', () => {
    // Highest value 160: the axis ends at the next multiple of 30 above 170.
    render(<AngleTrace series={[10, 50, 120, 60, 10]} target={150} limit={160} />)
    expect(screen.getByText('180°')).toBeInTheDocument()
    expect(screen.getByText('0°')).toBeInTheDocument()
  })
})

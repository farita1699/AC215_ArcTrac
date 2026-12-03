import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { makeRoadmap } from '../test/fixtures'
import RoadmapSteps from './RoadmapSteps'

describe('RoadmapSteps', () => {
  it('lists every stage in order with the weeks it covers', () => {
    render(<RoadmapSteps roadmap={makeRoadmap()} />)
    const steps = screen.getAllByRole('listitem')
    expect(steps).toHaveLength(4)
    expect(steps[0]).toHaveTextContent('Weeks 0 to 6')
    expect(steps[0]).toHaveTextContent('Protection')
    expect(steps[2]).toHaveTextContent('Weeks 12 to 20')
    expect(steps[2]).toHaveTextContent('Strengthening')
  })

  it('writes an open-ended last stage as "From week"', () => {
    render(<RoadmapSteps roadmap={makeRoadmap()} />)
    expect(screen.getAllByRole('listitem')[3]).toHaveTextContent('From week 20')
  })

  it('marks the stage the patient is in, with the week', () => {
    render(<RoadmapSteps roadmap={makeRoadmap({ current_stage: 'active_motion', weeks_since_surgery: 7 })} />)
    const steps = screen.getAllByRole('listitem')
    expect(steps[1]).toHaveAttribute('aria-current', 'step')
    expect(within(steps[1]).getByText('You are here: week 7')).toBeInTheDocument()
    for (const other of [steps[0], steps[2], steps[3]]) {
      expect(other).not.toHaveAttribute('aria-current')
      expect(within(other).queryByText(/You are here/)).not.toBeInTheDocument()
    }
  })

  it('ticks the stages already behind the patient and no others', () => {
    render(<RoadmapSteps roadmap={makeRoadmap({ current_stage: 'strengthening', weeks_since_surgery: 14 })} />)
    const ticked = screen.getAllByRole('listitem').map((step) => step.querySelector('svg') !== null)
    expect(ticked).toEqual([true, true, false, false])
  })

  it('marks no stage when there is no current stage', () => {
    render(<RoadmapSteps roadmap={makeRoadmap({ current_stage: null, weeks_since_surgery: null })} />)
    for (const step of screen.getAllByRole('listitem')) {
      expect(step).not.toHaveAttribute('aria-current')
      expect(step.querySelector('svg')).toBeNull()
    }
    expect(screen.queryByText(/You are here/)).not.toBeInTheDocument()
  })

  it('explains each stage', () => {
    render(<RoadmapSteps roadmap={makeRoadmap()} />)
    expect(screen.getByText('The repair heals in a sling.')).toBeInTheDocument()
    expect(screen.getByText('Back to sport and heavy work.')).toBeInTheDocument()
  })

  it('leaves the explanations out when compact', () => {
    render(<RoadmapSteps roadmap={makeRoadmap()} compact />)
    expect(screen.getByText('Protection')).toBeInTheDocument()
    expect(screen.queryByText('The repair heals in a sling.')).not.toBeInTheDocument()
  })
})

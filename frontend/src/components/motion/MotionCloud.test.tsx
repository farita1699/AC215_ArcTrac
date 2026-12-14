import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import MotionCloud from './MotionCloud'

describe('the moving figure', () => {
  it('describes the exercise and the angles for those who cannot see it', () => {
    render(<MotionCloud exercise="flexion" reached={127.6} target={150} limit={160} />)
    expect(screen.getByRole('img', { name: 'The arm raised forward, a turning figure of points: reached 128°, target 150°, limit 160°' })).toBeInTheDocument()
  })

  it('names the exercise, its plane, the target and the limit beside the figure', () => {
    render(<MotionCloud exercise="external_rotation" target={45} limit={70} />)
    expect(screen.getByText('External rotation')).toBeInTheDocument()
    expect(screen.getByText('Transverse plane')).toBeInTheDocument()
    expect(screen.getByText('Target 45°')).toBeInTheDocument()
    expect(screen.getByText('Limit 70°')).toBeInTheDocument()
    expect(screen.getByText('Fig. IV')).toBeInTheDocument()
  })

  it('goes up to a usual angle when no target is set, and says nothing it does not know', () => {
    render(<MotionCloud exercise="abduction" />)
    expect(screen.getByRole('img', { name: 'The arm raised out to the side, a turning figure of points' })).toBeInTheDocument()
    expect(screen.getByText('Target 150°')).toBeInTheDocument()
    expect(screen.queryByText(/^Limit/)).not.toBeInTheDocument()
  })

  it('still shows its captions where nothing can be drawn', () => {
    // jsdom has no canvas context, like a browser with drawing turned off.
    const { rerender } = render(<MotionCloud exercise="flexion" />)
    rerender(<MotionCloud exercise="scaption" />)
    expect(screen.getByText('Scapular plane')).toBeInTheDocument()
  })
})

import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import VitruvianFigure from './VitruvianFigure'

const drawing = (container: HTMLElement) => container.querySelector('svg') as SVGSVGElement

describe('VitruvianFigure', () => {
  it('is decoration: hidden from screen readers, with nothing to focus', () => {
    const { container } = render(<VitruvianFigure className="h-40" />)
    expect(drawing(container)).toHaveAttribute('aria-hidden', 'true')
    expect(drawing(container)).toHaveClass('h-40')
    expect(container.querySelectorAll('a, button, [tabindex]')).toHaveLength(0)
  })

  it('stands the figure in a square as tall as it is, with the circle touching the ground', () => {
    const { container } = render(<VitruvianFigure />)
    const square = container.querySelector('rect') as SVGRectElement
    const circle = container.querySelector('circle') as SVGCircleElement
    expect(square.getAttribute('width')).toBe(square.getAttribute('height'))
    const ground = Number(square.getAttribute('y')) + Number(square.getAttribute('height'))
    expect(Number(circle.getAttribute('cy')) + Number(circle.getAttribute('r'))).toBeCloseTo(ground)
  })

  it('draws every limb in both positions, each as a closed outline of real numbers', () => {
    const { container } = render(<VitruvianFigure />)
    const outlines = [...container.querySelectorAll('g[fill] > path')].map((p) => p.getAttribute('d') as string)
    const limbs = outlines.filter((d) => d.includes('A')) // a limb is rounded at both ends
    expect(limbs).toHaveLength(8) // two arms and two legs, twice
    for (const d of limbs) {
      expect(d.endsWith('Z')).toBe(true)
      expect(d).not.toMatch(/NaN|Infinity/)
    }
  })

  it('fills the nearer limbs with the colour of the paper it is on', () => {
    const onPage = render(<VitruvianFigure />)
    expect(onPage.container.querySelector('g[fill]')).toHaveAttribute('fill', 'var(--color-page)')
    const onSand = render(<VitruvianFigure paper="#f8f2e6" />)
    expect(onSand.container.querySelector('g[fill]')).toHaveAttribute('fill', '#f8f2e6')
  })
})

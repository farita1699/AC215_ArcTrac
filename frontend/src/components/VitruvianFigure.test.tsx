import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import VitruvianFigure from './VitruvianFigure'

const drawing = (container: HTMLElement) => container.querySelector('img') as HTMLImageElement

describe('VitruvianFigure', () => {
  it('is decoration: hidden from screen readers, with nothing to focus or drag', () => {
    const { container } = render(<VitruvianFigure className="h-40" />)
    expect(drawing(container)).toHaveAttribute('aria-hidden', 'true')
    expect(drawing(container)).toHaveAttribute('alt', '')
    expect(drawing(container)).toHaveAttribute('draggable', 'false')
    expect(drawing(container)).toHaveClass('h-40', 'select-none')
    expect(container.querySelectorAll('a, button, [tabindex]')).toHaveLength(0)
  })

  it("is Leonardo's drawing, with its size known before it loads so nothing moves", () => {
    const { container } = render(<VitruvianFigure />)
    expect(drawing(container).getAttribute('src')).toMatch(/vitruvian.*\.webp$/)
    expect(drawing(container)).toHaveAttribute('width', '1155')
    expect(drawing(container)).toHaveAttribute('height', '1200')
    expect(drawing(container)).toHaveAttribute('decoding', 'async')
  })
})

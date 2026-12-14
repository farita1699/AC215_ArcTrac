import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import VitruvianFigure from './VitruvianFigure'

const figure = (container: HTMLElement) => container.firstElementChild as HTMLElement
const arm = (container: HTMLElement, side: string) => container.querySelector(`img[data-arm="${side}"]`) as HTMLImageElement

describe('VitruvianFigure', () => {
  it('is decoration: hidden from screen readers, with nothing to focus or drag', () => {
    const { container } = render(<VitruvianFigure className="h-40" />)
    expect(figure(container)).toHaveAttribute('aria-hidden', 'true')
    expect(figure(container)).toHaveClass('h-40', 'select-none')
    const pictures = [...container.querySelectorAll('img')]
    expect(pictures).toHaveLength(3)
    pictures.forEach((picture) => {
      expect(picture).toHaveAttribute('alt', '')
      expect(picture).toHaveAttribute('draggable', 'false')
    })
    expect(container.querySelectorAll('a, button, [tabindex]')).toHaveLength(0)
  })

  it("is Leonardo's drawing, with its size known before it loads so nothing moves", () => {
    const { container } = render(<VitruvianFigure />)
    const body = container.querySelector('img:not([data-arm])') as HTMLImageElement
    expect(body.getAttribute('src')).toMatch(/vitruvian-body.*\.webp$/)
    expect(body).toHaveAttribute('width', '1155')
    expect(body).toHaveAttribute('height', '1200')
    expect(figure(container)).toHaveClass('aspect-[1155/1200]')
  })

  it('lays an arm over each shoulder, each turning about its own shoulder the opposite way', () => {
    const { container } = render(<VitruvianFigure />)
    const left = arm(container, 'left')
    const right = arm(container, 'right')
    expect(left.getAttribute('src')).toMatch(/vitruvian-arm-left.*\.webp$/)
    expect(right.getAttribute('src')).toMatch(/vitruvian-arm-right.*\.webp$/)
    expect(left).toHaveClass('vitruvian-arm', 'absolute')
    expect(left.style.left).toBe('9.99%')
    expect(right.style.left).toBe('55.629%')
    expect(left.style.transformOrigin).toBe('90.04% 48.8%')
    expect(right.style.transformOrigin).toBe('10.04% 48.57%')
    expect(left.style.getPropertyValue('--turn')).toBe('1')
    expect(right.style.getPropertyValue('--turn')).toBe('-1')
  })

  it('keeps its arms where the stylesheet has them unless it is asked to move', () => {
    const { container } = render(<VitruvianFigure />)
    expect(figure(container).style.getPropertyValue('--raise')).toBe('')
  })
})

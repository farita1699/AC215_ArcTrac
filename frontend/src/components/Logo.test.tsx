import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import Logo, { LogoMark } from './Logo'

const mark = () => document.querySelector('svg') as SVGSVGElement
const arm = () => mark().querySelector('[data-arm]') as SVGGElement
const forearm = () => mark().querySelector('[data-forearm]') as SVGGElement

describe('the ArcTrac mark', () => {
  it('is a picture for the eye only, at the size asked for', () => {
    render(<LogoMark size={40} />)
    expect(mark()).toHaveAttribute('aria-hidden', 'true')
    expect(mark()).toHaveAttribute('width', '40')
    expect(mark()).toHaveAttribute('height', '40')
  })

  it('draws the raised arm from the shoulder, through the elbow, to where the hand has always been', () => {
    render(<LogoMark />)
    // Each part sits in a frame moved to its joint, so it can turn about that joint.
    expect(arm().parentElement).toHaveAttribute('transform', 'translate(33.1 20.2)')
    expect(forearm().parentElement).toHaveAttribute('transform', 'translate(7.1 -6.4)')
    const hand = forearm().querySelector('circle') as SVGCircleElement
    expect(33.1 + 7.1 + Number(hand.getAttribute('cx'))).toBeCloseTo(47.3, 5)
    expect(20.2 - 6.4 + Number(hand.getAttribute('cy'))).toBeCloseTo(7.4, 5)
    // a dot on the shoulder, the elbow and the hand
    expect(arm().parentElement!.querySelectorAll('circle')).toHaveLength(3)
  })

  it('stands still unless it is asked to wave', () => {
    render(<LogoMark />)
    expect(arm()).not.toHaveAttribute('class')
    expect(forearm()).not.toHaveAttribute('class')
    expect(mark()).not.toHaveAttribute('class')
  })

  it('waves when the pointer or the keyboard is on what it belongs to: the arm lifts and the forearm swings', () => {
    render(<LogoMark waves />)
    expect(forearm()).toHaveClass('group-hover:animate-wave', 'group-focus-visible:animate-wave')
    expect(arm()).toHaveClass('group-hover:-rotate-12', 'group-focus-visible:-rotate-12', 'transition-transform')
    // the hand may swing past the edge of the picture
    expect(mark()).toHaveClass('overflow-visible')
  })

  it('is drawn in white with a lighter arc on a dark background', () => {
    const { unmount } = render(<LogoMark />)
    expect(mark().querySelector('g')).toHaveAttribute('stroke', 'var(--color-ink)')
    unmount()
    render(<LogoMark onDark />)
    expect(mark().querySelector('g')).toHaveAttribute('stroke', '#ffffff')
    expect(forearm().querySelector('circle')).toHaveAttribute('fill', 'var(--color-brand-light)')
  })
})

describe('the logo', () => {
  it('is the mark with the name beside it', () => {
    render(<Logo />)
    expect(mark()).toBeInTheDocument()
    expect(screen.getByText('Trac').textContent).toBe('ArcTrac')
    expect(screen.getByText('Arc')).toHaveClass('text-brand')
  })

  it('has its name in white on a dark background', () => {
    render(<Logo onDark size={28} />)
    expect(screen.getByText('Trac')).toHaveClass('text-white')
    expect(screen.getByText('Arc')).toHaveClass('text-brand-light')
    expect(mark()).toHaveAttribute('width', '28')
  })
})

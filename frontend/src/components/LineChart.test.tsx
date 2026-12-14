import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentProps } from 'react'
import { describe, expect, it, vi } from 'vitest'
import LineChart, { type ChartPoint } from './LineChart'

const pain: ChartPoint[] = [
  { value: 7, label: 'Nov 20', text: 'Pain 7 / 10' },
  { value: 5, label: 'Nov 28', text: 'Pain 5 / 10' },
  { value: 2, label: 'Dec 1', text: 'Pain 2 / 10', detail: 'after a rest day' },
]

function show(props: Partial<ComponentProps<typeof LineChart>> = {}) {
  return render(<LineChart label="Pain score at each check-in" points={pain} max={10} ticks={[0, 5, 10]} height={182} {...props} />)
}

const plot = () => screen.getByRole('slider', { name: 'Pain score at each check-in' })
const line = () => plot().querySelector('path') as SVGPathElement
const dots = () => Array.from(plot().querySelectorAll<HTMLElement>('[data-dot]'))
const readout = () => plot().querySelector<HTMLElement>('[data-readout]')
/** The box with the words of the readout. */
const words = () => readout()?.lastElementChild as HTMLElement
/** Puts the plot on the screen: 300 pixels wide from 100. jsdom lays nothing out. */
const layOut = () => vi.spyOn(plot(), 'getBoundingClientRect').mockReturnValue({ left: 100, width: 300 } as DOMRect)

describe('the plot', () => {
  it('draws one line from edge to edge, as high as the values on the scale', () => {
    show()
    // 182 high with a row of labels of 22: the plot is 160, and the scale takes 152 of it.
    expect(line().getAttribute('d')).toBe('M0 53.6L50 84L100 129.6')
    expect(line()).toHaveAttribute('vector-effect', 'non-scaling-stroke')
    expect(line().closest('svg')).toHaveAttribute('viewBox', '0 0 100 160')
    expect(line().closest('svg')).toHaveAttribute('preserveAspectRatio', 'none')
  })

  it('uses the whole height when nothing is written under it', () => {
    show({ points: pain.map(({ value, text }) => ({ value, text })) })
    expect(line().closest('svg')).toHaveAttribute('viewBox', '0 0 100 182')
  })

  it('draws a curve when asked, and straight pieces otherwise', () => {
    show({ smooth: true })
    expect(line().getAttribute('d')).toContain('C')
    show({ label: 'Straight' })
    expect(screen.getByRole('slider', { name: 'Straight' }).querySelector('path')?.getAttribute('d')).not.toContain('C')
  })

  it('draws a long series in straight pieces even when a curve is asked for', () => {
    show({ smooth: true, points: Array.from({ length: 80 }, (_, i) => ({ value: i % 10, text: String(i) })) })
    expect(line().getAttribute('d')).not.toContain('C')
  })

  it('keeps a value beyond the scale at its end', () => {
    show({ points: [{ value: 14, text: 'high' }, { value: -3, text: 'low' }] })
    expect(line().getAttribute('d')).toBe('M0 8L100 182')
  })

  it('puts a dot on every point only when asked', () => {
    show()
    expect(dots()).toHaveLength(0)
    show({ label: 'Dotted', dots: true })
    const dotted = Array.from(screen.getByRole('slider', { name: 'Dotted' }).querySelectorAll<HTMLElement>('[data-dot]'))
    expect(dotted.map((dot) => [dot.style.left, dot.style.bottom])).toEqual([
      ['0%', '106.4px'],
      ['50%', '76px'],
      ['100%', '30.4px'],
    ])
  })

  it('puts one point alone in the middle', () => {
    show({ points: [pain[0]], dots: true })
    expect(dots()[0].style.left).toBe('50%')
    expect(screen.getByText('Nov 20').style.transform).toBe('translateX(-50%)')
  })
})

describe('the scale and the labels', () => {
  it('names the values of the scale, with their unit', () => {
    show({ unit: '°' })
    expect(screen.getByText('0°')).toBeInTheDocument()
    expect(screen.getByText('5°')).toBeInTheDocument()
    expect(screen.getByText('10°').style.bottom).toBe('152px')
  })

  it('labels the points under the plot, the ends kept inside it', () => {
    show()
    expect(['Nov 20', 'Nov 28', 'Dec 1'].map((date) => screen.getByText(date).style.transform)).toEqual([
      'translateX(0px)',
      'translateX(-50%)',
      'translateX(-100%)',
    ])
  })

  it('labels fewer points of a long series, and fewer still where it is narrow', () => {
    show({ points: Array.from({ length: 13 }, (_, i) => ({ value: 5, label: `Day ${i + 1}`, text: 'Pain 5 / 10' })) })
    const shown = screen.getAllByText(/^Day/)
    expect(shown.map((l) => l.textContent)).toEqual(['Day 1', 'Day 3', 'Day 5', 'Day 7', 'Day 9', 'Day 11', 'Day 13'])
    // Every second one of them is dropped in a narrow container.
    expect(shown.filter((l) => !l.classList.contains('hidden')).map((l) => l.textContent)).toEqual(['Day 1', 'Day 5', 'Day 9', 'Day 13'])
  })

  it('writes a caption under the plot in place of the labels', () => {
    show({ caption: 'start → end' })
    expect(screen.getByText('start → end')).toBeInTheDocument()
    expect(screen.queryByText('Nov 20')).not.toBeInTheDocument()
  })

  it('draws levels across the plot and names them at the right end', () => {
    show({ marks: [{ value: 4, label: 'Usual' }, { value: 8, label: 'Too much', tone: 'critical' }] })
    const usual = plot().querySelector<HTMLElement>('[data-mark="Usual"]')
    const tooMuch = plot().querySelector<HTMLElement>('[data-mark="Too much"]')
    expect(usual?.style.bottom).toBe('60.8px')
    expect(usual).toHaveClass('border-dashed')
    expect(tooMuch).toHaveClass('border-dotted')
    expect(screen.getByText('Usual').style.bottom).toBe('60.8px')
    expect(screen.getByText('Too much').style.bottom).toBe('121.6px')
  })

  it('moves the names of two close levels apart, but not their lines', () => {
    show({ max: 180, marks: [{ value: 150, label: 'Target 150°' }, { value: 160, label: 'Limit 160°', tone: 'critical' }] })
    const gap = parseFloat(screen.getByText('Limit 160°').style.bottom) - parseFloat(screen.getByText('Target 150°').style.bottom)
    expect(gap).toBeCloseTo(14)
    const lines = ['Target 150°', 'Limit 160°'].map((name) => parseFloat(plot().querySelector<HTMLElement>(`[data-mark="${name}"]`)!.style.bottom))
    expect(lines[1] - lines[0]).toBeCloseTo((10 / 180) * 152)
  })
})

describe('as a scrubber', () => {
  const scrubber = (at = 1) => {
    const onAt = vi.fn()
    const view = show({ at, onAt })
    return { onAt, ...view }
  }

  it('keeps a marker on the point it is given, without words on the plot', () => {
    scrubber(1)
    expect(readout()).not.toBeNull()
    expect(readout()?.textContent).toBe('')
    expect(readout()?.querySelector<HTMLElement>('.rounded-full')?.style.left).toBe('50%')
    expect(plot()).toHaveAttribute('aria-valuenow', '2')
    expect(plot()).toHaveAttribute('aria-valuetext', 'Nov 28: Pain 5 / 10')
    expect(plot()).toHaveClass('cursor-ew-resize')
  })

  it('is not moved by a pointer that only passes over it', () => {
    const { onAt } = scrubber()
    layOut()
    fireEvent.pointerMove(plot(), { clientX: 395 })
    expect(onAt).not.toHaveBeenCalled()
  })

  it('asks to move while it is dragged, and stops when the pointer is let go', () => {
    const { onAt } = scrubber()
    layOut()
    fireEvent.pointerDown(plot(), { clientX: 105 })
    expect(onAt).toHaveBeenLastCalledWith(0)
    fireEvent.pointerMove(plot(), { clientX: 395 })
    expect(onAt).toHaveBeenLastCalledWith(2)
    fireEvent.pointerUp(plot())
    fireEvent.pointerMove(plot(), { clientX: 105 })
    expect(onAt).toHaveBeenCalledTimes(2)

    fireEvent.pointerDown(plot(), { clientX: 250 })
    fireEvent.pointerCancel(plot())
    fireEvent.pointerMove(plot(), { clientX: 395 })
    expect(onAt).toHaveBeenCalledTimes(3)
  })

  it('keeps hold of the pointer during a drag, where the browser can', () => {
    scrubber()
    const capture = vi.fn()
    plot().setPointerCapture = capture
    fireEvent.pointerDown(plot(), { clientX: 105, pointerId: 7 })
    expect(capture).toHaveBeenCalledWith(7)
  })

  it('asks to move with the arrow keys, from where it is', async () => {
    const { onAt } = scrubber(1)
    await userEvent.tab()
    await userEvent.keyboard('{ArrowRight}')
    expect(onAt).toHaveBeenLastCalledWith(2)
    await userEvent.keyboard('{Home}')
    expect(onAt).toHaveBeenLastCalledWith(0)
  })

  it('keeps its marker when the pointer leaves, on Escape and when focus moves on', async () => {
    const { onAt } = scrubber(1)
    fireEvent.pointerLeave(plot(), { pointerType: 'mouse' })
    await userEvent.tab()
    await userEvent.keyboard('{Escape}')
    await userEvent.tab()
    expect(onAt).not.toHaveBeenCalled()
    expect(readout()).not.toBeNull()
  })

  it('by itself takes no hold of the pointer', () => {
    show()
    layOut()
    const capture = vi.fn()
    plot().setPointerCapture = capture
    fireEvent.pointerDown(plot(), { clientX: 250 })
    expect(capture).not.toHaveBeenCalled()
    expect(plot()).toHaveClass('cursor-crosshair')
  })
})

describe('bands', () => {
  const bands = [
    { from: 0, to: 1, label: '1' },
    { from: 1, to: 2, label: '2', flagged: true },
  ]
  const band = (label: string) => plot().querySelector<HTMLElement>(`[data-band="${label}"]`)!

  it('shades each stretch behind the line, with its name above it', () => {
    const { container } = show({ bands })
    expect([band('1').style.left, band('1').style.width]).toEqual(['0%', '50%'])
    expect([band('2').style.left, band('2').style.width]).toEqual(['50%', '50%'])
    expect(band('1')).toHaveTextContent('1')
    // Room above the plot for the names.
    expect(container.firstElementChild).toHaveClass('pt-3.5')
  })

  it('draws a flagged stretch in the colour for something that needs attention', () => {
    show({ bands })
    expect(band('1')).not.toHaveAttribute('data-flagged')
    expect(band('1')).toHaveClass('bg-brand/[0.07]')
    expect(band('2')).toHaveAttribute('data-flagged', 'true')
    expect(band('2')).toHaveClass('bg-amber-400/20')
  })

  it('brings out the stretch the marker is in', () => {
    show({ bands, at: 0, onAt: vi.fn() })
    expect(band('1')).toHaveClass('bg-brand/20')
    expect(band('2')).toHaveClass('bg-amber-400/20')
    show({ label: 'Later', bands, at: 2, onAt: vi.fn() })
    expect(screen.getByRole('slider', { name: 'Later' }).querySelector('[data-band="2"]')).toHaveClass('bg-amber-400/40')
  })

  it('leaves no room above a chart without them', () => {
    const { container } = show()
    expect(container.firstElementChild).not.toHaveClass('pt-3.5')
  })
})

describe('reading a point', () => {
  it('shows nothing until the plot is pointed at', () => {
    show()
    expect(readout()).toBeNull()
    expect(plot()).toHaveAttribute('aria-valuenow', '3') // the newest point
    expect(plot()).toHaveAttribute('aria-valuemax', '3')
    expect(plot()).toHaveAttribute('aria-valuetext', 'Dec 1: Pain 2 / 10, after a rest day')
  })

  it('reads out the point nearest the pointer, and follows it', () => {
    show()
    layOut()
    fireEvent.pointerMove(plot(), { clientX: 260 })
    expect(words()).toHaveTextContent('Nov 28Pain 5 / 10')
    expect(plot()).toHaveAttribute('aria-valuetext', 'Nov 28: Pain 5 / 10')
    expect(words().style.left).toBe('50%')
    expect(words().style.bottom).toBe('88px') // above the point
    expect(words().style.transform).toBe('translate(-50%)') // jsdom's spelling of (-50%, 0)

    fireEvent.pointerMove(plot(), { clientX: 395 })
    expect(words()).toHaveTextContent('Dec 1Pain 2 / 10after a rest day')
  })

  it('opens the readout inward at the edges, and under a point near the top', () => {
    show()
    layOut()
    fireEvent.pointerMove(plot(), { clientX: 100 })
    // 7 of 10 is in the top part of the plot.
    expect(words().style.transform).toBe('translate(0px, 100%)')
    expect(words().style.bottom).toBe('94.4px')
    fireEvent.pointerMove(plot(), { clientX: 400 })
    expect(words().style.transform).toBe('translate(-100%)')
  })

  it('goes when the mouse leaves, and stays after a finger lifts', () => {
    show()
    layOut()
    fireEvent.pointerDown(plot(), { clientX: 250, pointerType: 'touch' })
    expect(readout()).not.toBeNull()
    fireEvent.pointerLeave(plot(), { pointerType: 'touch' })
    expect(readout()).not.toBeNull()
    fireEvent.pointerLeave(plot(), { pointerType: 'mouse' })
    expect(readout()).toBeNull()
  })

  it('leaves the label out of the readout of a point without one', () => {
    show({ points: [{ value: 3, text: '3°' }, { value: 6, text: '6°', detail: 'Shoulder angle' }] })
    layOut()
    fireEvent.pointerMove(plot(), { clientX: 100 })
    expect(words()).toHaveTextContent(/^3°$/)
    expect(plot()).toHaveAttribute('aria-valuetext', '3°')
  })

  it('goes through the points with the arrow keys, from the newest', async () => {
    show()
    await userEvent.tab()
    expect(plot()).toHaveFocus()
    expect(readout()).toBeNull()

    await userEvent.keyboard('{ArrowLeft}')
    expect(words()).toHaveTextContent('Nov 28')
    expect(plot()).toHaveAttribute('aria-valuenow', '2')
    await userEvent.keyboard('{ArrowLeft}{ArrowLeft}')
    expect(words()).toHaveTextContent('Nov 20') // it stops at the first point
    await userEvent.keyboard('{End}')
    expect(words()).toHaveTextContent('Dec 1')
    await userEvent.keyboard('{Home}')
    expect(plot()).toHaveAttribute('aria-valuenow', '1')
  })

  it('ignores other keys, and puts the readout away on Escape or when focus moves on', async () => {
    show()
    await userEvent.tab()
    await userEvent.keyboard('a')
    expect(readout()).toBeNull()
    await userEvent.keyboard('{ArrowRight}')
    expect(readout()).not.toBeNull()
    await userEvent.keyboard('{Escape}')
    expect(readout()).toBeNull()

    await userEvent.keyboard('{ArrowLeft}')
    expect(readout()).not.toBeNull()
    await userEvent.tab()
    expect(readout()).toBeNull()
  })
})

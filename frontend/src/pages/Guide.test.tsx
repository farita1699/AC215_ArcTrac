import { screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ApiError, api } from '../api/client'
import type { Roadmap } from '../api/types'
import { guide, makeRoadmap, patientAccount, therapistAccount } from '../test/fixtures'
import { fakeAuth, renderApp } from '../test/render'
import Guide from './Guide'

function show({ roadmap = makeRoadmap(), account = patientAccount }: { roadmap?: Roadmap; account?: typeof patientAccount } = {}) {
  vi.spyOn(api, 'roadmap').mockResolvedValue(roadmap)
  vi.spyOn(api, 'exerciseGuide').mockResolvedValue(guide)
  return renderApp(<Guide />, { route: '/guide', auth: fakeAuth({ account }) })
}

const unplaced = makeRoadmap({ surgery_date: null, weeks_since_surgery: null, current_stage: null })

describe('the recovery roadmap', () => {
  it('shows the stages with their explanations, the note and the source', async () => {
    show()
    expect(await screen.findByText('You are here: week 7')).toBeInTheDocument()
    expect(screen.getByText('The repair heals in a sling.')).toBeInTheDocument()
    expect(screen.getByText('Your surgeon may set a different pace.')).toBeInTheDocument()
    expect(screen.getByText('Source: AAOS rotator cuff rehabilitation guide.')).toBeInTheDocument()
  })

  it('asks a patient without a surgery date to add it', async () => {
    show({ roadmap: unplaced })
    expect(await screen.findByRole('link', { name: 'Add your surgery date' })).toHaveAttribute('href', '/profile')
    expect(screen.queryByText(/You are here/)).not.toBeInTheDocument()
  })

  it('does not ask a patient who has one', async () => {
    show()
    await screen.findByText('You are here: week 7')
    expect(screen.queryByRole('link', { name: 'Add your surgery date' })).not.toBeInTheDocument()
  })

  it('does not ask a physical therapist, who has no surgery date', async () => {
    show({ roadmap: unplaced, account: therapistAccount })
    expect(await screen.findByText('Protection')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Add your surgery date' })).not.toBeInTheDocument()
  })

  it('shows why the roadmap could not be loaded', async () => {
    vi.spyOn(api, 'roadmap').mockRejectedValue(new ApiError(500, 'The roadmap is not available'))
    vi.spyOn(api, 'exerciseGuide').mockResolvedValue(guide)
    renderApp(<Guide />, { auth: fakeAuth({ account: patientAccount }) })
    expect(await screen.findByRole('alert')).toHaveTextContent('The roadmap is not available')
    expect(await screen.findByRole('heading', { name: 'Forward raise' })).toBeInTheDocument()
  })
})

describe('the exercises', () => {
  const exercise = (name: string) => screen.getByRole('heading', { name }).closest('section') as HTMLElement

  it('describes each exercise under its everyday and clinical name', async () => {
    show()
    expect(await screen.findByRole('heading', { name: 'Forward raise' })).toBeInTheDocument()
    const raise = exercise('Forward raise')
    expect(within(raise).getByText('Shoulder flexion')).toBeInTheDocument()
    expect(within(raise).getByText('Raise the arm straight in front of you.')).toBeInTheDocument()
    expect(within(raise).getByRole('img', { name: 'The arm raised forward, side view' })).toBeInTheDocument()
    expect(within(raise).getByText('Side view')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Side raise' })).toBeInTheDocument()
    expect(within(exercise('Side raise')).getByText('Front view')).toBeInTheDocument()
  })

  it('gives the steps in order', async () => {
    show()
    await screen.findByRole('heading', { name: 'Forward raise' })
    const steps = within(within(exercise('Forward raise')).getByRole('list')).getAllByRole('listitem')
    expect(steps.map((s) => s.textContent)).toEqual(['Stand tall.', 'Raise the arm forward.'])
  })

  it('says how to record it and what ArcTrac looks at', async () => {
    show()
    await screen.findByRole('heading', { name: 'Forward raise' })
    const raise = exercise('Forward raise')
    expect(within(raise).getByText('Stand side-on to the camera. Keep head to hips in the picture.')).toBeInTheDocument()
    const terms = within(raise).getAllByRole('term').map((t) => t.textContent)
    const cues = within(raise).getAllByRole('definition').map((d) => d.textContent)
    expect(terms).toEqual(['Shoulder stays down', 'Elbow stays straight'])
    expect(cues).toEqual(['Keep the shoulder away from the ear.', 'Keep the arm long.'])
  })

  it('lists the exercises as links that jump to their sheets', async () => {
    show()
    await screen.findByRole('heading', { name: 'Forward raise' })
    const jump = within(screen.getByRole('navigation', { name: 'Exercises' })).getAllByRole('link')
    expect(jump.map((link) => link.textContent)).toEqual(guide.exercises.map((e) => e.name))
    expect(jump[0]).toHaveAttribute('href', '#flexion')
    expect(exercise('Forward raise')).toHaveAttribute('id', 'flexion')
  })

  it('opens on the sheet the address names, as the Record page links to it', async () => {
    const scrollIntoView = vi.mocked(Element.prototype.scrollIntoView)
    scrollIntoView.mockClear()
    vi.spyOn(api, 'roadmap').mockResolvedValue(makeRoadmap())
    vi.spyOn(api, 'exerciseGuide').mockResolvedValue(guide)
    renderApp(<Guide />, { route: '/guide#abduction', auth: fakeAuth({ account: patientAccount }) })
    await screen.findByRole('heading', { name: 'Side raise' })
    expect(scrollIntoView).toHaveBeenCalledTimes(1)
    expect(scrollIntoView.mock.contexts[0]).toBe(exercise('Side raise'))
  })

  it('stays at the top when the address names no sheet, or one that is not there', async () => {
    const scrollIntoView = vi.mocked(Element.prototype.scrollIntoView)
    scrollIntoView.mockClear()
    show()
    await screen.findByRole('heading', { name: 'Forward raise' })
    expect(scrollIntoView).not.toHaveBeenCalled()
  })

  it('leads a patient from an exercise to recording it', async () => {
    show()
    await screen.findByRole('heading', { name: 'Forward raise' })
    expect(within(exercise('Forward raise')).getByRole('link', { name: 'Record this exercise' })).toHaveAttribute('href', '/record?exercise=flexion')
  })

  it('does not offer recording to a physical therapist', async () => {
    show({ account: therapistAccount })
    await screen.findByRole('heading', { name: 'Forward raise' })
    expect(screen.queryByRole('link', { name: 'Record this exercise' })).not.toBeInTheDocument()
  })

  it("shows the guide's safety note", async () => {
    show()
    expect(await screen.findByText('Stop if you feel sharp pain.')).toBeInTheDocument()
  })

  it('shows why the exercises could not be loaded', async () => {
    vi.spyOn(api, 'roadmap').mockResolvedValue(makeRoadmap())
    vi.spyOn(api, 'exerciseGuide').mockRejectedValue(new ApiError(500, 'The guide is not available'))
    renderApp(<Guide />, { auth: fakeAuth({ account: patientAccount }) })
    expect(await screen.findByRole('alert')).toHaveTextContent('The guide is not available')
    expect(screen.queryByRole('heading', { name: 'Forward raise' })).not.toBeInTheDocument()
  })
})

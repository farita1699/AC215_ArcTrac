import { screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ApiError, api } from '../api/client'
import type { Handbook as Book, LibrarySource } from '../api/types'
import { renderApp } from '../test/render'
import Handbook from './Handbook'

const handbooks: Book[] = [
  { title: 'Rotator Cuff Tears: Surgical Treatment Options', publisher: 'AAOS OrthoInfo', kind: 'Patient guide', url: 'https://orthoinfo.aaos.org/rotator-cuff' },
  { title: 'Shoulder pain', publisher: 'NHS', kind: 'Web page', url: 'https://www.nhs.uk/shoulder-pain' },
]

const sources: LibrarySource[] = [
  { source_id: 'aaos-2019', title: 'AAOS rotator cuff guideline', year: 2019, evidence_level: 'clinical_practice_guideline', intervention_type: null },
  { source_id: 'moon', title: 'MOON shoulder protocol', year: null, evidence_level: null, intervention_type: 'exercise' },
]

function show(over: { handbooks?: Book[]; sources?: LibrarySource[] } = {}) {
  vi.spyOn(api, 'handbooks').mockResolvedValue({ handbooks: over.handbooks ?? handbooks })
  vi.spyOn(api, 'library').mockResolvedValue({ sources: over.sources ?? sources })
  return renderApp(<Handbook />)
}

describe('Handbook', () => {
  it("links each handbook to its publisher's site, in a new tab", async () => {
    show()
    const link = await screen.findByRole('link', { name: 'Rotator Cuff Tears: Surgical Treatment Options' })
    expect(link).toHaveAttribute('href', 'https://orthoinfo.aaos.org/rotator-cuff')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', expect.stringContaining('noopener'))
    expect(screen.getByRole('link', { name: 'Shoulder pain' })).toHaveAttribute('href', 'https://www.nhs.uk/shoulder-pain')
  })

  it('names the publisher and the kind of each handbook', async () => {
    show()
    const row = (await screen.findByRole('link', { name: 'Shoulder pain' })).closest('li') as HTMLElement
    expect(within(row).getByText('NHS')).toBeInTheDocument()
    expect(within(row).getByText('Web page')).toBeInTheDocument()
  })

  it('reminds the reader that their own care team comes first', () => {
    show()
    expect(
      screen.getByText('These are general guides. The instructions from your own surgeon and physical therapist come first.'),
    ).toBeInTheDocument()
  })

  it("lists the sources ArcTrac's answers draw on, with year and kind of evidence", async () => {
    show()
    const heading = await screen.findByRole('heading', { name: "What ArcTrac's own answers draw on" })
    const rows = within(heading.closest('section') as HTMLElement).getAllByRole('listitem')
    expect(rows[0]).toHaveTextContent('AAOS rotator cuff guideline (2019)')
    expect(within(rows[0]).getByText('clinical practice guideline')).toBeInTheDocument()
    // no year and no evidence level: just the title
    expect(rows[1]).toHaveTextContent(/^MOON shoulder protocol$/)
  })

  it('leaves that list out when there are no sources', async () => {
    show({ sources: [] })
    await screen.findByRole('link', { name: 'Shoulder pain' })
    expect(screen.queryByRole('heading', { name: "What ArcTrac's own answers draw on" })).not.toBeInTheDocument()
  })

  it('shows why the handbooks could not be loaded', async () => {
    vi.spyOn(api, 'handbooks').mockRejectedValue(new ApiError(500, 'The handbooks are not available'))
    vi.spyOn(api, 'library').mockResolvedValue({ sources: [] })
    renderApp(<Handbook />)
    expect(await screen.findByRole('alert')).toHaveTextContent('The handbooks are not available')
  })
})

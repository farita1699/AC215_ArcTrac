import { act, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, api } from '../api/client'
import type { News as NewsData, NewsItem } from '../api/types'
import { fmtDate } from '../components/format'
import { renderApp } from '../test/render'
import News from './News'

const topics = [
  { key: 'telerehab', label: 'Remote therapy' },
  { key: 'vr', label: 'Virtual reality' },
]

const article = (over: Partial<NewsItem> = {}): NewsItem => ({
  id: 1,
  topic: 'telerehab',
  title: 'Telerehabilitation after rotator cuff repair',
  journal: 'Journal of Shoulder and Elbow Surgery',
  authors: 'Lee J, Park S',
  published_on: '2026-11-20',
  abstract: 'A randomised trial of home video sessions against clinic visits.',
  url: 'https://europepmc.org/article/MED/1',
  open_access: true,
  ...over,
})

const vrArticle = article({
  id: 2,
  topic: 'vr',
  title: 'Virtual reality for shoulder exercise',
  journal: null,
  authors: null,
  published_on: null,
  abstract: null,
  url: 'https://europepmc.org/article/MED/2',
  open_access: false,
})

const answer = (over: Partial<NewsData> = {}): NewsData => ({
  items: [article(), vrArticle],
  topics,
  refreshed_at: '2026-12-02T09:00:00Z',
  refreshing: false,
  ...over,
})

function show(data: NewsData = answer()) {
  const load = vi.spyOn(api, 'news').mockResolvedValue(data)
  return { ...renderApp(<News />), load }
}

const item = (title: string) => screen.getByRole('link', { name: title }).closest('li') as HTMLElement

afterEach(() => {
  vi.useRealTimers()
})

describe('the articles', () => {
  it('link to the article on its own site, in a new tab', async () => {
    show()
    const link = await screen.findByRole('link', { name: 'Telerehabilitation after rotator cuff repair' })
    expect(link).toHaveAttribute('href', 'https://europepmc.org/article/MED/1')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', expect.stringContaining('noopener'))
  })

  it('show the journal, date, topic, authors and whether it is free to read', async () => {
    show()
    await screen.findByRole('link', { name: 'Telerehabilitation after rotator cuff repair' })
    const first = within(item('Telerehabilitation after rotator cuff repair'))
    expect(first.getByText('Journal of Shoulder and Elbow Surgery')).toBeInTheDocument()
    expect(first.getByText('Nov 20, 2026')).toBeInTheDocument()
    expect(first.getByText('Remote therapy')).toBeInTheDocument()
    expect(first.getByText('Lee J, Park S')).toBeInTheDocument()
    expect(first.getByText('Free to read')).toBeInTheDocument()
  })

  it('leave out what an article does not have', async () => {
    show()
    await screen.findByRole('link', { name: 'Virtual reality for shoulder exercise' })
    const second = within(item('Virtual reality for shoulder exercise'))
    expect(second.getByText('Virtual reality')).toBeInTheDocument()
    expect(second.queryByText('Free to read')).not.toBeInTheDocument()
    expect(second.queryByRole('button')).not.toBeInTheDocument()
  })

  it('open and close the whole summary', async () => {
    const { user } = show()
    await screen.findByRole('link', { name: 'Telerehabilitation after rotator cuff repair' })
    const first = within(item('Telerehabilitation after rotator cuff repair'))
    expect(first.getByText('A randomised trial of home video sessions against clinic visits.')).toBeInTheDocument()

    const more = first.getByRole('button', { name: 'Show the whole summary' })
    expect(more).toHaveAttribute('aria-expanded', 'false')
    await user.click(more)
    expect(first.getByRole('button', { name: 'Show less' })).toHaveAttribute('aria-expanded', 'true')
    await user.click(first.getByRole('button', { name: 'Show less' }))
    expect(first.getByRole('button', { name: 'Show the whole summary' })).toHaveAttribute('aria-expanded', 'false')
  })

  it('say when the index was last checked', async () => {
    show()
    expect(await screen.findByText(new RegExp(`last checked ${fmtDate('2026-12-02T09:00:00Z')}\\.`))).toBeInTheDocument()
  })

  it('say nothing about the last check when there was none', async () => {
    show(answer({ items: [], refreshed_at: null }))
    expect(await screen.findByText('No articles to show for this topic yet.')).toBeInTheDocument()
    expect(screen.queryByText(/last checked/)).not.toBeInTheDocument()
  })

  it('show why they could not be loaded', async () => {
    vi.spyOn(api, 'news').mockRejectedValue(new ApiError(502, 'The research index did not answer'))
    renderApp(<News />)
    expect(await screen.findByRole('alert')).toHaveTextContent('The research index did not answer')
  })
})

describe('topics', () => {
  const topic = (name: string) => within(screen.getByRole('group', { name: 'Topic' })).getByRole('button', { name })

  it('start on all topics', async () => {
    const { load } = show()
    await screen.findByRole('link', { name: 'Telerehabilitation after rotator cuff repair' })
    expect(load).toHaveBeenCalledWith(undefined)
    expect(topic('All topics')).toHaveAttribute('aria-pressed', 'true')
    expect(topic('Remote therapy')).toHaveAttribute('aria-pressed', 'false')
    expect(topic('Virtual reality')).toHaveAttribute('aria-pressed', 'false')
  })

  it('ask the server for one topic when it is chosen, and drop the topic labels', async () => {
    const { user, load } = show()
    await screen.findByRole('link', { name: 'Telerehabilitation after rotator cuff repair' })
    load.mockResolvedValue(answer({ items: [vrArticle] }))
    await user.click(topic('Virtual reality'))

    expect(load).toHaveBeenLastCalledWith('vr')
    expect(topic('Virtual reality')).toHaveAttribute('aria-pressed', 'true')
    expect(topic('All topics')).toHaveAttribute('aria-pressed', 'false')
    await vi.waitFor(() =>
      expect(screen.queryByRole('link', { name: 'Telerehabilitation after rotator cuff repair' })).not.toBeInTheDocument(),
    )
    // Every article is of the chosen topic, so the label would say nothing.
    expect(within(item('Virtual reality for shoulder exercise')).queryByText('Virtual reality')).not.toBeInTheDocument()
  })

  it('keep the list on screen while another topic loads', async () => {
    const { user, load } = show()
    await screen.findByRole('link', { name: 'Telerehabilitation after rotator cuff repair' })
    load.mockReturnValue(new Promise(() => {}))
    await user.click(topic('Virtual reality'))
    expect(screen.getByRole('link', { name: 'Telerehabilitation after rotator cuff repair' })).toBeInTheDocument()
    expect(topic('Virtual reality')).toHaveAttribute('aria-pressed', 'true')
  })
})

describe('while the server fetches new articles', () => {
  it('says so, looks again every few seconds, and stops once they have arrived', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const fetching = answer({ items: [], refreshed_at: null, refreshing: true })
    const load = vi
      .spyOn(api, 'news')
      .mockResolvedValueOnce(fetching)
      // the server says "refreshing" only once; until its time of last check moves, the page keeps looking
      .mockResolvedValueOnce({ ...fetching, refreshing: false })
      .mockResolvedValue(answer())
    renderApp(<News />)
    expect(await screen.findByText('Fetching the latest articles…')).toBeInTheDocument()
    expect(load).toHaveBeenCalledTimes(1)

    await act(() => vi.advanceTimersByTimeAsync(4000))
    expect(load).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('status')).toHaveTextContent('Fetching the latest articles…')

    await act(() => vi.advanceTimersByTimeAsync(4000))
    expect(load).toHaveBeenCalledTimes(3)
    expect(await screen.findByRole('link', { name: 'Telerehabilitation after rotator cuff repair' })).toBeInTheDocument()

    await act(() => vi.advanceTimersByTimeAsync(20_000))
    expect(load).toHaveBeenCalledTimes(3)
  })

  it('does not look again when nothing is being fetched', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { load } = show()
    await screen.findByRole('link', { name: 'Telerehabilitation after rotator cuff repair' })
    await act(() => vi.advanceTimersByTimeAsync(20_000))
    expect(load).toHaveBeenCalledTimes(1)
  })
})

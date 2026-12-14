import { afterEach, describe, expect, it, vi } from 'vitest'
import { STATUS, exerciseLabel, fmtDate, fmtDay, fmtShortDay, phaseLabel, plural, stageWeeks, weeksSince } from './format'

describe('exerciseLabel', () => {
  it('writes an exercise key as words with a capital', () => {
    expect(exerciseLabel('flexion')).toBe('Flexion')
    expect(exerciseLabel('external_rotation')).toBe('External rotation')
  })
})

describe('phaseLabel', () => {
  it('names a numbered phase', () => {
    expect(phaseLabel('phase_1')).toBe('Phase 1')
    expect(phaseLabel('phase_4')).toBe('Phase 4')
  })

  it('shows any other phase with spaces for underscores', () => {
    expect(phaseLabel('late_strengthening')).toBe('late strengthening')
  })
})

describe('fmtDate', () => {
  it('shows a moment as month, day and time in English', () => {
    // 20:30 UTC is 3:30 in the afternoon in the test zone (New York, winter).
    expect(fmtDate('2026-12-02T20:30:00Z')).toMatch(/^Dec 2, 3:30\sPM$/)
  })
})

describe('fmtDay', () => {
  const zone = process.env.TZ
  afterEach(() => {
    process.env.TZ = zone
  })

  it('shows a calendar date with the year', () => {
    expect(fmtDay('2026-12-02')).toBe('Dec 2, 2026')
  })

  it('leaves the year out when asked', () => {
    expect(fmtDay('2026-12-02', false)).toBe('Dec 2')
  })

  it('does not shift the day in time zones on either side of UTC', () => {
    for (const tz of ['America/Los_Angeles', 'America/New_York', 'UTC', 'Asia/Tokyo', 'Pacific/Kiritimati']) {
      process.env.TZ = tz
      expect(fmtDay('2026-12-02'), tz).toBe('Dec 2, 2026')
      expect(fmtDay('2026-01-01'), tz).toBe('Jan 1, 2026')
      expect(fmtDay('2024-02-29', false), tz).toBe('Feb 29')
    }
  })

  it('is checked in a zone where reading the date as UTC would give the day before', () => {
    // The mistake fmtDay avoids. If this stops holding, the test above proves less.
    process.env.TZ = 'America/New_York'
    expect(new Date('2026-12-02').getDate()).toBe(1)
  })
})

describe('weeksSince', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('counts whole weeks from a calendar date to today', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 2, 12, 0))
    expect(weeksSince('2026-12-02')).toBe(0)
    expect(weeksSince('2026-11-26')).toBe(0) // six days
    expect(weeksSince('2026-11-25')).toBe(1)
    expect(weeksSince('2026-09-09')).toBe(12)
  })

  it('is never negative for a date still to come', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 2, 12, 0))
    expect(weeksSince('2027-01-15')).toBe(0)
  })
})

describe('plural', () => {
  it('adds an s except for exactly one', () => {
    expect(plural(1, 'day')).toBe('1 day')
    expect(plural(0, 'day')).toBe('0 days')
    expect(plural(3, 'session')).toBe('3 sessions')
  })
})

describe('fmtShortDay', () => {
  it('shows the day of a moment as month and day, in the local zone', () => {
    expect(fmtShortDay('2026-12-02T20:30:00Z')).toBe('Dec 2')
    // Three in the morning in UTC is still the evening before in New York.
    expect(fmtShortDay('2026-12-02T03:00:00Z')).toBe('Dec 1')
  })
})

describe('stageWeeks', () => {
  const stage = { key: 'active_motion', title: 'Active motion', summary: '' }

  it('names the weeks a stage runs over', () => {
    expect(stageWeeks({ ...stage, from_week: 6, to_week: 12 })).toBe('Weeks 6 to 12')
  })

  it('names only the start of a stage with no end', () => {
    expect(stageWeeks({ ...stage, from_week: 20, to_week: null })).toBe('From week 20')
  })
})

describe('STATUS', () => {
  it('has a name and a tone for every status a session can have', () => {
    expect(Object.keys(STATUS).sort()).toEqual(['complete', 'failed', 'needs_retake', 'processing', 'queued'])
    for (const { label } of Object.values(STATUS)) expect(label).toMatch(/^[A-Z]/)
    expect(STATUS.needs_retake).toEqual({ tone: 'warn', label: 'Retake needed' })
    expect(STATUS.complete).toEqual({ tone: 'ok', label: 'Complete' })
  })
})

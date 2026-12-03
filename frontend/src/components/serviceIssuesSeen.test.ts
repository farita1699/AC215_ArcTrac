import { beforeEach, describe, expect, it, vi } from 'vitest'
import { issuesSeen, markIssuesSeen } from './serviceIssuesSeen'

beforeEach(() => {
  window.localStorage.clear()
})

describe('remembering that the service-issue dialog was shown', () => {
  it('has seen nothing at first', () => {
    expect(issuesSeen(7)).toBe(false)
  })

  it('remembers each session by itself', () => {
    markIssuesSeen(7)
    expect(issuesSeen(7)).toBe(true)
    expect(issuesSeen(8)).toBe(false)
  })

  it('keeps it in the browser, so it survives a reload', () => {
    markIssuesSeen(7)
    expect(window.localStorage.getItem('arctrac:service-issues-seen:7')).toBe('1')
  })

  it('counts as not seen when browser storage cannot be read', () => {
    markIssuesSeen(7)
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError')
    })
    expect(issuesSeen(7)).toBe(false)
  })

  it('carries on when browser storage cannot be written', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    expect(() => markIssuesSeen(7)).not.toThrow()
    expect(issuesSeen(7)).toBe(false)
  })
})

// Remembers per session that the service-issue dialog was shown, so it pops up
// once. Browser storage can be unavailable (private mode, blocked site data);
// the dialog then simply shows again.

const key = (sessionId: number) => `arctrac:service-issues-seen:${sessionId}`

export function issuesSeen(sessionId: number): boolean {
  try {
    return window.localStorage.getItem(key(sessionId)) === '1'
  } catch {
    return false
  }
}

export function markIssuesSeen(sessionId: number): void {
  try {
    window.localStorage.setItem(key(sessionId), '1')
  } catch {
    // Storage unavailable: nothing to remember.
  }
}

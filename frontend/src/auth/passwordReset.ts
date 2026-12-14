// Password reset, as the pages see it. A prototype: nothing here talks to the server
// and no email is sent. The backend has no reset yet (accounts have no email address),
// so these functions only wait a moment and answer the way the real endpoints would.
// When the backend has them, replace the two bodies with api calls:
//   POST /api/v1/auth/password-reset          { email }            -> 202, whatever the email
//   POST /api/v1/auth/password-reset/confirm  { token, password }  -> 204
// Then also: remove previewResetLink and the "Prototype" notes in ForgotPassword,
// ResetPassword and Register; send the email from Register; show the "link does not
// work" view when the server refuses a used or expired token; and make the gateway's
// access-code page keep the query string (frontend/gateway/app.py passes only the path
// as `next`), or an emailed link arrives without its token.

/** How long a reset link stays valid, for the words on the pages. */
export const RESET_LINK_HOURS = 1

/** About as long as a real request takes, so the pages show their busy state. */
const DELAY_MS = 600

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** A random token of 48 hex characters. `crypto.getRandomValues` rather than
 *  `randomUUID`, which browsers offer only on HTTPS or localhost. */
function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24))
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

/** Ask for a reset link to be emailed to `email`. It answers the same whether or not
 *  an account uses that address, so the page cannot be used to find out who has one. */
export async function requestPasswordReset(email: string): Promise<void> {
  void email // the real endpoint sends it; the prototype has nowhere to send it
  await pause(DELAY_MS)
}

/** The address the email would link to. The prototype shows it on the page instead,
 *  so the rest of the flow can still be tried. */
export function previewResetLink(): string {
  return `/reset-password?token=${randomToken()}`
}

/** Set a new password with the token from a reset link. Rejects an empty token;
 *  the real endpoint would also reject one that is unknown, used or expired. */
export async function confirmPasswordReset(token: string, password: string): Promise<void> {
  if (!token.trim()) throw new Error('This reset link is not valid. Ask for a new one.')
  void password // checked by the page here; the real endpoint checks it again
  await pause(DELAY_MS)
}

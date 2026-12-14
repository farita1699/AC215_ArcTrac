import { screen } from '@testing-library/react'
import type { UserEvent } from '@testing-library/user-event'
import { describe, expect, it, vi, type MockInstance } from 'vitest'
import { ApiError } from '../api/client'
import * as reset from '../auth/passwordReset'
import { renderApp } from '../test/render'
import ForgotPassword from './ForgotPassword'

const LINK = /^\/reset-password\?token=[0-9a-f]{48}$/

// The real request waits on a timer; the spy answers at once. The reset link is the
// real one, so the tests see the address the page would show.
function show(request = vi.fn(async (_email: string) => {})) {
  vi.spyOn(reset, 'requestPasswordReset').mockImplementation(request)
  const preview = vi.spyOn(reset, 'previewResetLink')
  const view = renderApp(<ForgotPassword />, { route: '/forgot-password' })
  return { ...view, request, preview }
}

const email = () => screen.getByLabelText('Email')
const sendLink = () => screen.getByRole('button', { name: 'Send reset link' })
const resetLink = () => screen.getByRole('link', { name: 'Open the reset link' })

async function sendFor(user: UserEvent, address = 'maria@example.com') {
  await user.type(email(), address)
  await user.click(sendLink())
  await screen.findByRole('heading', { level: 1, name: 'Check your email' })
}

describe('ForgotPassword', () => {
  it('asks for the email address and links back to signing in', () => {
    show()
    expect(screen.getByRole('heading', { level: 1, name: 'Reset your password' })).toBeInTheDocument()
    expect(
      screen.getByText('Enter the email address on your account and ArcTrac will email you a link to choose a new password.'),
    ).toBeInTheDocument()
    expect(email()).toHaveAttribute('type', 'email')
    expect(email()).toHaveFocus()
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login')
  })

  it('sends the address without spaces and in lowercase', async () => {
    const { user, request } = show()
    await user.type(email(), '  Maria.Lopez@Example.COM ')
    await user.click(sendLink())
    expect(request).toHaveBeenCalledTimes(1)
    expect(request).toHaveBeenCalledWith('maria.lopez@example.com')
  })

  it('shows that it is sending and cannot be sent twice', async () => {
    const { user, request } = show(vi.fn(() => new Promise<void>(() => {})))
    await user.type(email(), 'maria@example.com{Enter}')
    const button = screen.getByRole('button', { name: 'Sending…' })
    expect(button).toBeDisabled()
    await user.click(button)
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('does not send an empty or malformed address', async () => {
    const { user, request } = show()
    await user.click(sendLink())
    expect(email()).toBeInvalid()

    await user.type(email(), 'maria')
    await user.click(sendLink())
    expect(email()).toBeInvalid()
    expect(request).not.toHaveBeenCalled()
  })

  it('says where the link went, without saying whether the account exists', async () => {
    const { user } = show()
    await sendFor(user, 'Maria@Example.com')

    expect(screen.getByRole('status')).toHaveTextContent(
      'If an ArcTrac account uses maria@example.com, a link to reset its password is on its way.',
    )
    expect(screen.getByText('maria@example.com').tagName).toBe('STRONG')
    expect(screen.getByText(/The link works once and expires in 1 hour\./)).toHaveTextContent(/check your spam or junk folder\.$/)
    expect(screen.queryByLabelText('Email')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login')
  })

  it('counts the hours in the plural when the link lasts longer', async () => {
    // The constant is typed as exactly 1; the spy is told it is any number of hours.
    const hours = vi.spyOn(reset, 'RESET_LINK_HOURS', 'get') as MockInstance<() => number>
    hours.mockReturnValue(2)
    const { user } = show()
    await sendFor(user)
    expect(screen.getByText(/The link works once and expires in 2 hours\./)).toBeInTheDocument()
  })

  it('says plainly that no email is sent and links to the next step instead', async () => {
    const { user, preview } = show()
    await sendFor(user)
    expect(screen.getByText('Prototype:').closest('div')).toHaveTextContent(
      'Prototype: no email is actually sent. Open the reset link to try the next step.',
    )
    // Announced with the "on its way" sentence, never without it.
    expect(screen.getByRole('status')).toHaveTextContent('Prototype: no email is actually sent.')
    expect(resetLink().getAttribute('href')).toMatch(LINK)
    expect(preview).toHaveBeenCalledTimes(1)
  })

  it('sends it again to the same address, with a new link', async () => {
    const { user, request, preview } = show()
    await sendFor(user)
    const first = resetLink().getAttribute('href')

    // While the second email is on its way, the page keeps the link it has.
    let answer = () => {}
    request.mockImplementationOnce(() => new Promise<void>((resolve) => { answer = resolve }))
    await user.click(screen.getByRole('button', { name: 'Send it again' }))
    expect(screen.getByRole('button', { name: 'Sending…' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Use a different email' })).toBeDisabled()
    expect(resetLink()).toHaveAttribute('href', first)
    expect(preview).toHaveBeenCalledTimes(1)

    answer()
    expect(await screen.findByRole('button', { name: 'Send it again' })).toBeEnabled()
    expect(request).toHaveBeenCalledTimes(2)
    expect(request).toHaveBeenLastCalledWith('maria@example.com')
    expect(screen.getByRole('status')).toHaveTextContent(
      'If an ArcTrac account uses maria@example.com, a new link to reset its password is on its way.',
    )
    expect(resetLink().getAttribute('href')).toMatch(LINK)
    expect(resetLink()).not.toHaveAttribute('href', first)
  })

  it('goes back to an empty form for a different address', async () => {
    const { user, request } = show()
    await sendFor(user)
    await user.click(screen.getByRole('button', { name: 'Use a different email' }))

    expect(screen.getByRole('heading', { level: 1, name: 'Reset your password' })).toBeInTheDocument()
    expect(email()).toHaveValue('')
    expect(email()).toHaveFocus()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Open the reset link' })).not.toBeInTheDocument()

    await sendFor(user, 'lopez@example.org')
    expect(request).toHaveBeenLastCalledWith('lopez@example.org')
    expect(screen.getByRole('status')).toHaveTextContent(
      'If an ArcTrac account uses lopez@example.org, a link to reset its password is on its way.',
    )
  })

  it('shows why the request failed and lets the user try again', async () => {
    const { user, request } = show(vi.fn().mockRejectedValue(new ApiError(0, 'Could not reach ArcTrac.')))
    await user.type(email(), 'maria@example.com')
    await user.click(sendLink())

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not reach ArcTrac.')
    expect(sendLink()).toBeEnabled()
    expect(email()).toHaveValue('maria@example.com')

    // A second try clears the old error while it is on its way.
    request.mockReturnValue(new Promise(() => {}))
    await user.click(sendLink())
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(request).toHaveBeenCalledTimes(2)
  })

  it('shows why sending again failed, keeps the address and lets the user try again', async () => {
    const { user, request } = show()
    await sendFor(user)
    request.mockRejectedValueOnce(new ApiError(0, 'Could not reach ArcTrac.'))
    await user.click(screen.getByRole('button', { name: 'Send it again' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not reach ArcTrac.')
    expect(screen.getByRole('button', { name: 'Send it again' })).toBeEnabled()
    expect(screen.getByRole('status')).toHaveTextContent('maria@example.com')

    // Starting over leaves the error behind.
    await user.click(screen.getByRole('button', { name: 'Use a different email' }))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})

import { screen } from '@testing-library/react'
import type { UserEvent } from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { confirmPasswordReset } from '../auth/passwordReset'
import { renderApp } from '../test/render'
import ResetPassword from './ResetPassword'

// The real function waits as long as a request would; the tests answer at once.
vi.mock('../auth/passwordReset', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../auth/passwordReset')>()),
  confirmPasswordReset: vi.fn(),
}))

const WITH_TOKEN = '/reset-password?token=abc123'

function show(answer: () => Promise<void> = async () => {}, route = WITH_TOKEN) {
  const confirm = vi.mocked(confirmPasswordReset)
  confirm.mockReset()
  confirm.mockImplementation(answer)
  const view = renderApp(<ResetPassword />, { route })
  return { ...view, confirm }
}

const password = () => screen.getByLabelText(/^New password(?! again)/)
const again = () => screen.getByLabelText('New password again')
const save = () => screen.getByRole('button', { name: 'Save new password' })

async function fill(user: UserEvent, pass = 'long enough', repeat = pass) {
  await user.type(password(), pass)
  await user.type(again(), repeat)
}

describe('ResetPassword', () => {
  it('asks for the new password twice and hides it', () => {
    show()
    expect(screen.getByRole('heading', { level: 1, name: 'Choose a new password' })).toBeInTheDocument()
    expect(password()).toHaveAttribute('type', 'password')
    expect(password()).toHaveAttribute('autocomplete', 'new-password')
    expect(password()).toHaveFocus()
    expect(again()).toHaveAttribute('type', 'password')
    expect(again()).toHaveAttribute('autocomplete', 'new-password')
    expect(screen.getByText('At least 8 characters.')).toBeInTheDocument()
  })

  it('sends the token from the link and the new password', async () => {
    const { user, confirm } = show()
    await fill(user)
    await user.click(save())
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(confirm).toHaveBeenCalledWith('abc123', 'long enough')
  })

  it('shows that it is saving and cannot be sent twice', async () => {
    const { user, confirm } = show(() => new Promise<void>(() => {}))
    await fill(user)
    await user.click(save())
    const button = screen.getByRole('button', { name: 'Saving…' })
    expect(button).toBeDisabled()
    await user.click(button)
    expect(confirm).toHaveBeenCalledTimes(1)
  })

  it('stops when the two passwords differ', async () => {
    const { user, confirm } = show()
    await fill(user, 'long enough', 'long enouhg')
    await user.click(save())
    expect(screen.getByRole('alert')).toHaveTextContent('The two passwords are not the same.')
    expect(confirm).not.toHaveBeenCalled()
    expect(save()).toBeEnabled()
  })

  it('sends the form once the passwords are made the same', async () => {
    const { user, confirm } = show(() => new Promise<void>(() => {}))
    await fill(user, 'long enough', 'long enouhg')
    await user.click(save())
    await user.clear(again())
    await user.type(again(), 'long enough')
    await user.click(save())
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(confirm).toHaveBeenCalledWith('abc123', 'long enough')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('does not send a password shorter than 8 characters', async () => {
    const { user, confirm } = show()
    // The browser refuses it by itself; jsdom does not check minLength, so the page's own check is what stops it here.
    expect(password()).toHaveAttribute('minlength', '8')
    await fill(user, 'short')
    await user.click(save())
    expect(screen.getByRole('alert')).toHaveTextContent('The new password needs at least 8 characters.')
    expect(confirm).not.toHaveBeenCalled()
  })

  it('does not send an empty form', async () => {
    const { user, confirm } = show()
    await user.click(save())
    expect(confirm).not.toHaveBeenCalled()
    expect(password()).toBeInvalid()
  })

  it('shows a refusal and lets the user try again with what they typed', async () => {
    const { user, confirm } = show(() => Promise.reject(new Error('This reset link is not valid. Ask for a new one.')))
    await fill(user)
    await user.click(save())

    expect(await screen.findByRole('alert')).toHaveTextContent('This reset link is not valid. Ask for a new one.')
    expect(save()).toBeEnabled()
    expect(password()).toHaveValue('long enough')
    expect(again()).toHaveValue('long enough')

    // A second try clears the old error while it is on its way.
    confirm.mockImplementation(() => new Promise<void>(() => {}))
    await user.click(save())
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(confirm).toHaveBeenCalledTimes(2)
  })

  it('says the password is changed, and that the prototype did not really change it', async () => {
    const { user } = show()
    await fill(user)
    await user.click(save())

    expect(await screen.findByRole('heading', { level: 1, name: 'Password changed' })).toBeInTheDocument()
    const note = screen.getByRole('status')
    expect(note).toHaveTextContent('Prototype:')
    expect(note).toHaveTextContent('your password was not actually changed')
    expect(note).toHaveTextContent('keep signing in with your current password')
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login')
    expect(screen.queryByRole('button', { name: 'Save new password' })).not.toBeInTheDocument()
  })

  it('links back to signing in', () => {
    show()
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login')
  })

  it('explains a link without a token and offers a new one', () => {
    const { confirm } = show(undefined, '/reset-password')
    expect(screen.getByRole('heading', { level: 1, name: 'This link does not work' })).toBeInTheDocument()
    expect(screen.getByText('The reset link is incomplete or has expired.')).toBeInTheDocument()
    expect(screen.getByText(/A reset link works for 1 hour\./)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Ask for a new link' })).toHaveAttribute('href', '/forgot-password')
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login')
    expect(screen.queryByLabelText(/^New password/)).not.toBeInTheDocument()
    expect(confirm).not.toHaveBeenCalled()
  })

  it('treats a blank token like a missing one', () => {
    show(undefined, '/reset-password?token=%20%20')
    expect(screen.getByRole('heading', { level: 1, name: 'This link does not work' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Ask for a new link' })).toHaveAttribute('href', '/forgot-password')
    expect(screen.queryByRole('button', { name: 'Save new password' })).not.toBeInTheDocument()
  })
})

import { screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '../api/client'
import { fakeAuth, renderApp } from '../test/render'
import Login from './Login'

function show(signIn = vi.fn(async (_username: string, _password: string) => {})) {
  const view = renderApp(<Login />, { route: '/login', auth: fakeAuth({ signIn }) })
  return { ...view, signIn }
}

describe('Login', () => {
  it('says what ArcTrac is next to the sign-in form', () => {
    show()
    expect(screen.getByRole('heading', { level: 1, name: 'Welcome back' })).toBeInTheDocument()
    expect(
      screen.getByText('Home rehabilitation after rotator cuff repair, with your physical therapist kept in the picture.'),
    ).toBeInTheDocument()
    expect(screen.getByText('ArcTrac is a research prototype and not a substitute for clinical advice.')).toBeInTheDocument()
  })

  it('signs in with the username and password that were typed', async () => {
    const { user, signIn } = show()
    await user.type(screen.getByLabelText('Username'), 'maria')
    await user.type(screen.getByLabelText('Password'), 'correct horse')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(signIn).toHaveBeenCalledTimes(1)
    expect(signIn).toHaveBeenCalledWith('maria', 'correct horse')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('shows that it is signing in and cannot be sent twice', async () => {
    const { user, signIn } = show(vi.fn(() => new Promise<void>(() => {})))
    await user.type(screen.getByLabelText('Username'), 'maria')
    await user.type(screen.getByLabelText('Password'), 'correct horse{Enter}')
    const button = screen.getByRole('button', { name: 'Signing in…' })
    expect(button).toBeDisabled()
    await user.click(button)
    expect(signIn).toHaveBeenCalledTimes(1)
  })

  it('shows the error for a wrong password and lets the user try again', async () => {
    const { user, signIn } = show(vi.fn().mockRejectedValue(new ApiError(401, 'Wrong username or password')))
    await user.type(screen.getByLabelText('Username'), 'maria')
    await user.type(screen.getByLabelText('Password'), 'wrong')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Wrong username or password')
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled()
    expect(screen.getByLabelText('Username')).toHaveValue('maria')

    // A second try clears the old error while it is on its way.
    signIn.mockReturnValue(new Promise(() => {}))
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(signIn).toHaveBeenCalledTimes(2)
  })

  it('does not send an empty form', async () => {
    const { user, signIn } = show()
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(signIn).not.toHaveBeenCalled()
    expect(screen.getByLabelText('Username')).toBeInvalid()
  })

  it('hides the password and links to creating an account', () => {
    show()
    expect(screen.getByLabelText('Password')).toHaveAttribute('type', 'password')
    expect(screen.getByRole('link', { name: 'Create an account' })).toHaveAttribute('href', '/register')
  })

  it('links to resetting a forgotten password', () => {
    show()
    expect(screen.getByRole('link', { name: 'Forgot password?' })).toHaveAttribute('href', '/forgot-password')
  })

  it('reaches the forgotten password link between the password and Sign in when tabbing', async () => {
    const { user } = show()
    expect(screen.getByLabelText('Username')).toHaveFocus()
    await user.tab()
    expect(screen.getByLabelText('Password')).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('link', { name: 'Forgot password?' })).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('button', { name: 'Sign in' })).toHaveFocus()
  })
})

import { screen } from '@testing-library/react'
import type { UserEvent } from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '../api/client'
import type { RegisterInput } from '../api/types'
import { fakeAuth, renderApp } from '../test/render'
import Register from './Register'

function show(register = vi.fn(async (_body: RegisterInput) => {})) {
  const view = renderApp(<Register />, { route: '/register', auth: fakeAuth({ register }) })
  return { ...view, register }
}

const name = () => screen.getByLabelText(/^Your name/)
const username = () => screen.getByLabelText(/^Username/)
const email = () => screen.getByLabelText(/^Email/)
const password = () => screen.getByLabelText(/^Password(?! again)/)
const again = () => screen.getByLabelText('Password again')
const create = () => screen.getByRole('button', { name: 'Create account' })

async function fillAccount(user: UserEvent, pass = 'long enough', repeat = pass) {
  await user.type(name(), 'Maria Lopez')
  await user.type(username(), 'maria')
  await user.type(password(), pass)
  await user.type(again(), repeat)
}

describe('Register', () => {
  it('starts as a patient, with the optional patient details', () => {
    show()
    expect(screen.getByRole('heading', { level: 1, name: 'Create an account' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /^Patient/ })).toBeChecked()
    expect(screen.getByRole('radio', { name: /^Physical therapist/ })).not.toBeChecked()
    expect(screen.getByLabelText('Surgery date')).toBeInTheDocument()
    expect(screen.getByLabelText('Operated shoulder')).toHaveValue('')
    expect(screen.getByLabelText(/^Therapist link code/)).toBeInTheDocument()
  })

  it('sends what a patient entered', async () => {
    const { user, register } = show()
    await user.type(name(), '  Maria Lopez ')
    await user.type(username(), 'Maria.L')
    await user.type(password(), 'long enough')
    await user.type(again(), 'long enough')
    await user.type(screen.getByLabelText('Surgery date'), '2026-09-01')
    await user.selectOptions(screen.getByLabelText('Operated shoulder'), 'Right')
    await user.type(screen.getByLabelText(/^Therapist link code/), 'pt4x9k')
    // Usernames are lowercase and link codes are capitals: typed either way, shown the right way.
    expect(username()).toHaveValue('maria.l')
    expect(screen.getByLabelText(/^Therapist link code/)).toHaveValue('PT4X9K')

    await user.click(create())
    expect(register).toHaveBeenCalledTimes(1)
    expect(register).toHaveBeenCalledWith({
      role: 'patient',
      display_name: 'Maria Lopez',
      username: 'maria.l',
      password: 'long enough',
      surgery_date: '2026-09-01',
      affected_side: 'right',
      therapist_code: 'PT4X9K',
    })
  })

  it('sends the optional details as null when they are left empty', async () => {
    const { user, register } = show()
    await fillAccount(user)
    await user.click(create())
    expect(register).toHaveBeenCalledWith({
      role: 'patient',
      display_name: 'Maria Lopez',
      username: 'maria',
      password: 'long enough',
      surgery_date: null,
      affected_side: null,
      therapist_code: null,
    })
  })

  it('hides the patient details for a physical therapist and sends none', async () => {
    const { user, register } = show()
    await user.click(screen.getByRole('radio', { name: /^Physical therapist/ }))
    expect(screen.getByRole('radio', { name: /^Physical therapist/ })).toBeChecked()
    expect(screen.queryByLabelText('Surgery date')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Operated shoulder')).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/^Therapist link code/)).not.toBeInTheDocument()

    await fillAccount(user)
    await user.click(create())
    expect(register).toHaveBeenCalledWith({
      role: 'therapist',
      display_name: 'Maria Lopez',
      username: 'maria',
      password: 'long enough',
    })
  })

  it('brings the patient details back when the role is switched back', async () => {
    const { user } = show()
    await user.click(screen.getByRole('radio', { name: /^Physical therapist/ }))
    await user.click(screen.getByRole('radio', { name: /^Patient/ }))
    expect(screen.getByLabelText('Surgery date')).toBeInTheDocument()
  })

  it('stops when the two passwords differ', async () => {
    const { user, register } = show()
    await fillAccount(user, 'long enough', 'long enouhg')
    await user.click(create())
    expect(screen.getByRole('alert')).toHaveTextContent('The two passwords are not the same.')
    expect(register).not.toHaveBeenCalled()
    expect(create()).toBeEnabled()
  })

  it('sends the form once the passwords are made the same', async () => {
    const { user, register } = show()
    await fillAccount(user, 'long enough', 'long enouhg')
    await user.click(create())
    await user.clear(again())
    await user.type(again(), 'long enough')
    await user.click(create())
    expect(register).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('shows that the account is being created', async () => {
    const { user } = show(vi.fn(() => new Promise<void>(() => {})))
    await fillAccount(user)
    await user.click(create())
    expect(screen.getByRole('button', { name: 'Creating your account…' })).toBeDisabled()
  })

  it("shows the server's refusal and lets the user correct it", async () => {
    const { user } = show(vi.fn().mockRejectedValue(new ApiError(409, 'That username is already taken')))
    await fillAccount(user)
    await user.click(create())
    expect(await screen.findByRole('alert')).toHaveTextContent('That username is already taken')
    expect(create()).toBeEnabled()
  })

  it('does not send a form with a required field left empty', async () => {
    const { user, register } = show()
    await user.type(name(), 'Maria Lopez')
    await user.type(password(), 'long enough')
    await user.type(again(), 'long enough')
    await user.click(create())
    expect(register).not.toHaveBeenCalled()
    expect(username()).toBeInvalid()
  })

  it('asks a patient and a physical therapist for an optional email address', async () => {
    const { user } = show()
    expect(email()).toHaveAttribute('type', 'email')
    expect(email()).toHaveAttribute('autocomplete', 'email')
    expect(email()).not.toBeRequired()
    expect(email()).toHaveAccessibleName(/For sending you a link if you forget your password\. Prototype: not saved yet\./)

    await user.click(screen.getByRole('radio', { name: /^Physical therapist/ }))
    expect(email()).toHaveAttribute('type', 'email')
    expect(email()).not.toBeRequired()
  })

  it('says how long the password must be and that reset is not working yet', () => {
    show()
    expect(password()).toHaveAccessibleName(
      'Password At least 8 characters. Password reset is not working yet, so keep it somewhere safe.',
    )
  })

  it('sends the form with the email left empty', async () => {
    const { user, register } = show()
    await fillAccount(user)
    expect(email()).toHaveValue('')
    expect(email()).toBeValid()
    await user.click(create())
    expect(register).toHaveBeenCalledTimes(1)
  })

  it('does not send a typed email address, which the server has nowhere to keep yet', async () => {
    const { user, register } = show()
    await fillAccount(user)
    await user.type(email(), 'maria@example.com')
    await user.click(create())
    expect(register).toHaveBeenCalledWith({
      role: 'patient',
      display_name: 'Maria Lopez',
      username: 'maria',
      password: 'long enough',
      surgery_date: null,
      affected_side: null,
      therapist_code: null,
    })
    expect(register.mock.calls[0][0]).not.toHaveProperty('email')
  })

  it("does not send a physical therapist's email address either", async () => {
    const { user, register } = show()
    await user.click(screen.getByRole('radio', { name: /^Physical therapist/ }))
    await fillAccount(user)
    await user.type(email(), 'pt@example.com')
    await user.click(create())
    expect(register).toHaveBeenCalledWith({
      role: 'therapist',
      display_name: 'Maria Lopez',
      username: 'maria',
      password: 'long enough',
    })
    expect(register.mock.calls[0][0]).not.toHaveProperty('email')
  })

  it('does not send a form with something that is not an email address in the email field', async () => {
    const { user, register } = show()
    await fillAccount(user)
    await user.type(email(), 'maria at home')
    await user.click(create())
    expect(register).not.toHaveBeenCalled()
    expect(email()).toBeInvalid()
  })

  it('links back to signing in', () => {
    show()
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login')
  })
})

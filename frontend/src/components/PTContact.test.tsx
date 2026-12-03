import { screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ApiError, api } from '../api/client'
import { makePatient } from '../test/fixtures'
import { renderApp } from '../test/render'
import PTContact from './PTContact'

const field = () => screen.getByLabelText(/^Your physical therapist's email address/)

describe('PTContact', () => {
  it('waits for the profile before it can be used', async () => {
    let answer!: (patient: ReturnType<typeof makePatient>) => void
    vi.spyOn(api, 'me').mockReturnValue(new Promise((resolve) => { answer = resolve }))
    renderApp(<PTContact />)
    expect(field()).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Save email address' })).toBeDisabled()

    answer(makePatient({ pt_email: 'dr.chen@clinic.example' }))
    await vi.waitFor(() => expect(field()).toBeEnabled())
    expect(field()).toHaveValue('dr.chen@clinic.example')
  })

  it('saves a new address and says so', async () => {
    vi.spyOn(api, 'me').mockResolvedValue(makePatient({ pt_email: null }))
    const update = vi.spyOn(api, 'updatePTContact').mockResolvedValue(makePatient({ pt_email: 'dr.chen@clinic.example' }))
    const { user } = renderApp(<PTContact />)
    await vi.waitFor(() => expect(field()).toBeEnabled())

    await user.type(field(), 'dr.chen@clinic.example')
    await user.click(screen.getByRole('button', { name: 'Save email address' }))

    expect(update).toHaveBeenCalledWith('dr.chen@clinic.example')
    expect(await screen.findByRole('status')).toHaveTextContent('Email address saved.')
    expect(field()).toHaveValue('dr.chen@clinic.example')
  })

  it('saves a cleared address as none', async () => {
    vi.spyOn(api, 'me').mockResolvedValue(makePatient({ pt_email: 'dr.chen@clinic.example' }))
    const update = vi.spyOn(api, 'updatePTContact').mockResolvedValue(makePatient({ pt_email: null }))
    const { user } = renderApp(<PTContact />)
    await vi.waitFor(() => expect(field()).toHaveValue('dr.chen@clinic.example'))

    await user.clear(field())
    await user.click(screen.getByRole('button', { name: 'Save email address' }))

    expect(update).toHaveBeenCalledWith(null)
    expect(await screen.findByRole('status')).toHaveTextContent('Email address saved.')
    expect(field()).toHaveValue('')
  })

  it('saves the address already on file when nothing was typed', async () => {
    vi.spyOn(api, 'me').mockResolvedValue(makePatient({ pt_email: 'dr.chen@clinic.example' }))
    const update = vi.spyOn(api, 'updatePTContact').mockResolvedValue(makePatient({ pt_email: 'dr.chen@clinic.example' }))
    const { user } = renderApp(<PTContact />)
    await vi.waitFor(() => expect(field()).toBeEnabled())
    await user.click(screen.getByRole('button', { name: 'Save email address' }))
    expect(update).toHaveBeenCalledWith('dr.chen@clinic.example')
  })

  it('shows why saving failed, until the address is edited', async () => {
    vi.spyOn(api, 'me').mockResolvedValue(makePatient())
    vi.spyOn(api, 'updatePTContact').mockRejectedValue(new ApiError(422, 'That is not an email address we can send to'))
    const { user } = renderApp(<PTContact />)
    await vi.waitFor(() => expect(field()).toBeEnabled())

    await user.type(field(), 'dr.chen@clinic')
    await user.click(screen.getByRole('button', { name: 'Save email address' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('That is not an email address we can send to')
    expect(screen.queryByRole('status')).not.toBeInTheDocument()

    await user.type(field(), '.example')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('says so when the profile cannot be loaded', async () => {
    vi.spyOn(api, 'me').mockRejectedValue(new ApiError(500, 'Server error'))
    renderApp(<PTContact />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Server error')
    expect(field()).toBeDisabled()
  })
})

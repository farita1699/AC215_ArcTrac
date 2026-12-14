import { screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ApiError, api } from '../api/client'
import type { Account, ExercisePlan, Patient } from '../api/types'
import { makePatient, makePlan, patientAccount, therapistAccount } from '../test/fixtures'
import { fakeAuth, renderApp } from '../test/render'
import Profile from './Profile'

/** The profile of a patient, with the server answering `me` and `plan`. */
function showPatient({ me = makePatient(), plan = [makePlan()] }: { me?: Patient; plan?: ExercisePlan[] } = {}) {
  const loadMe = vi.spyOn(api, 'me').mockResolvedValue(me)
  const loadPlan = vi.spyOn(api, 'plan').mockResolvedValue(plan)
  const view = renderApp(<Profile />, { route: '/profile', auth: fakeAuth({ account: patientAccount }) })
  return { ...view, loadMe, loadPlan }
}

const showTherapist = (account: Account = therapistAccount) =>
  renderApp(<Profile />, { route: '/profile', auth: fakeAuth({ account }) })

const card = (title: string) => screen.getByRole('heading', { name: title }).closest('section') as HTMLElement
const about = async () => within((await screen.findByRole('heading', { name: 'About you' })).closest('section') as HTMLElement)
const linked = makePatient({ therapist_name: 'Dr. Alex Chen' })

describe('the page', () => {
  it('says who is signed in, as a patient', async () => {
    showPatient()
    expect(screen.getByRole('heading', { level: 1, name: 'Profile and targets' })).toBeInTheDocument()
    expect(screen.getByText('Signed in as maria · patient account')).toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: 'About you' })).toBeInTheDocument()
  })

  it('shows nothing when nobody is signed in', () => {
    const { container } = renderApp(<Profile />, { auth: fakeAuth() })
    expect(container).toBeEmptyDOMElement()
  })

  it('shows why the profile of a patient could not be loaded', async () => {
    vi.spyOn(api, 'me').mockRejectedValue(new ApiError(500, 'Server error'))
    vi.spyOn(api, 'plan').mockResolvedValue([])
    renderApp(<Profile />, { auth: fakeAuth({ account: patientAccount }) })
    expect(await screen.findByRole('alert')).toHaveTextContent('Server error')
    expect(screen.queryByRole('heading', { name: 'About you' })).not.toBeInTheDocument()
    // The password can still be changed.
    expect(screen.getByRole('heading', { name: 'Password' })).toBeInTheDocument()
  })
})

describe('about you', () => {
  it('starts from what the server has', async () => {
    showPatient()
    const form = await about()
    expect(form.getByLabelText('Name')).toHaveValue('Maria Lopez')
    expect(form.getByLabelText(/^Practice days per week/)).toHaveValue('4')
    expect(form.getByLabelText(/^Surgery date/)).toHaveValue('2026-09-01')
    expect(form.getByLabelText('Operated shoulder')).toHaveValue('right')
    expect(form.getByLabelText(/^Medical history/)).toHaveValue('Rotator cuff repair, right shoulder.')
  })

  it('saves the changes and says so', async () => {
    const update = vi.spyOn(api, 'updateProfile').mockResolvedValue(makePatient({ display_name: 'Maria L.' }))
    const { user } = showPatient()
    const form = await about()

    await user.clear(form.getByLabelText('Name'))
    await user.type(form.getByLabelText('Name'), ' Maria L. ')
    await user.selectOptions(form.getByLabelText(/^Practice days per week/), '5')
    await user.selectOptions(form.getByLabelText('Operated shoulder'), 'Left')
    await user.clear(form.getByLabelText(/^Surgery date/))
    await user.type(form.getByLabelText(/^Surgery date/), '2026-08-15')
    await user.clear(form.getByLabelText(/^Medical history/))
    await user.type(form.getByLabelText(/^Medical history/), 'Repair in August. ')
    await user.click(form.getByRole('button', { name: 'Save' }))

    expect(update).toHaveBeenCalledWith({
      display_name: 'Maria L.',
      surgery_date: '2026-08-15',
      affected_side: 'left',
      medical_history: 'Repair in August.',
      weekly_goal: 5,
    })
    expect(await form.findByRole('status')).toHaveTextContent('Saved.')
  })

  it('sends what was emptied as null', async () => {
    const update = vi.spyOn(api, 'updateProfile').mockResolvedValue(makePatient())
    const { user } = showPatient()
    const form = await about()
    await user.clear(form.getByLabelText(/^Surgery date/))
    await user.selectOptions(form.getByLabelText('Operated shoulder'), 'Not set')
    await user.clear(form.getByLabelText(/^Medical history/))
    await user.click(form.getByRole('button', { name: 'Save' }))

    expect(update).toHaveBeenCalledWith({
      display_name: 'Maria Lopez',
      surgery_date: null,
      affected_side: null,
      medical_history: null,
      weekly_goal: 4,
    })
  })

  it('keeps the current name when the field holds only spaces', async () => {
    const update = vi.spyOn(api, 'updateProfile').mockResolvedValue(makePatient())
    const { user } = showPatient()
    const form = await about()
    await user.clear(form.getByLabelText('Name'))
    await user.type(form.getByLabelText('Name'), '   ')
    await user.click(form.getByRole('button', { name: 'Save' }))
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ display_name: 'Maria Lopez' }))
  })

  it('takes the saved note away once a field is edited again', async () => {
    vi.spyOn(api, 'updateProfile').mockResolvedValue(makePatient())
    const { user } = showPatient()
    const form = await about()
    await user.click(form.getByRole('button', { name: 'Save' }))
    await form.findByRole('status')
    await user.type(form.getByLabelText('Name'), 'x')
    expect(form.queryByRole('status')).not.toBeInTheDocument()
  })

  it('shows why saving failed', async () => {
    vi.spyOn(api, 'updateProfile').mockRejectedValue(new ApiError(422, 'The surgery date cannot be in the future'))
    const { user } = showPatient()
    const form = await about()
    await user.click(form.getByRole('button', { name: 'Save' }))
    expect(await form.findByRole('alert')).toHaveTextContent('The surgery date cannot be in the future')
    expect(form.queryByRole('status')).not.toBeInTheDocument()
  })
})

describe('the therapist link', () => {
  const linkCard = () => within(card('Your physical therapist in ArcTrac'))

  it('links with the code the therapist gave, typed in any case', async () => {
    const link = vi.spyOn(api, 'linkTherapist').mockResolvedValue(linked)
    const { user, loadPlan } = showPatient()
    await about()
    await user.type(linkCard().getByLabelText('Therapist link code'), 'pt4x9k')
    expect(linkCard().getByLabelText('Therapist link code')).toHaveValue('PT4X9K')
    await user.click(linkCard().getByRole('button', { name: 'Link' }))

    expect(link).toHaveBeenCalledWith('PT4X9K')
    expect(await linkCard().findByText('Dr. Alex Chen')).toBeInTheDocument()
    expect(linkCard().getByRole('button', { name: 'Unlink' })).toBeInTheDocument()
    // The therapist may have set other targets: they are fetched again.
    await vi.waitFor(() => expect(loadPlan).toHaveBeenCalledTimes(2))
  })

  it('shows why a code was refused', async () => {
    vi.spyOn(api, 'linkTherapist').mockRejectedValue(new ApiError(404, 'No therapist has that code'))
    const { user } = showPatient()
    await about()
    await user.type(linkCard().getByLabelText('Therapist link code'), 'WRONG1')
    await user.click(linkCard().getByRole('button', { name: 'Link' }))
    expect(await linkCard().findByRole('alert')).toHaveTextContent('No therapist has that code')

    // The refusal goes away when the code is corrected.
    await user.type(linkCard().getByLabelText('Therapist link code'), '2')
    expect(linkCard().queryByRole('alert')).not.toBeInTheDocument()
  })

  it('says who the patient is linked with', async () => {
    showPatient({ me: linked })
    await about()
    expect(card('Your physical therapist in ArcTrac')).toHaveTextContent(
      'Linked with Dr. Alex Chen. They see your sessions, check-ins and practice days, and they set your exercise targets.',
    )
    expect(linkCard().queryByLabelText('Therapist link code')).not.toBeInTheDocument()
  })

  it('unlinks after the patient confirms', async () => {
    const unlink = vi.spyOn(api, 'unlinkTherapist').mockResolvedValue(makePatient())
    const { user } = showPatient({ me: linked })
    await about()
    await user.click(linkCard().getByRole('button', { name: 'Unlink' }))

    const question = screen.getByRole('alertdialog', { name: 'Stop sharing with Dr. Alex Chen?' })
    expect(question).toHaveTextContent('They will no longer see your data. Your targets stay as they are.')
    expect(unlink).not.toHaveBeenCalled()
    await user.click(within(question).getByRole('button', { name: 'Stop sharing' }))
    expect(unlink).toHaveBeenCalledTimes(1)
    expect(await linkCard().findByLabelText('Therapist link code')).toBeInTheDocument()
  })

  it('stays linked when the patient does not confirm', async () => {
    const unlink = vi.spyOn(api, 'unlinkTherapist')
    const { user } = showPatient({ me: linked })
    await about()
    await user.click(linkCard().getByRole('button', { name: 'Unlink' }))
    await user.click(screen.getByRole('button', { name: 'Stay linked' }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(unlink).not.toHaveBeenCalled()
    expect(linkCard().getByRole('button', { name: 'Unlink' })).toBeInTheDocument()
  })
})

describe('exercise targets', () => {
  const targets = () => within(card('Exercise targets'))

  it('can be edited by a patient without a linked therapist', async () => {
    const save = vi.spyOn(api, 'savePlan').mockResolvedValue(makePlan({ target_rom_deg: 155 }))
    const { user, loadPlan } = showPatient()
    await about()
    expect(targets().getByText(/Enter only the targets your physical therapist or surgeon gave you\./)).toBeInTheDocument()

    await user.click(await targets().findByRole('button', { name: 'Edit' }))
    await user.clear(targets().getByLabelText('Target angle (°)'))
    await user.type(targets().getByLabelText('Target angle (°)'), '155')
    await user.click(targets().getByRole('button', { name: 'Save targets' }))

    expect(save).toHaveBeenCalledWith('flexion', { phase: 'phase_2', target_rom_deg: 155, target_reps: 10, max_rom_deg: 160 })
    await vi.waitFor(() => expect(loadPlan).toHaveBeenCalledTimes(2))
  })

  it('can be removed by a patient without a linked therapist', async () => {
    const remove = vi.spyOn(api, 'deletePlan').mockResolvedValue(undefined)
    const { user } = showPatient()
    await about()
    await user.click(await targets().findByRole('button', { name: 'Remove' }))
    await user.click(screen.getByRole('button', { name: 'Remove targets' }))
    expect(remove.mock.calls[0][0]).toBe('flexion')
  })

  it('are read-only once a therapist is linked, and say who sets them', async () => {
    showPatient({ me: linked, plan: [makePlan({ source: 'therapist' })] })
    await about()
    expect(targets().getByText('Dr. Alex Chen sets these targets. Ask them if something should change.')).toBeInTheDocument()
    expect(await targets().findByText('Set by therapist')).toBeInTheDocument()
    expect(targets().queryByRole('button')).not.toBeInTheDocument()
  })
})

describe('the password', () => {
  const form = () => within(card('Password'))
  const current = () => form().getByLabelText('Current password')
  const next = () => form().getByLabelText(/^New password(?! again)/)
  const again = () => form().getByLabelText('New password again')

  it('is changed when the current one and the new one, twice, are given', async () => {
    const change = vi.spyOn(api, 'changePassword').mockResolvedValue(undefined)
    const { user } = showTherapist()
    await user.type(current(), 'old password')
    await user.type(next(), 'new password')
    await user.type(again(), 'new password')
    await user.click(form().getByRole('button', { name: 'Change password' }))

    expect(change).toHaveBeenCalledWith('old password', 'new password')
    expect(await form().findByRole('status')).toHaveTextContent('Password changed. Other devices were signed out.')
    expect(current()).toHaveValue('')
    expect(next()).toHaveValue('')
    expect(again()).toHaveValue('')
  })

  it('is not sent when the two new passwords differ', async () => {
    const change = vi.spyOn(api, 'changePassword')
    const { user } = showTherapist()
    await user.type(current(), 'old password')
    await user.type(next(), 'new password')
    await user.type(again(), 'new pasword')
    await user.click(form().getByRole('button', { name: 'Change password' }))

    expect(form().getByRole('alert')).toHaveTextContent('The two new passwords are not the same.')
    expect(change).not.toHaveBeenCalled()

    // Correcting the repeat takes the message away.
    await user.type(again(), 'x')
    expect(form().queryByRole('alert')).not.toBeInTheDocument()
  })

  it('shows why the server refused the change', async () => {
    vi.spyOn(api, 'changePassword').mockRejectedValue(new ApiError(400, 'The current password is not right'))
    const { user } = showTherapist()
    await user.type(current(), 'wrong password')
    await user.type(next(), 'new password')
    await user.type(again(), 'new password')
    await user.click(form().getByRole('button', { name: 'Change password' }))

    expect(await form().findByRole('alert')).toHaveTextContent('The current password is not right')
    expect(form().queryByRole('status')).not.toBeInTheDocument()
    expect(current()).toHaveValue('wrong password')
  })
})

describe("a physical therapist's profile", () => {
  it('says who is signed in, as a therapist, without the patient sections', () => {
    showTherapist()
    expect(screen.getByRole('heading', { level: 1, name: 'Profile' })).toBeInTheDocument()
    expect(screen.getByText('Signed in as dr.chen · physical therapist account')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'About you' })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Exercise targets' })).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Password' })).toBeInTheDocument()
  })

  it('shows the link code to give to patients, and copies it', async () => {
    const { user } = showTherapist()
    expect(within(card('Your link code')).getByText('PT4X9K')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Copy' }))
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument()
    await expect(navigator.clipboard.readText()).resolves.toBe('PT4X9K')
  })

  it('leaves the code to be read out when the clipboard is blocked', async () => {
    const { user } = showTherapist()
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('blocked'))
    await user.click(screen.getByRole('button', { name: 'Copy' }))
    await vi.waitFor(() => expect(write).toHaveBeenCalledWith('PT4X9K'))
    expect(screen.getByRole('button', { name: 'Copy' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Copied' })).not.toBeInTheDocument()
  })

  it('shows a dash and nothing to copy when there is no code', () => {
    showTherapist({ ...therapistAccount, link_code: null })
    expect(within(card('Your link code')).getByText('–')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Copy' })).toBeDisabled()
  })
})

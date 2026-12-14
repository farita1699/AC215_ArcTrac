import { fireEvent, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '../api/client'
import type { Exercise, ExercisePlan, PlanInput } from '../api/types'
import { makePlan } from '../test/fixtures'
import { renderApp } from '../test/render'
import PlanEditor from './PlanEditor'

function show(plans: ExercisePlan[], { editable = true } = {}) {
  const save = vi.fn(async (exercise: Exercise, body: PlanInput): Promise<ExercisePlan> => makePlan({ exercise, ...body }))
  const remove = vi.fn(async (_exercise: Exercise): Promise<void> => {})
  const onChanged = vi.fn()
  const view = renderApp(<PlanEditor plans={plans} editable={editable} save={save} remove={remove} onChanged={onChanged} />)
  return { ...view, save, remove, onChanged }
}

/** The row of one exercise, found by its name. */
const row = (name: string) => screen.getByText(name).closest('li') as HTMLElement

describe('the list of targets', () => {
  it('shows all four exercises, with their targets or that none are set', () => {
    show([
      makePlan({ exercise: 'flexion', phase: 'phase_2', target_rom_deg: 150, target_reps: 10, max_rom_deg: 160 }),
      makePlan({ exercise: 'external_rotation', phase: 'phase_1', target_rom_deg: 40, target_reps: 8, max_rom_deg: null }),
    ])
    expect(row('Flexion')).toHaveTextContent('Phase 2 · target 150° × 10 reps · do not exceed 160°')
    expect(row('External rotation')).toHaveTextContent('Phase 1 · target 40° × 8 reps')
    expect(row('External rotation')).not.toHaveTextContent('do not exceed')
    expect(row('Abduction')).toHaveTextContent('No targets set')
    expect(row('Scaption')).toHaveTextContent('No targets set')
  })

  it('says who entered the targets', () => {
    show([
      makePlan({ exercise: 'flexion', source: 'therapist' }),
      makePlan({ exercise: 'abduction', source: 'patient' }),
      makePlan({ exercise: 'scaption', source: null }),
    ])
    expect(within(row('Flexion')).getByText('Set by therapist')).toBeInTheDocument()
    expect(within(row('Abduction')).getByText('Entered by patient')).toBeInTheDocument()
    expect(row('Scaption')).not.toHaveTextContent(/Set by|Entered by/)
  })

  it('shows a phase it does not know in plain words', () => {
    show([makePlan({ phase: 'late_strengthening' })])
    expect(row('Flexion')).toHaveTextContent('late strengthening · target 150°')
  })

  it('offers no changes when it is read-only', () => {
    show([makePlan()], { editable: false })
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('offers to edit and remove set targets, and to add missing ones', () => {
    show([makePlan({ exercise: 'flexion' })])
    expect(within(row('Flexion')).getByRole('button', { name: 'Edit' })).toBeInTheDocument()
    expect(within(row('Flexion')).getByRole('button', { name: 'Remove' })).toBeInTheDocument()
    expect(within(row('Abduction')).getByRole('button', { name: 'Add targets' })).toBeInTheDocument()
    expect(within(row('Abduction')).queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument()
  })
})

describe('adding targets', () => {
  it('saves what was entered for that exercise, as numbers', async () => {
    const { user, save, onChanged } = show([])
    await user.click(within(row('Abduction')).getByRole('button', { name: 'Add targets' }))

    const form = within(row('Abduction'))
    expect(form.getByLabelText('Phase')).toHaveValue('phase_2')
    expect(form.getByLabelText('Repetitions')).toHaveValue(10)
    expect(form.getByLabelText('Do not exceed (°)')).toHaveValue(null)

    await user.type(form.getByLabelText('Target angle (°)'), '120')
    await user.clear(form.getByLabelText('Repetitions'))
    await user.type(form.getByLabelText('Repetitions'), '8')
    await user.click(form.getByRole('button', { name: 'Save targets' }))

    expect(save).toHaveBeenCalledWith('abduction', { phase: 'phase_2', target_rom_deg: 120, target_reps: 8, max_rom_deg: null })
    await vi.waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1))
    // The form closes once the targets are saved.
    expect(screen.queryByRole('button', { name: 'Save targets' })).not.toBeInTheDocument()
  })

  it('saves nothing while the target angle is missing', async () => {
    const { user, save } = show([])
    await user.click(within(row('Abduction')).getByRole('button', { name: 'Add targets' }))
    await user.click(screen.getByRole('button', { name: 'Save targets' }))
    expect(save).not.toHaveBeenCalled()
    expect(screen.getByLabelText('Target angle (°)')).toBeInvalid()
  })

  it('hides the row buttons of the exercise being edited only', async () => {
    const { user } = show([makePlan({ exercise: 'flexion' })])
    await user.click(within(row('Abduction')).getByRole('button', { name: 'Add targets' }))
    expect(within(row('Abduction')).queryByRole('button', { name: 'Add targets' })).not.toBeInTheDocument()
    expect(within(row('Flexion')).getByRole('button', { name: 'Edit' })).toBeInTheDocument()
  })
})

describe('editing targets', () => {
  it('starts from the current targets and saves the changes', async () => {
    const { user, save } = show([makePlan({ exercise: 'flexion', phase: 'phase_3', target_rom_deg: 150, target_reps: 12, max_rom_deg: 160 })])
    await user.click(within(row('Flexion')).getByRole('button', { name: 'Edit' }))

    const form = within(row('Flexion'))
    expect(form.getByLabelText('Phase')).toHaveValue('phase_3')
    expect(form.getByLabelText('Target angle (°)')).toHaveValue(150)
    expect(form.getByLabelText('Repetitions')).toHaveValue(12)
    expect(form.getByLabelText('Do not exceed (°)')).toHaveValue(160)

    await user.selectOptions(form.getByLabelText('Phase'), 'Phase 4')
    await user.clear(form.getByLabelText('Target angle (°)'))
    await user.type(form.getByLabelText('Target angle (°)'), '165')
    await user.clear(form.getByLabelText('Do not exceed (°)'))
    await user.click(form.getByRole('button', { name: 'Save targets' }))

    expect(save).toHaveBeenCalledWith('flexion', { phase: 'phase_4', target_rom_deg: 165, target_reps: 12, max_rom_deg: null })
  })

  it('starts at phase 2 when the current phase is not one of the four', async () => {
    const { user } = show([makePlan({ phase: 'late_strengthening' })])
    await user.click(within(row('Flexion')).getByRole('button', { name: 'Edit' }))
    expect(screen.getByLabelText('Phase')).toHaveValue('phase_2')
  })

  it('closes without saving on Cancel', async () => {
    const { user, save, onChanged } = show([makePlan()])
    await user.click(within(row('Flexion')).getByRole('button', { name: 'Edit' }))
    await user.clear(screen.getByLabelText('Target angle (°)'))
    await user.type(screen.getByLabelText('Target angle (°)'), '90')
    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByRole('button', { name: 'Save targets' })).not.toBeInTheDocument()
    expect(save).not.toHaveBeenCalled()
    expect(onChanged).not.toHaveBeenCalled()
    expect(row('Flexion')).toHaveTextContent('target 150°')
  })

  it('shows why saving failed and keeps the form open', async () => {
    const { user, save, onChanged } = show([makePlan()])
    save.mockRejectedValueOnce(new ApiError(422, 'The limit must be above the target'))
    await user.click(within(row('Flexion')).getByRole('button', { name: 'Edit' }))
    await user.click(screen.getByRole('button', { name: 'Save targets' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('The limit must be above the target')
    expect(screen.getByRole('button', { name: 'Save targets' })).toBeEnabled()
    expect(onChanged).not.toHaveBeenCalled()
  })

  it('forgets an earlier failure when the form is opened again', async () => {
    const { user, save } = show([makePlan()])
    save.mockRejectedValueOnce(new ApiError(422, 'The limit must be above the target'))
    await user.click(within(row('Flexion')).getByRole('button', { name: 'Edit' }))
    await user.click(screen.getByRole('button', { name: 'Save targets' }))
    await screen.findByRole('alert')

    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await user.click(within(row('Flexion')).getByRole('button', { name: 'Edit' }))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})

describe('setting the angles on the figure', () => {
  /** Lay the figure of the open form out at the size of its own drawing, so screen points are drawing points. */
  function figure(name: string) {
    const drawing = within(row(name)).getByRole('group', { name: /^Set the target on the scale/ }) as unknown as SVGSVGElement
    drawing.getBoundingClientRect = () => ({ left: 0, top: 0, width: 150, height: 160 }) as DOMRect
    return drawing
  }
  // The front view: the shoulder is at (59, 70) on such a screen, and the scale 50 away.
  const onScale = (deg: number) => {
    const a = (deg * Math.PI) / 180
    return { clientX: 59 + 50 * Math.sin(a), clientY: 70 + 50 * Math.cos(a) }
  }

  it('shows the current target and limit on the figure of that exercise', async () => {
    const { user } = show([makePlan({ exercise: 'abduction', target_rom_deg: 90, max_rom_deg: 120 })])
    await user.click(within(row('Abduction')).getByRole('button', { name: 'Edit' }))
    expect(figure('Abduction')).toHaveAttribute(
      'aria-label',
      'Set the target on the scale: the arm raised out to the side, front view, target 90°, limit 120°',
    )
    expect(screen.getByRole('slider', { name: 'Target on the scale' })).toHaveAttribute('aria-valuenow', '90')
    expect(screen.getByRole('slider', { name: 'Limit on the scale' })).toHaveAttribute('aria-valuenow', '120')
    expect(row('Abduction')).toHaveTextContent('Drag the ring to set the target. Arrow keys move it by one degree. The red mark is the limit, and can be dragged too.')
  })

  it('fills in the fields as the marks are dragged, and saves what they show', async () => {
    const { user, save } = show([makePlan({ exercise: 'abduction', target_rom_deg: 90, target_reps: 8, max_rom_deg: 120, phase: 'phase_2' })])
    await user.click(within(row('Abduction')).getByRole('button', { name: 'Edit' }))
    const drawing = figure('Abduction')

    fireEvent.pointerDown(screen.getByRole('slider', { name: 'Limit on the scale' }), onScale(120))
    fireEvent.pointerMove(drawing, onScale(149))
    fireEvent.pointerUp(drawing)
    expect(screen.getByLabelText('Do not exceed (°)')).toHaveValue(150)

    fireEvent.pointerDown(screen.getByRole('slider', { name: 'Target on the scale' }), onScale(90))
    fireEvent.pointerMove(drawing, onScale(111))
    fireEvent.pointerUp(drawing)
    expect(screen.getByLabelText('Target angle (°)')).toHaveValue(110)

    await user.click(screen.getByRole('button', { name: 'Save targets' }))
    expect(save).toHaveBeenCalledWith('abduction', { phase: 'phase_2', target_rom_deg: 110, target_reps: 8, max_rom_deg: 150 })
  })

  it('moves the marks when the numbers are typed', async () => {
    const { user } = show([makePlan({ exercise: 'abduction', target_rom_deg: 90, max_rom_deg: 120 })])
    await user.click(within(row('Abduction')).getByRole('button', { name: 'Edit' }))
    await user.clear(screen.getByLabelText('Target angle (°)'))
    await user.type(screen.getByLabelText('Target angle (°)'), '75')
    expect(screen.getByRole('slider', { name: 'Target on the scale' })).toHaveAttribute('aria-valuenow', '75')
    expect(screen.getByRole('slider', { name: 'Limit on the scale' })).toHaveAttribute('aria-valuemin', '75')
  })

  it('starts new targets with an empty scale that can be clicked, and no limit mark until one is typed', async () => {
    const { user } = show([])
    await user.click(within(row('Abduction')).getByRole('button', { name: 'Add targets' }))
    expect(screen.queryByRole('slider')).not.toBeInTheDocument()
    expect(row('Abduction')).toHaveTextContent('Click the scale to place the target, or type it. Type a limit to add its red mark.')

    const drawing = figure('Abduction')
    fireEvent.pointerDown(drawing.querySelector('[data-scale-track]') as SVGPathElement, onScale(91))
    expect(screen.getByLabelText('Target angle (°)')).toHaveValue(90)
    expect(screen.getByRole('slider', { name: 'Target on the scale' })).toHaveAttribute('aria-valuenow', '90')

    await user.type(screen.getByLabelText('Do not exceed (°)'), '130')
    expect(screen.getByRole('slider', { name: 'Limit on the scale' })).toHaveAttribute('aria-valuenow', '130')
  })

  it('moves the target with the arrow keys', async () => {
    const { user } = show([makePlan({ exercise: 'abduction', target_rom_deg: 90, max_rom_deg: 120 })])
    await user.click(within(row('Abduction')).getByRole('button', { name: 'Edit' }))
    screen.getByRole('slider', { name: 'Target on the scale' }).focus()
    await user.keyboard('{ArrowUp}{ArrowUp}')
    expect(screen.getByLabelText('Target angle (°)')).toHaveValue(92)
  })
})

describe('removing targets', () => {
  it('asks first, and removes them after a yes', async () => {
    const { user, remove, onChanged } = show([makePlan({ exercise: 'external_rotation' })])
    await user.click(within(row('External rotation')).getByRole('button', { name: 'Remove' }))

    const question = screen.getByRole('alertdialog', { name: 'Remove the targets for external rotation?' })
    expect(question).toHaveTextContent('Recordings of it can then no longer be scored.')
    expect(remove).not.toHaveBeenCalled()
    await user.click(within(question).getByRole('button', { name: 'Remove targets' }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(remove).toHaveBeenCalledTimes(1)
    expect(remove.mock.calls[0][0]).toBe('external_rotation')
    await vi.waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1))
  })

  it('removes nothing after a no', async () => {
    const { user, remove, onChanged } = show([makePlan()])
    await user.click(within(row('Flexion')).getByRole('button', { name: 'Remove' }))
    await user.click(screen.getByRole('button', { name: 'Keep them' }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(remove).not.toHaveBeenCalled()
    expect(onChanged).not.toHaveBeenCalled()
  })

  it('shows why removing failed', async () => {
    const { user, remove } = show([makePlan()])
    remove.mockRejectedValueOnce(new ApiError(403, 'Only your therapist can change these targets'))
    await user.click(within(row('Flexion')).getByRole('button', { name: 'Remove' }))
    await user.click(screen.getByRole('button', { name: 'Remove targets' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Only your therapist can change these targets')
  })
})

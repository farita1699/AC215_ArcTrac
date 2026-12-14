import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState, type FormEvent } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import type { SessionStatus } from '../api/types'
import {
  BackLink,
  Badge,
  Button,
  ButtonLink,
  Card,
  ConfirmDialog,
  Empty,
  ErrorText,
  Field,
  Loading,
  LoadingRows,
  Missing,
  Notice,
  PageHeader,
  Saved,
  Segmented,
  Stat,
  StatusBadge,
} from './ui'

describe('PageHeader', () => {
  it('shows the title as the page heading, with subtitle and actions', () => {
    render(<PageHeader title="Sessions" subtitle="Every recording you have sent in." actions={<button>New</button>} />)
    expect(screen.getByRole('heading', { level: 1, name: 'Sessions' })).toBeInTheDocument()
    expect(screen.getByText('Every recording you have sent in.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'New' })).toBeInTheDocument()
  })
})

describe('BackLink', () => {
  it('links back to the list it names', () => {
    render(<MemoryRouter><BackLink to="/sessions">Sessions</BackLink></MemoryRouter>)
    expect(screen.getByRole('link', { name: 'Sessions' })).toHaveAttribute('href', '/sessions')
  })
})

describe('Card', () => {
  it('shows its title as a heading above the content, with the action', () => {
    render(<Card title="Measurements" action={<a href="/all">All</a>}>Peak angle</Card>)
    expect(screen.getByRole('heading', { level: 2, name: 'Measurements' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'All' })).toBeInTheDocument()
    expect(screen.getByText('Peak angle')).toBeInTheDocument()
  })

  it('numbers a card that is a step, in a way that is read out once', () => {
    render(<Card step={2} title="Set up">Stand side-on.</Card>)
    const heading = screen.getByRole('heading', { level: 2, name: '2. Set up' })
    expect(within(heading).getByText('2')).toHaveAttribute('aria-hidden', 'true')
  })

  it('can be the place a link on the page jumps to', () => {
    const { container } = render(<Card id="flexion">Forward raise</Card>)
    expect(container.querySelector('section')).toHaveAttribute('id', 'flexion')
  })

  it('has no heading without a title', () => {
    render(<Card>Only content</Card>)
    expect(screen.queryByRole('heading')).not.toBeInTheDocument()
    expect(screen.getByText('Only content')).toBeInTheDocument()
  })

  // A tone is nothing but a colour, so the colour class is what there is to check.
  it('is a clean sheet by default and red in the danger tone', () => {
    const { container: plain } = render(<Card>Plain</Card>)
    const { container: danger } = render(<Card tone="danger">Danger</Card>)
    expect(plain.querySelector('section')).toHaveClass('bg-surface')
    expect(plain.querySelector('section')).not.toHaveClass('bg-red-50')
    expect(danger.querySelector('section')).toHaveClass('bg-red-50', 'border-red-300')
    expect(danger.querySelector('section')).not.toHaveClass('bg-surface')
  })

  // A table runs from edge to edge of its card, under a title that keeps its own margins.
  it('leaves the padding to its content when it is flush', () => {
    const { container: padded } = render(<Card title="Padded">Text</Card>)
    const { container: flush } = render(<Card flush title="Flush">A table</Card>)
    expect(padded.querySelector('section')).toHaveClass('p-5')
    expect(flush.querySelector('section')).not.toHaveClass('p-5')
    expect(flush.querySelector('section')).toHaveClass('overflow-hidden')
    expect(screen.getByRole('heading', { name: 'Flush' }).parentElement).toHaveClass('border-b', 'px-5')
    expect(screen.getByRole('heading', { name: 'Padded' }).parentElement).not.toHaveClass('border-b')
  })
})

describe('Stat', () => {
  it('shows a label, a value and its unit', () => {
    render(<Stat label="Peak angle" value={128} unit="°" />)
    expect(screen.getByText('Peak angle')).toBeInTheDocument()
    expect(screen.getByText('128')).toHaveTextContent('128°')
  })

  it('shows a value without a unit', () => {
    render(<Stat label="Repetitions" value="10" />)
    expect(screen.getByText('10')).toHaveTextContent(/^10$/)
  })
})

describe('Badge', () => {
  it('shows its text', () => {
    render(<Badge>Set by therapist</Badge>)
    expect(screen.getByText('Set by therapist')).toBeInTheDocument()
  })

  it('has a different colour for each tone', () => {
    render(
      <>
        <Badge>neutral</Badge>
        <Badge tone="info">info</Badge>
        <Badge tone="ok">ok</Badge>
        <Badge tone="warn">warn</Badge>
        <Badge tone="danger">danger</Badge>
      </>,
    )
    const colours = ['neutral', 'info', 'ok', 'warn', 'danger'].map((tone) => screen.getByText(tone).className)
    expect(new Set(colours).size).toBe(5)
    expect(screen.getByText('danger')).toHaveClass('text-red-800')
    expect(screen.getByText('warn')).toHaveClass('text-amber-900')
  })
})

describe('Notice', () => {
  it('shows a message without announcing it by default', () => {
    render(<Notice>Add your surgery date.</Notice>)
    expect(screen.getByText('Add your surgery date.')).toBeInTheDocument()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('can be announced as a status or an alert', () => {
    render(
      <>
        <Notice role="status" tone="ok">Saved.</Notice>
        <Notice role="alert" tone="danger">Contact your physical therapist.</Notice>
      </>,
    )
    expect(screen.getByRole('status')).toHaveTextContent('Saved.')
    expect(screen.getByRole('alert')).toHaveTextContent('Contact your physical therapist.')
  })

  it('has a different colour for a warning than for a hint', () => {
    render(
      <>
        <Notice>hint</Notice>
        <Notice tone="warn">warning</Notice>
      </>,
    )
    expect(screen.getByText('warning').className).not.toBe(screen.getByText('hint').className)
    expect(screen.getByText('warning')).toHaveClass('bg-amber-50')
  })
})

describe('ErrorText', () => {
  it('shows the message of an error as an alert', () => {
    render(<ErrorText error={new Error('Could not reach ArcTrac.')} />)
    expect(screen.getByRole('alert')).toHaveTextContent('Could not reach ArcTrac.')
  })

  it('shows a plain string as it is', () => {
    render(<ErrorText error="The two new passwords are not the same." />)
    expect(screen.getByRole('alert')).toHaveTextContent('The two new passwords are not the same.')
  })

  it.each([null, undefined, ''])('shows nothing for %j', (nothing) => {
    const { container } = render(<ErrorText error={nothing} />)
    expect(container).toBeEmptyDOMElement()
  })
})

describe('Loading', () => {
  it('announces that something is loading', () => {
    render(<Loading />)
    expect(screen.getByRole('status')).toHaveTextContent('Loading…')
  })

  it('can say what is loading', () => {
    render(<Loading what="Fetching sessions" />)
    expect(screen.getByRole('status')).toHaveTextContent('Fetching sessions…')
  })
})

describe('LoadingRows', () => {
  it('announces loading once, over lines that say nothing', () => {
    const { container } = render(<LoadingRows />)
    expect(screen.getByRole('status')).toHaveTextContent(/^Loading…$/)
    expect(container.querySelectorAll('[aria-hidden="true"]')).toHaveLength(4)
  })

  it('draws as many lines as it is asked for', () => {
    const { container } = render(<LoadingRows rows={6} />)
    expect(container.querySelectorAll('[aria-hidden="true"]')).toHaveLength(6)
  })
})

describe('Saved', () => {
  it('announces that saving worked', () => {
    render(<Saved />)
    expect(screen.getByRole('status')).toHaveTextContent(/^Saved\.$/)
  })

  it('can say what was saved', () => {
    render(<Saved>Targets saved.</Saved>)
    expect(screen.getByRole('status')).toHaveTextContent('Targets saved.')
  })
})

describe('Missing', () => {
  it('says what is not there as an alert, with the way back', () => {
    render(<Missing back={<a href="/sessions">Sessions</a>}>Session not found.</Missing>)
    expect(screen.getByRole('alert')).toHaveTextContent('Session not found.')
    expect(screen.getByRole('link', { name: 'Sessions' })).toBeInTheDocument()
  })

  it('needs no way back', () => {
    render(<Missing>Session not found.</Missing>)
    expect(screen.getByRole('alert')).toHaveTextContent('Session not found.')
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })
})

describe('ConfirmDialog', () => {
  function ask() {
    const onConfirm = vi.fn()
    const onCancel = vi.fn()
    const user = userEvent.setup()
    function Page() {
      const [asking, setAsking] = useState(false)
      return (
        <div onClick={() => onPage('click')} onKeyDown={() => onPage('key')}>
          <button onClick={() => setAsking(true)}>Delete</button>
          {asking && (
            <ConfirmDialog
              title="Delete this session?"
              confirmLabel="Delete session"
              cancelLabel="Keep it"
              onConfirm={onConfirm}
              onCancel={() => {
                onCancel()
                setAsking(false)
              }}
            >
              Its video is deleted for good.
            </ConfirmDialog>
          )}
        </div>
      )
    }
    const onPage = vi.fn()
    render(<Page />)
    return { user, onConfirm, onCancel, onPage, opener: () => screen.getByRole('button', { name: 'Delete' }) }
  }
  const dialog = () => screen.getByRole('alertdialog', { name: 'Delete this session?' })
  const keep = () => within(dialog()).getByRole('button', { name: 'Keep it' })
  const destroy = () => within(dialog()).getByRole('button', { name: 'Delete session' })

  it('asks the question as a modal dialog that is described by its text', async () => {
    const { user, opener } = ask()
    await user.click(opener())
    expect(dialog()).toHaveAttribute('aria-modal', 'true')
    expect(dialog()).toHaveAccessibleDescription('Its video is deleted for good.')
  })

  it('starts on the answer that changes nothing', async () => {
    const { user, opener } = ask()
    await user.click(opener())
    expect(keep()).toHaveFocus()
  })

  it('reports a yes', async () => {
    const { user, opener, onConfirm, onCancel } = ask()
    await user.click(opener())
    await user.click(destroy())
    expect(onConfirm).toHaveBeenCalledTimes(1)
    expect(onCancel).not.toHaveBeenCalled()
  })

  it('reports a no, and gives the keyboard back to the button that asked', async () => {
    const { user, opener, onConfirm, onCancel } = ask()
    await user.click(opener())
    await user.click(keep())
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(onConfirm).not.toHaveBeenCalled()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(opener()).toHaveFocus()
  })

  it('takes Escape and a click beside it as a no', async () => {
    const { user, opener, onCancel } = ask()
    await user.click(opener())
    await user.keyboard('{Escape}')
    expect(onCancel).toHaveBeenCalledTimes(1)

    await user.click(opener())
    await user.click(dialog().parentElement!)
    expect(onCancel).toHaveBeenCalledTimes(2)
  })

  it('does not take a click on its own text as an answer', async () => {
    const { user, opener, onCancel, onConfirm } = ask()
    await user.click(opener())
    await user.click(screen.getByText('Its video is deleted for good.'))
    expect(onCancel).not.toHaveBeenCalled()
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('keeps Tab among its own buttons, in both directions', async () => {
    const { user, opener } = ask()
    await user.click(opener())
    await user.tab()
    expect(destroy()).toHaveFocus()
    await user.tab()
    expect(keep()).toHaveFocus()
    await user.tab({ shift: true })
    expect(destroy()).toHaveFocus()
    await user.tab({ shift: true })
    expect(keep()).toHaveFocus()
  })

  it('keeps its clicks and keys from the page around the button that asked', async () => {
    const { user, opener, onPage } = ask()
    await user.click(opener())
    onPage.mockClear()
    await user.keyboard('a')
    await user.click(dialog().parentElement!)
    expect(onPage).not.toHaveBeenCalled()
  })
})

describe('Empty', () => {
  it('shows the text with what to do next', () => {
    render(
      <Empty action={<button>Record your first exercise</button>} art={<img alt="An empty list" />}>
        No sessions yet.
      </Empty>,
    )
    expect(screen.getByText('No sessions yet.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Record your first exercise' })).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'An empty list' })).toBeInTheDocument()
  })

  it('shows only the text when there is nothing to do', () => {
    render(<Empty>No check-ins yet.</Empty>)
    expect(screen.getByText('No check-ins yet.')).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('can say what is missing in a line of its own', () => {
    render(<Empty title="No sessions recorded yet.">Each recording is listed here.</Empty>)
    expect(screen.getByText('No sessions recorded yet.')).toBeInTheDocument()
    expect(screen.getByText('Each recording is listed here.')).toBeInTheDocument()
  })
})

describe('StatusBadge', () => {
  it.each<[SessionStatus, string]>([
    ['queued', 'Queued'],
    ['processing', 'Processing'],
    ['needs_retake', 'Retake needed'],
    ['complete', 'Complete'],
    ['failed', 'Failed'],
  ])('names the status %s as "%s"', (status, label) => {
    render(<StatusBadge status={status} />)
    expect(screen.getByText(label)).toBeInTheDocument()
  })

  it('colours a failed session differently from a complete one', () => {
    render(
      <>
        <StatusBadge status="failed" />
        <StatusBadge status="complete" />
      </>,
    )
    expect(screen.getByText('Failed').className).not.toBe(screen.getByText('Complete').className)
  })
})

describe('Button', () => {
  it('calls its handler when pressed', async () => {
    const onClick = vi.fn()
    render(<Button onClick={onClick}>Save</Button>)
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('does nothing while disabled', async () => {
    const onClick = vi.fn()
    render(<Button onClick={onClick} disabled>Save</Button>)
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(onClick).not.toHaveBeenCalled()
  })

  it('does not submit a form unless it is a submit button', async () => {
    const onSubmit = vi.fn((event: FormEvent) => event.preventDefault())
    render(
      <form onSubmit={onSubmit}>
        <Button>Cancel</Button>
        <Button type="submit">Save</Button>
      </form>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onSubmit).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(onSubmit).toHaveBeenCalledTimes(1)
  })
})

describe('Segmented', () => {
  const options = [
    { value: 'flexion', label: 'Flexion' },
    { value: 'abduction', label: 'Abduction' },
  ]

  it('offers the options as one named group, with the current one pressed', () => {
    render(<Segmented label="Exercise shown" options={options} value="abduction" onChange={() => {}} />)
    const group = screen.getByRole('group', { name: 'Exercise shown' })
    expect(within(group).getByRole('button', { name: 'Flexion' })).toHaveAttribute('aria-pressed', 'false')
    expect(within(group).getByRole('button', { name: 'Abduction' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('reports the option that was chosen', async () => {
    const onChange = vi.fn()
    render(<Segmented label="Exercise shown" options={options} value="abduction" onChange={onChange} />)
    await userEvent.click(screen.getByRole('button', { name: 'Flexion' }))
    expect(onChange).toHaveBeenCalledWith('flexion')
  })
})

describe('ButtonLink', () => {
  it('is a link, so it navigates', () => {
    render(<MemoryRouter><ButtonLink to="/record">Record an exercise</ButtonLink></MemoryRouter>)
    expect(screen.getByRole('link', { name: 'Record an exercise' })).toHaveAttribute('href', '/record')
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })
})

describe('Field', () => {
  it('labels its control', () => {
    render(<Field label="Username"><input /></Field>)
    expect(screen.getByLabelText('Username')).toBeInstanceOf(HTMLInputElement)
  })

  it('shows the hint under the control', () => {
    render(<Field label="New password" hint="At least 8 characters."><input type="password" /></Field>)
    expect(screen.getByText('At least 8 characters.')).toBeInTheDocument()
    expect(screen.getByLabelText(/^New password/)).toHaveAttribute('type', 'password')
  })
})

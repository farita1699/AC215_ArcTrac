import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { FormEvent } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import type { SessionStatus } from '../api/types'
import {
  BackLink,
  Badge,
  Button,
  ButtonLink,
  Card,
  Empty,
  ErrorText,
  Field,
  Loading,
  Notice,
  PageHeader,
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

  it('has no heading without a title', () => {
    render(<Card>Only content</Card>)
    expect(screen.queryByRole('heading')).not.toBeInTheDocument()
    expect(screen.getByText('Only content')).toBeInTheDocument()
  })

  // A tone is nothing but a colour, so the colour class is what there is to check.
  it('is white (and lets the page drawing through faintly) by default and red in the danger tone', () => {
    const { container: plain } = render(<Card>Plain</Card>)
    const { container: danger } = render(<Card tone="danger">Danger</Card>)
    expect(plain.querySelector('section')).toHaveClass('bg-white/80')
    expect(plain.querySelector('section')).not.toHaveClass('bg-red-50')
    expect(danger.querySelector('section')).toHaveClass('bg-red-50', 'border-red-300')
    expect(danger.querySelector('section')).not.toHaveClass('bg-white/80')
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

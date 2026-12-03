import { screen, within } from '@testing-library/react'
import { Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { ApiError, api } from '../api/client'
import type { ExercisePlan, Patient } from '../api/types'
import { guide, makePatient, makePlan, makeSession } from '../test/fixtures'
import { renderApp } from '../test/render'
import Record from './Record'

// The camera has its own tests (CameraRecorder.test.tsx). Here a stand-in shows
// the tip it was given and produces a clip on request.
vi.mock('../components/CameraRecorder', () => ({
  default: ({ tip, onChange }: { tip: string; onChange: (clip: File | null) => void }) => (
    <div>
      <p>Camera says: {tip}</p>
      <button type="button" onClick={() => onChange(new File(['frames'], 'camera.webm', { type: 'video/webm' }))}>
        Finish a camera recording
      </button>
    </div>
  ),
}))

const plans = [
  makePlan({ id: 1, exercise: 'flexion', phase: 'phase_2', target_rom_deg: 150, target_reps: 10, max_rom_deg: 160 }),
  makePlan({ id: 2, exercise: 'abduction', phase: 'phase_1', target_rom_deg: 90, target_reps: 12, max_rom_deg: null }),
  makePlan({ id: 3, exercise: 'scaption', phase: 'phase_1', target_rom_deg: 80, target_reps: 8, max_rom_deg: null }),
]

function show({ plan = plans, me = makePatient() }: { plan?: ExercisePlan[]; me?: Patient } = {}) {
  vi.spyOn(api, 'plan').mockResolvedValue(plan)
  vi.spyOn(api, 'exerciseGuide').mockResolvedValue(guide)
  vi.spyOn(api, 'me').mockResolvedValue(me)
  return renderApp(
    <Routes>
      <Route path="/record" element={<Record />} />
      <Route path="/sessions/:id" element={<p>The page of the new session</p>} />
    </Routes>,
    { route: '/record' },
  )
}

const loaded = () => screen.findByRole('heading', { name: '1. Choose the exercise' })
const card = (title: string) => screen.getByRole('heading', { name: title }).closest('section') as HTMLElement
/** The button of an exercise. Its accessible name is the figure's label, then the everyday and the clinical name. */
const exercise = (name: RegExp) => within(card('1. Choose the exercise')).getByRole('button', { name })
const analyse = () => screen.getByRole('button', { name: 'Analyse this recording' })
const video = (megabytes = 1.5) => new File([new Uint8Array(megabytes * 1_048_576)], 'raise.mp4', { type: 'video/mp4' })

describe('choosing the exercise', () => {
  it('says it is loading until the targets are known', () => {
    vi.spyOn(api, 'plan').mockReturnValue(new Promise(() => {}))
    vi.spyOn(api, 'exerciseGuide').mockResolvedValue(guide)
    vi.spyOn(api, 'me').mockResolvedValue(makePatient())
    renderApp(<Record />)
    expect(screen.getByRole('status')).toHaveTextContent('Loading…')
    expect(screen.queryByRole('heading', { name: '1. Choose the exercise' })).not.toBeInTheDocument()
  })

  it('offers the four exercises with their names and targets', async () => {
    show()
    await loaded()
    // Names come from the exercise guide when it has them.
    const flexion = await within(card('1. Choose the exercise')).findByRole('button', { name: /Forward raise/ })
    expect(flexion).toHaveTextContent('Phase 2 · target 150° × 10 reps · do not exceed 160°')
    expect(exercise(/Side raise/)).toHaveTextContent('Phase 1 · target 90° × 12 reps')
    expect(exercise(/Side raise/)).not.toHaveTextContent('do not exceed')
    expect(exercise(/Scaption/)).toBeEnabled()
    expect(within(card('1. Choose the exercise')).getAllByRole('button')).toHaveLength(4)
  })

  it('starts on the first exercise that has targets', async () => {
    show()
    await loaded()
    expect(exercise(/Flexion/)).toHaveAttribute('aria-pressed', 'true')
    expect(exercise(/Abduction/)).toHaveAttribute('aria-pressed', 'false')
  })

  it('does not offer an exercise without targets', async () => {
    show()
    await loaded()
    const rotation = exercise(/External rotation/)
    expect(rotation).toBeDisabled()
    expect(rotation).toHaveTextContent('No targets set')
  })

  it('explains how to set targets when there are none, and offers nothing to record', async () => {
    show({ plan: [] })
    await loaded()
    const notice = screen.getByText(/No exercise has targets yet, and a recording is scored against its targets\./)
    expect(within(notice).getByRole('link', { name: 'profile' })).toHaveAttribute('href', '/profile')
    for (const button of within(card('1. Choose the exercise')).getAllByRole('button')) expect(button).toBeDisabled()
    expect(screen.queryByRole('heading', { name: '2. Set up' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Analyse this recording' })).not.toBeInTheDocument()
  })

  it('says the linked therapist sets the targets', async () => {
    show({ plan: [], me: makePatient({ therapist_name: 'Dr. Alex Chen' }) })
    await loaded()
    expect(await screen.findByText(/Dr\. Alex Chen sets them for you in ArcTrac\./)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'profile' })).not.toBeInTheDocument()
  })
})

describe('setting up', () => {
  const setUp = () => within(card('2. Set up')).getAllByRole('listitem').map((item) => item.textContent)

  it('gives the camera position and the prescribed repetitions and limit', async () => {
    show()
    await loaded()
    await within(card('2. Set up')).findByText('Stand side-on to the camera.')
    expect(setUp()).toEqual([
      'Stand side-on to the camera.',
      'Head to hips in the picture for the whole recording, in good light.',
      'Do your 10 repetitions at your usual pace. Stay below 160°.',
      'Stop if you feel sharp pain. A recording is never worth pushing through it.',
    ])
    expect(screen.getByRole('link', { name: 'How to do this exercise' })).toHaveAttribute('href', '/guide')
  })

  it('follows the exercise that is chosen', async () => {
    const { user } = show()
    await loaded()
    await user.click(await within(card('1. Choose the exercise')).findByRole('button', { name: /Side raise/ }))
    expect(exercise(/Side raise/)).toHaveAttribute('aria-pressed', 'true')
    expect(exercise(/Forward raise/)).toHaveAttribute('aria-pressed', 'false')
    expect(setUp()[0]).toBe('Face the camera squarely.')
    // no limit for this exercise, so nothing to stay below
    expect(setUp()[2]).toBe('Do your 12 repetitions at your usual pace.')
  })

  it('falls back to a general camera tip for an exercise the guide does not cover', async () => {
    const { user } = show()
    await loaded()
    await user.click(exercise(/Scaption/))
    expect(setUp()[0]).toBe('Face the camera.')
  })
})

describe('recording with the camera', () => {
  it('is the way offered first, with the camera tip of the exercise', async () => {
    show()
    await loaded()
    expect(screen.getByRole('tab', { name: 'Use the camera' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tab', { name: 'Upload a video file' })).toHaveAttribute('aria-selected', 'false')
    expect(await screen.findByText('Camera says: Stand side-on to the camera.')).toBeInTheDocument()
    expect(screen.queryByLabelText('Video file')).not.toBeInTheDocument()
  })

  it('can be analysed once a clip was recorded', async () => {
    const upload = vi.spyOn(api, 'uploadSession').mockResolvedValue(makeSession({ id: 42 }))
    const { user } = show()
    await loaded()
    expect(analyse()).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Finish a camera recording' }))
    expect(analyse()).toBeEnabled()

    await user.click(analyse())
    expect(upload).toHaveBeenCalledTimes(1)
    expect(upload.mock.calls[0][0]).toBe('flexion')
    expect(upload.mock.calls[0][1].name).toBe('camera.webm')
  })

  it('drops the clip when another exercise is chosen, because it shows the wrong movement', async () => {
    const { user } = show()
    await loaded()
    await user.click(screen.getByRole('button', { name: 'Finish a camera recording' }))
    await user.click(exercise(/Abduction/))
    expect(analyse()).toBeDisabled()
  })

  it('keeps the clip when the same exercise is chosen again', async () => {
    const { user } = show()
    await loaded()
    await user.click(screen.getByRole('button', { name: 'Finish a camera recording' }))
    await user.click(exercise(/Flexion/))
    expect(analyse()).toBeEnabled()
  })

  it('drops the clip when the patient switches to uploading a file', async () => {
    const { user } = show()
    await loaded()
    await user.click(screen.getByRole('button', { name: 'Finish a camera recording' }))
    await user.click(screen.getByRole('tab', { name: 'Upload a video file' }))
    expect(analyse()).toBeDisabled()
    expect(screen.queryByText(/ready to send/)).not.toBeInTheDocument()
  })
})

describe('uploading a video file', () => {
  it('replaces the camera with a file field', async () => {
    const { user } = show()
    await loaded()
    await user.click(screen.getByRole('tab', { name: 'Upload a video file' }))
    expect(screen.getByRole('tab', { name: 'Upload a video file' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByLabelText('Video file')).toHaveAttribute('accept', 'video/*')
    expect(screen.queryByText(/^Camera says/)).not.toBeInTheDocument()
  })

  it('enables the Analyse button once a file is chosen, and says how big it is', async () => {
    const { user } = show()
    await loaded()
    await user.click(screen.getByRole('tab', { name: 'Upload a video file' }))
    expect(analyse()).toBeDisabled()

    await user.upload(screen.getByLabelText('Video file'), video(1.5))
    expect(analyse()).toBeEnabled()
    expect(screen.getByText('1.5 MB ready to send')).toBeInTheDocument()
  })

  it('sends the file for the chosen exercise and opens the new session', async () => {
    const upload = vi.spyOn(api, 'uploadSession').mockResolvedValue(makeSession({ id: 42 }))
    const { user } = show()
    await loaded()
    await user.click(exercise(/Abduction/))
    await user.click(screen.getByRole('tab', { name: 'Upload a video file' }))
    const file = video()
    await user.upload(screen.getByLabelText('Video file'), file)
    await user.click(analyse())

    expect(upload).toHaveBeenCalledWith('abduction', file)
    expect(await screen.findByText('The page of the new session')).toBeInTheDocument()
  })

  it('keeps the file when another exercise is chosen', async () => {
    const upload = vi.spyOn(api, 'uploadSession').mockResolvedValue(makeSession({ id: 42 }))
    const { user } = show()
    await loaded()
    await user.click(screen.getByRole('tab', { name: 'Upload a video file' }))
    await user.upload(screen.getByLabelText('Video file'), video())
    await user.click(exercise(/Abduction/))
    expect(analyse()).toBeEnabled()
    await user.click(analyse())
    expect(upload.mock.calls[0][0]).toBe('abduction')
  })

  it('shows that the file is being sent and cannot be sent twice', async () => {
    const upload = vi.spyOn(api, 'uploadSession').mockReturnValue(new Promise(() => {}))
    const { user } = show()
    await loaded()
    await user.click(screen.getByRole('tab', { name: 'Upload a video file' }))
    await user.upload(screen.getByLabelText('Video file'), video())
    await user.click(analyse())

    const sending = screen.getByRole('button', { name: 'Sending…' })
    expect(sending).toBeDisabled()
    expect(screen.queryByText(/ready to send/)).not.toBeInTheDocument()
    await user.click(sending)
    expect(upload).toHaveBeenCalledTimes(1)
  })

  it('shows why the upload failed and stays on the page', async () => {
    vi.spyOn(api, 'uploadSession').mockRejectedValue(new ApiError(413, 'The video is larger than 200 MB'))
    const { user } = show()
    await loaded()
    await user.click(screen.getByRole('tab', { name: 'Upload a video file' }))
    await user.upload(screen.getByLabelText('Video file'), video())
    await user.click(analyse())

    expect(await screen.findByRole('alert')).toHaveTextContent('The video is larger than 200 MB')
    expect(analyse()).toBeEnabled()
    expect(screen.queryByText('The page of the new session')).not.toBeInTheDocument()

    // Going back to the camera starts afresh: the error belongs to the file.
    await user.click(screen.getByRole('tab', { name: 'Use the camera' }))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})

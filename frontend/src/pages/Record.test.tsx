import { screen, within } from '@testing-library/react'
import { Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { ApiError, api } from '../api/client'
import type { ExercisePlan, LiveSummary, Patient } from '../api/types'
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

// So has live coaching (LiveCoach.test.tsx). Its stand-in shows what it was given.
vi.mock('../components/LiveCoach', () => ({
  default: ({
    plan,
    tip,
    preferredSide,
    guidance,
    onClip,
    onActive,
  }: {
    plan: ExercisePlan
    tip: string
    preferredSide?: string | null
    guidance?: { check: string }[]
    onClip: (clip: File | null, live: LiveSummary | null) => void
    onActive: (active: boolean) => void
  }) => (
    <>
      <p>
        Live coach: {plan.exercise} to {plan.target_rom_deg}°, {preferredSide ?? 'either'} arm. {tip}
      </p>
      <p>Coaching points: {guidance?.map((g) => g.check).join(', ') ?? 'none'}</p>
      <button type="button" onClick={() => onClip(new File(['frames'], 'live.webm', { type: 'video/webm' }), liveSet)}>
        Finish a live set
      </button>
      <button type="button" onClick={() => onClip(null, null)}>
        Discard the live set
      </button>
      <button type="button" onClick={() => onActive(true)}>
        Camera picture up
      </button>
      <button type="button" onClick={() => onActive(false)}>
        Camera picture gone
      </button>
    </>
  ),
}))

// vi.mock is hoisted above the imports, so what its stand-in hands over is made in the same way.
const liveSet = vi.hoisted(
  (): LiveSummary => ({
    version: 'live-1',
    ended: 'target',
    reps: 10,
    target_reps: 10,
    target_rom_deg: 150,
    peaks_deg: [148.2, 151, 150.4],
    target_hits: 2,
    side: 'right',
    camera_view: 'side',
    faults: { trunk_lean: [2] },
  }),
)

const plans = [
  makePlan({ id: 1, exercise: 'flexion', phase: 'phase_2', target_rom_deg: 150, target_reps: 10, max_rom_deg: 160 }),
  makePlan({ id: 2, exercise: 'abduction', phase: 'phase_1', target_rom_deg: 90, target_reps: 12, max_rom_deg: null }),
  makePlan({ id: 3, exercise: 'scaption', phase: 'phase_1', target_rom_deg: 80, target_reps: 8, max_rom_deg: null }),
]

function show({ plan = plans, me = makePatient(), route = '/record' }: { plan?: ExercisePlan[]; me?: Patient; route?: string } = {}) {
  vi.spyOn(api, 'plan').mockResolvedValue(plan)
  vi.spyOn(api, 'exerciseGuide').mockResolvedValue(guide)
  vi.spyOn(api, 'me').mockResolvedValue(me)
  return renderApp(
    <Routes>
      <Route path="/record" element={<Record />} />
      <Route path="/sessions/:id" element={<p>The page of the new session</p>} />
    </Routes>,
    { route },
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

    expect(upload).toHaveBeenCalledWith('abduction', file, null) // no live summary: it was not a live set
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

describe('live coaching', () => {
  const liveTab = () => screen.getByRole('tab', { name: 'Live coaching' })

  it('is offered between recording and uploading', async () => {
    show()
    await loaded()
    expect(within(screen.getByRole('tablist')).getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'Use the camera',
      'Live coaching',
      'Upload a video file',
    ])
    expect(liveTab()).toHaveAttribute('aria-selected', 'false')
    expect(screen.queryByText(/^Live coach:/)).not.toBeInTheDocument()
  })

  it("coaches the chosen exercise to its targets, watching the patient's affected arm", async () => {
    const { user } = show({ me: makePatient({ affected_side: 'left' }) })
    await loaded()
    await user.click(liveTab())
    expect(liveTab()).toHaveAttribute('aria-selected', 'true')
    expect(await screen.findByText('Live coach: flexion to 150°, left arm. Stand side-on to the camera.')).toBeInTheDocument()
    expect(screen.queryByText(/^Camera says/)).not.toBeInTheDocument()

    await user.click(exercise(/Side raise/))
    expect(screen.getByText('Live coach: abduction to 90°, left arm. Face the camera squarely.')).toBeInTheDocument()
  })

  it("hands it the guide's advice for the exercise, for the summary of a set", async () => {
    const { user } = show()
    await loaded()
    await user.click(liveTab())
    expect(await screen.findByText('Coaching points: shoulder_hike, elbow_bend')).toBeInTheDocument()
    await user.click(exercise(/Scaption/)) // not in the guide
    expect(screen.getByText('Coaching points: none')).toBeInTheDocument()
  })

  it('watches either arm when no affected side is on record', async () => {
    const { user } = show({ me: makePatient({ affected_side: null }) })
    await loaded()
    await user.click(liveTab())
    expect(await screen.findByText(/^Live coach: flexion to 150°, either arm\./)).toBeInTheDocument()
  })

  it('has nothing to analyse until a set has been recorded', async () => {
    const { user } = show()
    await loaded()
    await user.click(screen.getByRole('button', { name: 'Finish a camera recording' }))
    await user.click(liveTab())
    expect(screen.queryByRole('button', { name: 'Analyse this recording' })).not.toBeInTheDocument()
    expect(screen.queryByText(/ready to send/)).not.toBeInTheDocument()

    // Back at the camera the button returns, without the clip from before.
    await user.click(screen.getByRole('tab', { name: 'Use the camera' }))
    expect(analyse()).toBeDisabled()
  })

  it('sends the recording of a live set with what was counted live', async () => {
    const upload = vi.spyOn(api, 'uploadSession').mockResolvedValue(makeSession({ id: 42 }))
    const { user } = show()
    await loaded()
    await user.click(liveTab())
    await user.click(await screen.findByRole('button', { name: 'Finish a live set' }))
    expect(analyse()).toBeEnabled()
    expect(screen.getByText(/ready to send/)).toBeInTheDocument()

    await user.click(analyse())
    expect(upload).toHaveBeenCalledTimes(1)
    expect(upload.mock.calls[0][0]).toBe('flexion')
    expect(upload.mock.calls[0][1].name).toBe('live.webm')
    expect(upload.mock.calls[0][2]).toEqual(liveSet)
    expect(await screen.findByText('The page of the new session')).toBeInTheDocument()
  })

  it('takes the Analyse button away again when the recording is discarded', async () => {
    const { user } = show()
    await loaded()
    await user.click(liveTab())
    await user.click(await screen.findByRole('button', { name: 'Finish a live set' }))
    await user.click(screen.getByRole('button', { name: 'Discard the live set' }))
    expect(screen.queryByRole('button', { name: 'Analyse this recording' })).not.toBeInTheDocument()
  })

  it('drops the recording when another exercise is chosen', async () => {
    const { user } = show()
    await loaded()
    await user.click(liveTab())
    await user.click(await screen.findByRole('button', { name: 'Finish a live set' }))
    await user.click(exercise(/Side raise/))
    expect(screen.queryByRole('button', { name: 'Analyse this recording' })).not.toBeInTheDocument()
  })

  it('does not send the live numbers with a clip from somewhere else', async () => {
    const upload = vi.spyOn(api, 'uploadSession').mockResolvedValue(makeSession({ id: 42 }))
    const { user } = show()
    await loaded()
    await user.click(liveTab())
    await user.click(await screen.findByRole('button', { name: 'Finish a live set' }))
    await user.click(screen.getByRole('tab', { name: 'Use the camera' }))
    await user.click(screen.getByRole('button', { name: 'Finish a camera recording' }))
    await user.click(analyse())
    expect(upload.mock.calls[0][1].name).toBe('camera.webm')
    expect(upload.mock.calls[0][2]).toBeNull()
  })

  it('gives the camera picture the whole page while it is up, and brings the choices back after', async () => {
    const { user } = show()
    await loaded()
    await user.click(liveTab())
    const choices = screen.getByRole('heading', { name: '1. Choose the exercise' })
    expect(choices).toBeVisible()
    expect(screen.getByRole('heading', { name: '2. Set up' })).toBeVisible()

    await user.click(screen.getByRole('button', { name: 'Camera picture up' }))
    expect(choices.closest('.hidden')).not.toBeNull()
    expect(screen.getByRole('heading', { name: '2. Set up', hidden: true }).closest('.hidden')).not.toBeNull()
    expect(screen.getByRole('heading', { name: '3. Record, practise live or upload' }).closest('.hidden')).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Camera picture gone' }))
    expect(choices.closest('.hidden')).toBeNull()
  })

  it('says so for the exercise it cannot follow', async () => {
    const rotation = makePlan({ id: 4, exercise: 'external_rotation', phase: 'phase_1', target_rom_deg: 40, target_reps: 10, max_rom_deg: null })
    const { user } = show({ plan: [...plans, rotation] })
    await loaded()
    await user.click(liveTab())
    await user.click(exercise(/External rotation/))
    expect(screen.getByText(/Live coaching cannot follow this exercise yet\./)).toHaveTextContent(
      'Record it with the camera or upload a video.',
    )
    expect(screen.queryByText(/^Live coach:/)).not.toBeInTheDocument()
  })
})

describe('arriving with a choice already made', () => {
  const liveTab = () => screen.getByRole('tab', { name: 'Live coaching' })

  it('starts on the way of recording the address asks for', async () => {
    show({ route: '/record?source=file' })
    await loaded()
    expect(screen.getByRole('tab', { name: 'Upload a video file' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByLabelText('Video file')).toBeInTheDocument()
    expect(screen.queryByText(/^Camera says/)).not.toBeInTheDocument()
  })

  it('starts on live coaching for the exercise the address asks for', async () => {
    show({ route: '/record?source=live&exercise=abduction' })
    await loaded()
    expect(liveTab()).toHaveAttribute('aria-selected', 'true')
    expect(exercise(/Abduction/)).toHaveAttribute('aria-pressed', 'true')
    expect(exercise(/Flexion/)).toHaveAttribute('aria-pressed', 'false')
    expect(await screen.findByText('Live coach: abduction to 90°, right arm. Face the camera squarely.')).toBeInTheDocument()
  })

  it('starts on the camera when the address asks for it by name', async () => {
    show({ route: '/record?source=camera&exercise=scaption' })
    await loaded()
    expect(screen.getByRole('tab', { name: 'Use the camera' })).toHaveAttribute('aria-selected', 'true')
    expect(exercise(/Scaption/)).toHaveAttribute('aria-pressed', 'true')
  })

  it('lets the patient choose something else afterwards', async () => {
    const { user } = show({ route: '/record?source=live&exercise=abduction' })
    await loaded()
    await user.click(exercise(/Flexion/))
    await user.click(screen.getByRole('tab', { name: 'Use the camera' }))
    expect(exercise(/Flexion/)).toHaveAttribute('aria-pressed', 'true')
    expect(exercise(/Abduction/)).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('tab', { name: 'Use the camera' })).toHaveAttribute('aria-selected', 'true')
  })

  it('ignores a way of recording and an exercise that do not exist', async () => {
    show({ route: '/record?source=telepathy&exercise=handstand' })
    await loaded()
    expect(screen.getByRole('tab', { name: 'Use the camera' })).toHaveAttribute('aria-selected', 'true')
    expect(exercise(/Flexion/)).toHaveAttribute('aria-pressed', 'true')
  })

  it('ignores an exercise that has no targets', async () => {
    show({ route: '/record?source=live&exercise=external_rotation' })
    await loaded()
    expect(liveTab()).toHaveAttribute('aria-selected', 'true')
    expect(exercise(/External rotation/)).toHaveAttribute('aria-pressed', 'false')
    expect(exercise(/Flexion/)).toHaveAttribute('aria-pressed', 'true')
    expect(await screen.findByText(/^Live coach: flexion to 150°/)).toBeInTheDocument()
  })

  it('offers nothing to record when no targets are set, whatever the address asks for', async () => {
    show({ plan: [], route: '/record?source=live&exercise=flexion' })
    await loaded()
    expect(screen.getByText(/No exercise has targets yet, and a recording is scored against its targets\./)).toBeInTheDocument()
    for (const button of within(card('1. Choose the exercise')).getAllByRole('button')) expect(button).toBeDisabled()
    expect(screen.queryByText(/^Live coach:/)).not.toBeInTheDocument()
  })
})

import { useEffect, useRef } from 'react'
import type { ServiceIssue } from '../api/types'
import { Button } from './ui'

// What each failed cloud service means for the patient's recommendation.
const SERVICES: Record<string, { name: string; effect: string }> = {
  llm: {
    name: 'AI assistant (Gemini)',
    effect:
      'Your recommendation is a basic summary of your measurements. Personalised advice could not be written this time.',
  },
  literature_search: {
    name: 'Research search',
    effect: 'No research sources could be looked up for this recommendation.',
  },
  reranking: {
    name: 'Source ranking',
    effect: 'Research sources were used in search order, so some may be less relevant than usual.',
  },
}

const describe = (i: ServiceIssue) =>
  SERVICES[i.service] ?? { name: i.service.replace(/_/g, ' '), effect: 'This part of the analysis was skipped.' }

/** Modal shown when cloud services failed while the recommendation was made. */
export function ServiceIssueDialog({ issues, onClose }: { issues: ServiceIssue[]; onClose: () => void }) {
  const button = useRef<HTMLDivElement>(null)
  useEffect(() => {
    button.current?.querySelector('button')?.focus() // once, when the dialog opens
  }, [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="service-issue-title"
        aria-describedby="service-issue-intro"
        className="w-full max-w-md rounded-lg border border-red-200 bg-white p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="service-issue-title" className="text-base font-semibold text-red-800">
          Some services were unavailable
        </h2>
        <p id="service-issue-intro" className="mt-2 text-sm text-neutral-700">
          Part of ArcTrac's cloud service could not be reached when this recommendation was made, so a simpler
          fallback was used.
        </p>
        <ul className="mt-3 space-y-3">
          {issues.map((i) => {
            const d = describe(i)
            return (
              <li key={i.service} className="rounded-md bg-red-50 px-3 py-2">
                <div className="text-sm font-medium text-red-900">{d.name} unavailable</div>
                <div className="text-sm text-neutral-700">{d.effect}</div>
                {i.detail && <div className="mt-1 break-words text-xs text-neutral-500">Details: {i.detail}</div>}
              </li>
            )
          })}
        </ul>
        <p className="mt-3 text-xs text-neutral-600">
          Your measurements and safety checks are not affected, and you can still send this report to your PT. If
          this keeps happening, tell the ArcTrac team.
        </p>
        <div ref={button} className="mt-4 flex justify-end">
          <Button onClick={onClose}>OK, I understand</Button>
        </div>
      </div>
    </div>
  )
}

/** Stays on the recommendation after the dialog is closed. */
export function ServiceIssueBanner({ issues, onDetails }: { issues: ServiceIssue[]; onDetails: () => void }) {
  return (
    <div role="status" className="mb-3 flex items-start justify-between gap-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2">
      <p className="text-xs text-amber-900">
        Made with limited services: {issues.map((i) => `${describe(i).name} unavailable`).join(' · ')}.
      </p>
      <button type="button" onClick={onDetails} className="shrink-0 text-xs font-medium text-amber-900 underline">
        Details
      </button>
    </div>
  )
}

import { COLORS } from '../live/colors'

// On a white card the app's own colours; on the dark data panel the lighter ones of the camera overlay.
const TONES = {
  light: { reached: 'var(--color-teal)', short: 'var(--color-brand)', over: 'var(--critical)', target: 'var(--color-teal)', limit: 'var(--critical)', text: 'text-neutral-600' },
  dark: { reached: COLORS.target, short: COLORS.arm, over: COLORS.limit, target: COLORS.target, limit: COLORS.limit, text: 'text-white/85' },
} as const

/** How many bars still have room for their angle written over them. */
const LABELLED = 10

/** The top of each repetition of a set as a bar, against a line for the target
 *  (and one for the limit when the plan has one): green reached the target,
 *  blue (gold on the dark panel) fell short, red went past the limit. Each bar rises when it appears, so
 *  during a set the newest one is the one that moves. A screen reader gets a
 *  list of the repetitions instead. Draws nothing for a set without repetitions. */
export default function RepBars({
  peaks,
  targetDeg,
  limitDeg = null,
  tone = 'light',
  className = 'h-24',
}: {
  peaks: number[]
  targetDeg: number
  limitDeg?: number | null
  tone?: keyof typeof TONES
  /** The height of the chart. */
  className?: string
}) {
  if (peaks.length === 0) return null
  const c = TONES[tone]
  // The scale ends a little above everything on it, so no bar touches the top.
  const top = Math.ceil((Math.max(targetDeg, limitDeg ?? 0, ...peaks) + 10) / 30) * 30
  const share = (deg: number) => `${Math.max(0, (deg / top) * 100).toFixed(1)}%`
  const labelled = peaks.length <= LABELLED

  return (
    <ol aria-label="Top of each repetition" className={`relative flex items-end gap-1 ${labelled ? 'mt-4' : ''} ${className}`}>
      <span aria-hidden="true" className="absolute inset-x-0 border-t border-dashed" style={{ bottom: share(targetDeg), borderColor: c.target }} />
      {limitDeg !== null && (
        <span aria-hidden="true" className="absolute inset-x-0 border-t border-dotted" style={{ bottom: share(limitDeg), borderColor: c.limit }} />
      )}
      {peaks.map((peak, i) => {
        const over = limitDeg !== null && peak >= limitDeg
        const reached = peak >= targetDeg
        return (
          <li key={i} className="relative h-full min-w-0 max-w-12 flex-1">
            <span
              aria-hidden="true"
              className="absolute inset-x-0 bottom-0 origin-bottom animate-grow rounded-t-sm"
              style={{ height: share(peak), background: over ? c.over : reached ? c.reached : c.short }}
            />
            {labelled && (
              <span aria-hidden="true" className={`absolute inset-x-0 mb-0.5 text-center font-ui text-[0.62rem] tabular-nums ${c.text}`} style={{ bottom: share(peak) }}>
                {Math.round(peak)}°
              </span>
            )}
            <span className="sr-only">
              Repetition {i + 1}: {Math.round(peak)}°{over ? ', past the limit' : reached ? ', target reached' : ''}
            </span>
          </li>
        )
      })}
    </ol>
  )
}

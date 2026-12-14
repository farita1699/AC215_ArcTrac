const BLUE = 'var(--color-brand)'

// The raised arm, joint by joint: it is drawn from the shoulder, so each part can turn about its own joint.
const SHOULDER = [33.1, 20.2]
const ELBOW = [7.1, -6.4] // from the shoulder
const HAND = [7.1, -6.4] // from the elbow

/** The ArcTrac mark (the figure raising an arm along an arc, as in ArcTrac.png)
 *  drawn as SVG so it stays sharp at small sizes. `onDark` draws it for a dark
 *  background: white figure, lighter blue arc.
 *
 *  With `waves` the figure waves when the pointer is on what the mark belongs to
 *  (the nearest element with the class `group`), or the keyboard is: the arm
 *  lifts a little at the shoulder and the forearm swings at the elbow. */
export function LogoMark({ size = 32, onDark = false, waves = false }: { size?: number; onDark?: boolean; waves?: boolean }) {
  const ink = onDark ? '#ffffff' : 'var(--color-ink)'
  const accent = onDark ? 'var(--color-brand-light)' : BLUE
  return (
    <svg viewBox="12 2 40 41" width={size} height={size} aria-hidden="true" fill="none" strokeLinecap="round" strokeLinejoin="round" className={waves ? 'overflow-visible' : undefined}>
      <g stroke={ink} strokeWidth="2.2">
        <circle cx="26.1" cy="10.6" r="4.5" />
        <path d="M19.1 20.2H33.1M19.1 20.2 21.1 40.3H31.3L32.9 22M19.1 20.2 15.8 37.6" />
      </g>
      <path d="M36.7 31.3C41.6 29.6 45.4 24.3 44.4 17" stroke={accent} strokeWidth="2.2" />
      <path d="M42.5 13.3 46.3 15.9 42.3 17.2Z" fill={accent} stroke={accent} strokeWidth="1" />
      <g transform={`translate(${SHOULDER[0]} ${SHOULDER[1]})`}>
        <g
          data-arm=""
          className={waves ? 'transition-transform duration-300 ease-out group-hover:-rotate-12 group-focus-visible:-rotate-12' : undefined}
        >
          <path d={`M0 0 ${ELBOW[0]} ${ELBOW[1]}`} stroke={ink} strokeWidth="2.2" />
          <g transform={`translate(${ELBOW[0]} ${ELBOW[1]})`}>
            <g data-forearm="" className={waves ? 'group-hover:animate-wave group-focus-visible:animate-wave' : undefined}>
              <path d={`M0 0 ${HAND[0]} ${HAND[1]}`} stroke={ink} strokeWidth="2.2" />
              <circle cx={HAND[0]} cy={HAND[1]} r="2.1" fill={accent} />
            </g>
            <circle r="2.1" fill={accent} />
          </g>
        </g>
        <circle r="2.1" fill={accent} />
      </g>
    </svg>
  )
}

/** The mark with the wordmark beside it. */
export default function Logo({ size = 32, onDark = false }: { size?: number; onDark?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2">
      <LogoMark size={size} onDark={onDark} />
      <span className={`text-[1.2rem] font-bold tracking-tight ${onDark ? 'text-white' : 'text-ink'}`}>
        <span className={onDark ? 'text-brand-light' : 'text-brand'}>Arc</span>Trac
      </span>
    </span>
  )
}

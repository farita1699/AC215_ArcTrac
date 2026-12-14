const VIOLET = 'var(--color-brand)'
const CORAL = 'var(--color-coral)'

/** The ArcTrac mark (the figure raising an arm along an arc, as in ArcTrac.png)
 *  drawn as SVG so it stays sharp at small sizes: the figure in ink, the arc in
 *  violet, the three joints in coral. `onDark` draws it for a dark background:
 *  white figure, lighter violet arc. */
export function LogoMark({ size = 32, onDark = false }: { size?: number; onDark?: boolean }) {
  const ink = onDark ? '#ffffff' : 'var(--color-ink)'
  const accent = onDark ? 'var(--color-brand-light)' : VIOLET
  return (
    <svg viewBox="12 2 40 41" width={size} height={size} aria-hidden="true" fill="none" strokeLinecap="round" strokeLinejoin="round">
      <g stroke={ink} strokeWidth="2.2">
        <circle cx="26.1" cy="10.6" r="4.5" />
        <path d="M19.1 20.2H33.1M19.1 20.2 21.1 40.3H31.3L32.9 22M19.1 20.2 15.8 37.6" />
        <path d="M33.1 20.2 47.3 7.4" />
      </g>
      <path d="M36.7 31.3C41.6 29.6 45.4 24.3 44.4 17" stroke={accent} strokeWidth="2.2" />
      <path d="M42.5 13.3 46.3 15.9 42.3 17.2Z" fill={accent} stroke={accent} strokeWidth="1" />
      <g fill={CORAL}>
        <circle cx="33.1" cy="20.2" r="2.1" />
        <circle cx="40.2" cy="13.8" r="2.1" />
        <circle cx="47.3" cy="7.4" r="2.1" />
      </g>
    </svg>
  )
}

/** The mark with the wordmark beside it. */
export default function Logo({ size = 32, onDark = false }: { size?: number; onDark?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2">
      <LogoMark size={size} onDark={onDark} />
      <span className={`text-[1.3rem] font-extrabold tracking-[-0.03em] ${onDark ? 'text-white' : 'text-ink'}`}>
        <span className={onDark ? 'text-brand-light' : 'text-brand'}>Arc</span>Trac
      </span>
    </span>
  )
}

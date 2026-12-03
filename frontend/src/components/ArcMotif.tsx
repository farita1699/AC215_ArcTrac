/** Decoration for the navy surfaces: the rings and degree marks of a goniometer,
 *  centred on a corner, with one swept arc and its three joints as in the logo.
 *  Purely ornamental, so it is hidden from screen readers. `onLight` draws it in
 *  navy for a light background. */
export default function ArcMotif({ className = '', onLight = false }: { className?: string; onLight?: boolean }) {
  const line = onLight ? '#0f2a4a' : '#ffffff'
  const accent = onLight ? '#2a78d6' : '#8fc0ff'
  const cx = 0
  const cy = 400
  const point = (r: number, deg: number) => {
    const a = (deg * Math.PI) / 180
    return [cx + r * Math.cos(a), cy - r * Math.sin(a)] as const
  }
  const f = (v: number) => v.toFixed(1)
  const ring = (r: number, from: number, to: number) => {
    const [x0, y0] = point(r, from)
    const [x1, y1] = point(r, to)
    return `M${f(x0)} ${f(y0)}A${r} ${r} 0 0 0 ${f(x1)} ${f(y1)}`
  }
  const ticks = Array.from({ length: 19 }, (_, i) => i * 5)

  return (
    <svg viewBox="0 0 400 400" aria-hidden="true" className={className} fill="none" strokeLinecap="round">
      <g stroke={line} strokeOpacity={onLight ? 0.1 : 0.14} strokeWidth="1.5">
        {[150, 230, 310, 390].map((r) => (
          <path key={r} d={ring(r, 0, 90)} />
        ))}
        <path d={`M${f(point(60, 0)[0])} ${f(point(60, 0)[1])}L${f(point(390, 0)[0])} ${f(point(390, 0)[1])}`} />
        <path d={`M${f(point(60, 90)[0])} ${f(point(60, 90)[1])}L${f(point(390, 90)[0])} ${f(point(390, 90)[1])}`} />
      </g>
      <g stroke={line} strokeOpacity={onLight ? 0.22 : 0.3} strokeWidth="1.5">
        {ticks.map((deg) => {
          const [x0, y0] = point(310, deg)
          const [x1, y1] = point(deg % 15 === 0 ? 326 : 318, deg)
          return <path key={deg} d={`M${f(x0)} ${f(y0)}L${f(x1)} ${f(y1)}`} />
        })}
      </g>
      {/* the swept arc: from rest to the angle reached */}
      <path d={ring(230, 0, 62)} stroke={accent} strokeOpacity="0.9" strokeWidth="3" />
      <path
        d={`M${f(point(0, 0)[0])} ${f(point(0, 0)[1])}L${f(point(230, 62)[0])} ${f(point(230, 62)[1])}`}
        stroke={accent}
        strokeOpacity="0.55"
        strokeWidth="2"
        strokeDasharray="2 8"
      />
      <g fill={accent}>
        {[77, 153, 230].map((r) => (
          <circle key={r} cx={f(point(r, 62)[0])} cy={f(point(r, 62)[1])} r="5" />
        ))}
      </g>
    </svg>
  )
}

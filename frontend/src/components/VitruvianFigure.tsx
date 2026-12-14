import { useRef, type CSSProperties } from 'react'
import armLeft from '../assets/vitruvian-arm-left.webp'
import armRight from '../assets/vitruvian-arm-right.webp'
import body from '../assets/vitruvian-body.webp'
import { useScrollRaise } from './useScrollRaise'

/** The two arms, cut out of the drawing where Leonardo drew them level. Where
 *  each sits on the drawing and the shoulder it turns about, in percent: of the
 *  drawing for the place, of the arm's own picture for the shoulder. `turn` is
 *  the direction that raises it (1 clockwise). */
const ARMS = [
  { side: 'left', src: armLeft, width: 400, height: 97, left: 9.99, top: 28.467, share: 34.635, shoulder: '90.04% 48.8%', turn: 1 },
  { side: 'right', src: armRight, width: 414, height: 103, left: 55.629, top: 28.467, share: 35.852, shoulder: '10.04% 48.57%', turn: -1 },
] as const

/** The app's background: Leonardo da Vinci's Vitruvian Man (about 1490, Gallerie
 *  dell'Accademia, Venice), from a public-domain photograph of the sheet. Only
 *  the ink is kept, so the page colour shows through; the handwriting and both
 *  pairs of arms are taken out of the body, and the private area is blank. One
 *  pair of arms lies over it in three pictures in all, and turns about the
 *  shoulders (.vitruvian-arm in index.css). With `moving`, scrolling the page
 *  down lowers the arms and scrolling up raises them; without it they stay
 *  raised. Decoration only: hidden from screen readers. The caller places it
 *  with a positioned class (fixed or absolute) and gives it a height. */
export default function VitruvianFigure({ className = '', moving = false }: { className?: string; moving?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  useScrollRaise(ref, moving)
  return (
    <div ref={ref} aria-hidden="true" className={`aspect-[1155/1200] select-none ${className}`}>
      <img src={body} alt="" width={1155} height={1200} decoding="async" draggable={false} className="absolute inset-0 h-full w-full" />
      {ARMS.map((arm) => (
        <img
          key={arm.side}
          data-arm={arm.side}
          src={arm.src}
          alt=""
          width={arm.width}
          height={arm.height}
          decoding="async"
          draggable={false}
          className="vitruvian-arm absolute h-auto"
          style={{ left: `${arm.left}%`, top: `${arm.top}%`, width: `${arm.share}%`, transformOrigin: arm.shoulder, '--turn': arm.turn } as CSSProperties}
        />
      ))}
    </div>
  )
}

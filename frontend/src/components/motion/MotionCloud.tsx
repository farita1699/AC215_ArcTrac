import { useEffect, useRef } from 'react'
import type { Exercise, Side } from '../../api/types'
import { createEngine, type Engine } from './engine'
import { MOTION } from './pose'

const FIGURE: Record<Exercise, string> = { flexion: 'I', abduction: 'II', scaption: 'III', external_rotation: 'IV' }

/** The exercise done by a turning figure of points, drawn inside Leonardo's circle
 *  and square, with a degree scale at the moving joint: the light-blue dot is the
 *  angle reached, the ring the target and the red mark the limit. The arm that
 *  moves is the operated one (the right when it is not known). */
export default function MotionCloud({
  exercise,
  side,
  reached,
  target,
  limit,
  className = '',
}: {
  exercise: Exercise
  side?: Side | null
  reached?: number | null
  target?: number | null
  limit?: number | null
  className?: string
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const readout = useRef<HTMLSpanElement>(null)
  const engine = useRef<Engine | null>(null)
  const info = MOTION[exercise]
  const goal = target ?? info.target
  const sign = side === 'left' ? 1 : -1

  useEffect(() => {
    if (!canvas.current) return
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    let shown = ''
    // The angle changes every frame: it is written straight into the page, not
    // through React, which would draw the whole card again each time.
    const onAngle = (degrees: number) => {
      const text = String(Math.round(degrees))
      if (text !== shown && readout.current) readout.current.textContent = shown = text
    }
    engine.current = createEngine(canvas.current, { reducedMotion, onAngle })
    return () => {
      engine.current?.destroy()
      engine.current = null
    }
  }, [])

  useEffect(() => {
    engine.current?.set({ exercise, side: sign, target: goal, reached: reached ?? null, limit: limit ?? null })
  }, [exercise, sign, goal, reached, limit])

  const label =
    `${info.motion}, a turning figure of points` +
    `${reached != null ? `: reached ${Math.round(reached)}°` : ''}${target != null ? `, target ${target}°` : ''}${limit != null ? `, limit ${limit}°` : ''}`

  return (
    <figure className={`relative isolate m-0 overflow-hidden rounded-2xl bg-white ring-1 ring-line ${className}`}>
      <canvas ref={canvas} role="img" aria-label={label[0].toUpperCase() + label.slice(1)} className="absolute inset-0 h-full w-full" />
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 flex flex-col justify-between p-4 font-ui sm:p-5">
        <div key={exercise} className="hud-in flex items-start justify-between gap-3">
          <div>
            <div className="text-[0.62rem] font-semibold uppercase tracking-[0.24em] text-sand-strong">{info.name}</div>
            <div className="mt-1 text-[0.58rem] uppercase tracking-[0.2em] text-neutral-500">{info.plane}</div>
          </div>
          <div className="text-right text-[0.58rem] uppercase leading-relaxed tracking-[0.2em] text-neutral-500">
            <div>Target {goal}°</div>
            {limit != null && <div>Limit {limit}°</div>}
          </div>
        </div>
        <div className="flex items-end justify-between gap-3">
          <div>
            <div className="font-serif text-[2.2rem] leading-none tabular-nums text-ink">
              <span ref={readout}>0</span>
              <span className="text-neutral-400">°</span>
            </div>
            <div key={exercise} className="hud-in mt-2 text-[0.58rem] uppercase tracking-[0.2em] text-neutral-500">
              {info.measured}
            </div>
          </div>
          <div key={exercise} className="hud-in font-serif text-[0.85rem] italic text-neutral-500">
            Fig. {FIGURE[exercise]}
          </div>
        </div>
      </div>
    </figure>
  )
}

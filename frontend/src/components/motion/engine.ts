// Draws the point figure on a white canvas: it does the exercise while it turns, inside
// the circle and square of Leonardo's Vitruvian Man, with a protractor at the
// moving joint. When the exercise changes, every point leaves its place, swirls
// round the body and settles somewhere new, from the head down.
import type { Exercise } from '../../api/types'
import { HEIGHT, makeBody, NAVEL_Y, random, type SideSign } from './body'
import { MOTION, poseIndex, posture, repetitionAngle, scaleFor } from './pose'

export interface Scene {
  exercise: Exercise
  side: SideSign
  /** The angle each repetition goes up to. */
  target: number
  reached: number | null
  limit: number | null
}

export interface Engine {
  set(scene: Scene): void
  destroy(): void
}

const MORPH = 1.75 // seconds until the last point has settled
const SPIN = (2 * Math.PI) / 34 // a full turn every 34 s
const TILT = 0.13 // the camera looks down a little
const DEPTH = 5.5 // camera distance: a gentle perspective
// The figure fills about two thirds of the panel's height; Leonardo's circle may
// run off its sides, the square always fits.
const FILL = 0.66
// Shading, as in a drawing: more ink where the skin turns from the light and at the
// edges of a form, less where it faces the light, little for skin seen through the body.
const INK_LEVELS = 10
const MOST_INK = 0.62
const LIGHT = (() => {
  const l = [-0.45, 0.65, 0.6] // from the upper left, in front
  const n = Math.hypot(...l)
  return l.map((v) => v / n)
})()
const smoothStep = (a: number, b: number, x: number) => {
  const t = x <= a ? 0 : x >= b ? 1 : (x - a) / (b - a)
  return t * t * (3 - 2 * t)
}

// Ink on white paper, in the app's colours (index.css): umber points, the colour of
// the frame; lapis blue for the arm that moves; bronze (the sand family's strong
// tone) for Leonardo's drawing; red chalk for the limit.
const INK = '43,36,32'
const BLUE = '44,90,156'
const BRONZE = '122,90,30'
const RED = '207,74,63'

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2)
const clamp01 = (t: number) => (t < 0 ? 0 : t > 1 ? 1 : t)

export function createEngine(canvas: HTMLCanvasElement, { reducedMotion, onAngle }: { reducedMotion: boolean; onAngle: (degrees: number) => void }): Engine | null {
  const context = canvas.getContext('2d')
  if (!context) return null
  const ctx: CanvasRenderingContext2D = context

  const body = makeBody()
  const N = body.count
  const rand = random(23)
  const posed = new Float32Array(N * 3) // every point of the figure, in this frame's pose
  const posedNormal = new Float32Array(N * 3) // and which way its skin faces
  const world = new Float32Array(N * 3) // every particle, where it is drawn
  const from = new Float32Array(N * 3)
  const ctrl = new Float32Array(N * 3)
  const delay = new Float32Array(N)
  const dur = new Float32Array(N)
  const perm = new Int32Array(N).map((_, i) => i) // the figure point each particle is heading for
  // Points to draw, grouped by how much ink and whether they are on the moving arm: x, y, size.
  const bucket = Array.from({ length: INK_LEVELS * 2 }, () => new Float32Array(N * 3))
  const filled = new Int32Array(INK_LEVELS * 2)

  let scene: Scene | null = null
  let morphAt = -Infinity
  let yaw = -0.55
  let last = 0
  let W = 0
  let H = 0
  let dpr = 1
  let f = 0
  let cx = 0
  let cy = 0
  let pointSize = 1
  let overlay: HTMLCanvasElement | null = null
  let raf = 0
  let onScreen = true
  let destroyed = false

  // ---- projection --------------------------------------------------------------
  let cosY = 1
  let sinY = 0
  const cosT = Math.cos(TILT)
  const sinT = Math.sin(TILT)
  const out: [number, number, number] = [0, 0, 0]
  /** Screen x, y (device pixels) and nearness of a point of the figure. */
  const project = (x: number, y: number, z: number, turn = true) => {
    const c = turn ? cosY : 1
    const s = turn ? sinY : 0
    const x1 = x * c + z * s
    const z1 = -x * s + z * c
    const y1 = y - NAVEL_Y
    const y2 = y1 * cosT - z1 * sinT
    const z2 = y1 * sinT + z1 * cosT
    const d = DEPTH - z2
    out[0] = cx + (f * x1) / d
    out[1] = cy - (f * y2) / d
    out[2] = z2
    return out
  }
  const nearness = (z: number) => clamp01((z + 0.4) / 0.85)

  // ---- the drawing that does not move: circle, square, their marks ---------------
  function drawOverlay() {
    const o = document.createElement('canvas')
    o.width = W
    o.height = H
    const g = o.getContext('2d')
    if (!g) return
    const line = (alpha: number, width = 0.8) => {
      g.strokeStyle = `rgba(${BRONZE},${alpha})`
      g.lineWidth = width * dpr
    }
    const [ox, oy] = project(0, NAVEL_Y, 0, false)
    const r = (f * NAVEL_Y) / DEPTH // the circle reaches the soles of the feet

    // The circle, with a degree scale round it: every 5°, longer every 30°.
    line(0.3)
    g.beginPath()
    g.arc(ox, oy, r, 0, Math.PI * 2)
    g.stroke()
    for (let deg = 0; deg < 360; deg += 5) {
      const a = (deg * Math.PI) / 180
      const long = deg % 30 === 0
      line(long ? 0.42 : 0.2, long ? 0.9 : 0.7)
      const r2 = r + (long ? 7 : 3.5) * dpr
      g.beginPath()
      g.moveTo(ox + Math.cos(a) * r, oy + Math.sin(a) * r)
      g.lineTo(ox + Math.cos(a) * r2, oy + Math.sin(a) * r2)
      g.stroke()
    }

    // The square: as wide as the figure is tall, from the soles to the crown.
    const corners = [
      [-HEIGHT / 2, 0],
      [HEIGHT / 2, 0],
      [HEIGHT / 2, HEIGHT],
      [-HEIGHT / 2, HEIGHT],
    ].map(([x, y]) => [...project(x, y, 0, false)] as number[])
    line(0.22)
    g.beginPath()
    corners.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)))
    g.closePath()
    g.stroke()
    // Registration marks past each corner, as on a technical drawing.
    line(0.45)
    const m = 9 * dpr
    corners.forEach(([x, y], i) => {
      const sx = i === 0 || i === 3 ? -1 : 1
      const sy = i < 2 ? 1 : -1
      g.beginPath()
      g.moveTo(x + sx * 2 * dpr, y)
      g.lineTo(x + sx * m, y)
      g.moveTo(x, y + sy * 2 * dpr)
      g.lineTo(x, y + sy * m)
      g.stroke()
    })
    // The canon of eight heads, marked up the side of the square.
    for (let k = 1; k < 8; k++) {
      const [x, y] = project(-HEIGHT / 2, (HEIGHT * k) / 8, 0, false)
      line(k === 4 ? 0.5 : 0.32)
      g.beginPath()
      g.moveTo(x, y)
      g.lineTo(x + (k === 4 ? 9 : 5) * dpr, y)
      g.stroke()
    }
    // The navel, centre of the circle.
    line(0.5)
    const c = 4 * dpr
    g.beginPath()
    g.moveTo(ox - c, oy)
    g.lineTo(ox + c, oy)
    g.moveTo(ox, oy - c)
    g.lineTo(ox, oy + c)
    g.stroke()
    overlay = o
  }

  function resize() {
    const rect = canvas.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    dpr = Math.min(2, window.devicePixelRatio || 1)
    W = Math.round(rect.width * dpr)
    H = Math.round(rect.height * dpr)
    canvas.width = W
    canvas.height = H
    f = Math.min((H * FILL) / HEIGHT, (W * 0.94) / HEIGHT) * DEPTH
    cx = W / 2
    cy = H * 0.49
    pointSize = Math.min(1.15, Math.max(0.8, Math.min(rect.width, rect.height) / 420)) * dpr
    drawOverlay()
    draw(performance.now())
  }

  // ---- changing exercise ---------------------------------------------------------
  function poseInto(target: Float32Array, exercise: Exercise, degrees: number, side: SideSign, seconds: number) {
    const poses = posture(exercise, degrees, side, seconds)
    const { rest, normal, bone, level } = body
    for (let i = 0; i < N; i++) {
      const b = bone[i]
      const o = i * 3
      if (b === 0) {
        target[o] = rest[o]
        target[o + 1] = rest[o + 1]
        target[o + 2] = rest[o + 2]
        posedNormal[o] = normal[o]
        posedNormal[o + 1] = normal[o + 1]
        posedNormal[o + 2] = normal[o + 2]
        continue
      }
      const { R, from: p0, to: p1 } = poses[poseIndex(b, level[i])]
      const x = rest[o] - p0[0]
      const y = rest[o + 1] - p0[1]
      const z = rest[o + 2] - p0[2]
      target[o] = p1[0] + R[0] * x + R[1] * y + R[2] * z
      target[o + 1] = p1[1] + R[3] * x + R[4] * y + R[5] * z
      target[o + 2] = p1[2] + R[6] * x + R[7] * y + R[8] * z
      const nx = normal[o]
      const ny = normal[o + 1]
      const nz = normal[o + 2]
      posedNormal[o] = R[0] * nx + R[1] * ny + R[2] * nz
      posedNormal[o + 1] = R[3] * nx + R[4] * ny + R[5] * nz
      posedNormal[o + 2] = R[6] * nx + R[7] * ny + R[8] * nz
    }
  }

  function startMorph(now: number, scatter: boolean) {
    if (!scene) return
    for (let j = 0; j < N; j++) {
      const o = j * 3
      if (scatter) {
        // The first time, the points gather from a loose cloud round the figure.
        let x, y, z
        do {
          x = rand() * 2 - 1
          y = rand() * 2 - 1
          z = rand() * 2 - 1
        } while (x * x + y * y + z * z > 1)
        from[o] = x * 1.1
        from[o + 1] = NAVEL_Y + y * 1.1
        from[o + 2] = z * 1.1
      } else {
        from[o] = world[o]
        from[o + 1] = world[o + 1]
        from[o + 2] = world[o + 2]
      }
    }
    for (let i = N - 1; i > 0; i--) {
      const k = Math.floor(rand() * (i + 1))
      const t = perm[i]
      perm[i] = perm[k]
      perm[k] = t
    }
    poseInto(posed, scene.exercise, 0, scene.side, now)
    for (let j = 0; j < N; j++) {
      const o = j * 3
      const t = perm[j] * 3
      const mx = (from[o] + posed[t]) / 2
      const my = (from[o + 1] + posed[t + 1]) / 2
      const mz = (from[o + 2] + posed[t + 2]) / 2
      // Bend each path round the body's axis, the way the figure turns: a swirl.
      const len = Math.hypot(mx, mz)
      const tx = len > 0.02 ? -mz / len : 1
      const tz = len > 0.02 ? mx / len : 0
      const swirl = 0.42 + 0.5 * rand()
      ctrl[o] = mx + tx * swirl + (rand() - 0.5) * 0.24
      ctrl[o + 1] = my + (rand() - 0.5) * 0.4
      ctrl[o + 2] = mz + tz * swirl + (rand() - 0.5) * 0.24
      delay[j] = 0.36 * (1 - posed[t + 1] / HEIGHT) + 0.16 * rand() // the head settles first
      dur[j] = 0.8 + 0.42 * rand()
    }
    morphAt = now
  }

  // ---- one frame -----------------------------------------------------------------
  function draw(ms: number) {
    if (!scene || !W || !overlay) return
    const now = ms / 1000
    const dt = last ? Math.min(0.05, Math.max(0, now - last)) : 0
    last = now
    const since = now - morphAt
    const p = clamp01(since / MORPH)
    const morphing = p < 1
    const angle = reducedMotion ? scene.target : morphing ? 0 : repetitionAngle(since - MORPH, scene.target)
    if (!reducedMotion) yaw += dt * SPIN * (1 + (morphing ? 3.4 * Math.sin(Math.PI * p) ** 2 : 0))
    cosY = Math.cos(yaw)
    sinY = Math.sin(yaw)

    poseInto(posed, scene.exercise, angle, scene.side, now)
    for (let j = 0; j < N; j++) {
      const o = j * 3
      const t = perm[j] * 3
      if (!morphing) {
        world[o] = posed[t]
        world[o + 1] = posed[t + 1]
        world[o + 2] = posed[t + 2]
        continue
      }
      const e = easeInOut(clamp01((since - delay[j]) / dur[j]))
      const a = (1 - e) * (1 - e)
      const b = 2 * (1 - e) * e
      const c = e * e
      world[o] = a * from[o] + b * ctrl[o] + c * posed[t]
      world[o + 1] = a * from[o + 1] + b * ctrl[o + 1] + c * posed[t + 1]
      world[o + 2] = a * from[o + 2] + b * ctrl[o + 2] + c * posed[t + 2]
    }

    ctx.globalCompositeOperation = 'source-over'
    ctx.globalAlpha = 1
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, W, H)
    ctx.drawImage(overlay, 0, 0)
    drawFloor()

    // Points: shaded by the way their skin faces, nearer ones a little larger.
    filled.fill(0)
    const side = scene.side
    for (let j = 0; j < N; j++) {
      const o = j * 3
      const t = perm[j] * 3
      project(world[o], world[o + 1], world[o + 2]) // into `out`, no array per point
      // The skin's direction as the camera sees it.
      const nx = posedNormal[t]
      const ny = posedNormal[t + 1]
      const nz = posedNormal[t + 2]
      const n1x = nx * cosY + nz * sinY
      const n1z = -nx * sinY + nz * cosY
      const n2y = ny * cosT - n1z * sinT
      const n2z = ny * sinT + n1z * cosT
      const lit = Math.max(0, n1x * LIGHT[0] + n2y * LIGHT[1] + n2z * LIGHT[2])
      const edge = 1 - Math.abs(n2z)
      const near = nearness(out[2])
      const ink = Math.min(1, 0.2 + 0.5 * (1 - lit) + 0.55 * edge * edge) * (0.22 + 0.78 * smoothStep(-0.25, 0.2, n2z)) * (0.72 + 0.28 * near)
      const moving = body.arm[perm[j]] === side ? 1 : 0 // the moving arm, in blue
      const k = Math.min(INK_LEVELS - 1, Math.floor(ink * INK_LEVELS)) * 2 + moving
      const n = filled[k]
      const b = bucket[k]
      b[n] = out[0]
      b[n + 1] = out[1]
      b[n + 2] = pointSize * (0.75 + 0.4 * near) * (moving ? 1.25 : 1)
      filled[k] = n + 3
    }
    // The body first, then the moving arm over it, darker, so it stands out.
    for (let arm = 0; arm < 2; arm++) {
      for (let level = 0; level < INK_LEVELS; level++) {
        const k = level * 2 + arm
        const b = bucket[k]
        const n = filled[k]
        if (!n) continue
        ctx.fillStyle = arm ? `rgba(${BLUE},${0.38 + (0.6 * (level + 0.5)) / INK_LEVELS})` : `rgba(${INK},${(MOST_INK * (level + 0.5)) / INK_LEVELS})`
        ctx.beginPath()
        for (let i = 0; i < n; i += 3) ctx.rect(b[i] - b[i + 2] / 2, b[i + 1] - b[i + 2] / 2, b[i + 2], b[i + 2])
        ctx.fill()
      }
    }
    // The protractor fades out while the points are on the move.
    const shown = morphing ? (p < 0.15 ? 1 - p / 0.15 : p > 0.8 ? (p - 0.8) / 0.2 : 0) : 1
    if (shown > 0.01) drawScale(angle, shown)
    onAngle(angle)
  }

  /** A ring of points on the floor, turning with the figure, and the axis it turns on. */
  function drawFloor() {
    const g = ctx
    g.setLineDash([2 * dpr, 4 * dpr])
    g.strokeStyle = `rgba(${BRONZE},0.16)`
    g.lineWidth = 0.8 * dpr
    const [ax, ay] = project(0, 0, 0)
    const [, top] = project(0, HEIGHT + 0.18, 0)
    g.beginPath()
    g.moveTo(ax, ay)
    g.lineTo(ax, top)
    g.stroke()
    g.setLineDash([])
    for (const [radius, count, alpha] of [
      [0.6, 120, 0.5],
      [0.34, 60, 0.28],
    ]) {
      for (let i = 0; i < count; i++) {
        const a = (i / count) * Math.PI * 2
        const [x, y, z] = project(Math.sin(a) * radius, 0, Math.cos(a) * radius)
        g.fillStyle = `rgba(${BRONZE},${alpha * (0.35 + 0.65 * nearness(z))})`
        g.fillRect(x - 0.6 * dpr, y - 0.6 * dpr, 1.2 * dpr, 1.2 * dpr)
      }
    }
    // Four ticks on the outer ring; the one the figure faces is longer.
    for (let q = 0; q < 4; q++) {
      const a = (q * Math.PI) / 2
      const [x1, y1, z] = project(Math.sin(a) * 0.62, 0, Math.cos(a) * 0.62)
      const [x2, y2] = project(Math.sin(a) * (q ? 0.68 : 0.74), 0, Math.cos(a) * (q ? 0.68 : 0.74))
      g.strokeStyle = `rgba(${BRONZE},${0.2 + 0.35 * nearness(z)})`
      g.lineWidth = dpr
      g.beginPath()
      g.moveTo(x1, y1)
      g.lineTo(x2, y2)
      g.stroke()
    }
  }

  /** The degree scale round the moving joint, in the plane of the movement. */
  function drawScale(angle: number, shown: number) {
    if (!scene) return
    const g = ctx
    const info = MOTION[scene.exercise]
    const s = scaleFor(scene.exercise, angle, scene.side)
    const at = (deg: number, k = 1): [number, number, number] => {
      const a = (deg * Math.PI) / 180
      const r = s.radius * k
      const c = Math.cos(a) * r
      const n = Math.sin(a) * r
      return [...project(s.centre[0] + s.zero[0] * c + s.quarter[0] * n, s.centre[1] + s.zero[1] * c + s.quarter[1] * n, s.centre[2] + s.zero[2] * c + s.quarter[2] * n)]
    }
    const fade = (z: number) => shown * (0.35 + 0.65 * nearness(z))

    // The track, a dot every 2°, lit up to the angle the arm is at now.
    for (let deg = 0; deg <= info.max; deg += 2) {
      const [x, y, z] = at(deg)
      const lit = deg <= angle
      g.fillStyle = lit ? `rgba(${BLUE},${0.95 * fade(z)})` : `rgba(${INK},${0.22 * fade(z)})`
      const size = (lit ? 1.7 : 1.2) * dpr
      g.fillRect(x - size / 2, y - size / 2, size, size)
    }
    // Ticks, and the degrees at the ends and the middle.
    const every = info.max === 90 ? 15 : 30
    g.font = `600 ${8.5 * dpr}px "Figtree Variable", system-ui, sans-serif`
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    for (let deg = 0; deg <= info.max; deg += every) {
      const [x1, y1, z] = at(deg, 1.03)
      const [x2, y2] = at(deg, 1.09)
      g.strokeStyle = `rgba(${BRONZE},${0.55 * fade(z)})`
      g.lineWidth = 0.9 * dpr
      g.beginPath()
      g.moveTo(x1, y1)
      g.lineTo(x2, y2)
      g.stroke()
      if (deg === 0 || deg === info.max || deg === info.max / 2) {
        const [ax, ly] = at(deg, 1.14)
        const lx = Math.min(W - 14 * dpr, Math.max(14 * dpr, ax)) // kept inside the panel
        g.fillStyle = `rgba(${BRONZE},${0.8 * fade(z)})`
        g.fillText(`${deg}°`, lx, ly)
      }
    }
    // The arm's line, from the joint to the scale.
    const [jx, jy] = project(s.centre[0], s.centre[1], s.centre[2])
    const [px, py, pz] = at(Math.min(angle, info.max), 0.98)
    g.strokeStyle = `rgba(${BLUE},${0.45 * fade(pz)})`
    g.lineWidth = 0.8 * dpr
    g.beginPath()
    g.moveTo(jx, jy)
    g.lineTo(px, py)
    g.stroke()
    // Target: a ring. Limit: a red mark across the scale. Reached: a blue dot (as in the key below).
    const inScale = (deg: number | null): deg is number => deg != null && deg >= 0 && deg <= info.max
    if (inScale(scene.target)) {
      const [x, y, z] = at(scene.target)
      g.strokeStyle = `rgba(${INK},${0.9 * fade(z)})`
      g.lineWidth = 1.3 * dpr
      g.beginPath()
      g.arc(x, y, 3.4 * dpr, 0, Math.PI * 2)
      g.stroke()
    }
    if (inScale(scene.limit)) {
      const [x1, y1, z] = at(scene.limit, 0.93)
      const [x2, y2] = at(scene.limit, 1.08)
      g.strokeStyle = `rgba(${RED},${fade(z)})`
      g.lineWidth = 1.6 * dpr
      g.beginPath()
      g.moveTo(x1, y1)
      g.lineTo(x2, y2)
      g.stroke()
    }
    if (inScale(scene.reached)) {
      const [x, y, z] = at(scene.reached)
      g.fillStyle = `rgba(${BLUE},${fade(z)})`
      g.beginPath()
      g.arc(x, y, 2.3 * dpr, 0, Math.PI * 2)
      g.fill()
      g.strokeStyle = `rgba(${BLUE},${0.35 * fade(z)})`
      g.beginPath()
      g.arc(x, y, 5 * dpr, 0, Math.PI * 2)
      g.stroke()
    }
  }

  // ---- running -------------------------------------------------------------------
  const tick = (ms: number) => {
    raf = 0
    draw(ms)
    schedule()
  }
  function schedule() {
    if (!raf && !destroyed && !reducedMotion && onScreen && !document.hidden && scene) raf = requestAnimationFrame(tick)
  }
  const sizeWatch = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null
  sizeWatch?.observe(canvas)
  const screenWatch =
    typeof IntersectionObserver !== 'undefined'
      ? new IntersectionObserver(([entry]) => {
          onScreen = entry.isIntersecting
          last = 0
          schedule()
        })
      : null
  screenWatch?.observe(canvas)
  const onVisibility = () => {
    last = 0
    schedule()
  }
  document.addEventListener('visibilitychange', onVisibility)
  resize()

  return {
    set(next) {
      const changed = !scene || scene.exercise !== next.exercise || scene.side !== next.side
      const first = !scene
      scene = next
      if (changed && !reducedMotion) startMorph(performance.now() / 1000, first)
      if (reducedMotion) draw(performance.now())
      schedule()
    },
    destroy() {
      destroyed = true
      if (raf) cancelAnimationFrame(raf)
      sizeWatch?.disconnect()
      screenWatch?.disconnect()
      document.removeEventListener('visibilitychange', onVisibility)
    },
  }
}


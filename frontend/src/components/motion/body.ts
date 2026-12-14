// A standing person as a cloud of points on the skin. The body is modelled like a
// sculptor's maquette: the main masses of bone and muscle (collarbones, shoulders,
// upper arm, kneecaps, calves, ankle bones...) as ellipsoids and tapered limbs,
// melted softly into one smooth surface. It is deliberately neither male nor female: a flat chest, middling
// shoulders and hips, a smooth mannequin pelvis, no hair. Points are spread evenly
// over the outer surface only, so nothing inside shows through, and each keeps the
// direction its patch of skin faces, for shading.
//
// Units are metres: y is up from the floor, the figure faces +z, its right side is
// at -x. The arms are modelled slightly away from the body (an "A" pose); every
// point says which bone it moves with, and how much (skin near a joint follows it
// part of the way).

export type Vec3 = [number, number, number]

/** The parts that move on their own. The figure's right side is -1, its left +1. */
export const BONE = { body: 0, rightUpperArm: 1, rightForearm: 2, rightHand: 3, leftUpperArm: 4, leftForearm: 5, leftHand: 6 } as const
export const BONE_COUNT = 7
/** How finely a point near a joint shares in its movement: 0 (not at all) to LEVELS (fully). */
export const LEVELS = 8
export type SideSign = -1 | 1

/** The first bone of an arm: upper arm, then forearm, then hand. */
export const armBone = (side: SideSign) => (side < 0 ? BONE.rightUpperArm : BONE.leftUpperArm)

export const HEIGHT = 1.75
export const NAVEL_Y = 1.05 // 0.6 of the height, the centre of the Vitruvian circle
/** The angle the arms are modelled at, out from hanging straight down. */
export const A_POSE = 8
const UPPER_ARM = 0.29
const FOREARM = 0.25

/** The joints as modelled, and the direction the arm points from the shoulder. */
export const shoulder = (side: SideSign): Vec3 => [side * 0.19, 1.425, 0]
export const armAxis = (side: SideSign): Vec3 => [side * Math.sin((A_POSE * Math.PI) / 180), -Math.cos((A_POSE * Math.PI) / 180), 0]
/** Across the arm, pointing away from the body. */
const armOut = (side: SideSign): Vec3 => [side * Math.cos((A_POSE * Math.PI) / 180), Math.sin((A_POSE * Math.PI) / 180), 0]
const along = (side: SideSign, length: number): Vec3 => add(shoulder(side), scale(armAxis(side), length))
export const elbow = (side: SideSign) => along(side, UPPER_ARM)
export const wrist = (side: SideSign) => along(side, UPPER_ARM + FOREARM)
export const fingertip = (side: SideSign) => along(side, UPPER_ARM + FOREARM + 0.18)

export interface Body {
  count: number
  /** x, y, z of every point, as modelled. */
  rest: Float32Array
  /** The outward direction of the skin at each point (unit length). */
  normal: Float32Array
  bone: Uint8Array
  /** How much of its bone's movement the point follows, 0 to LEVELS. */
  level: Uint8Array
  /** -1 or 1 for a point of that arm's skin, 0 elsewhere. */
  arm: Int8Array
}

/** A small seeded generator, so the figure is the same on every visit. */
export function random(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}
function scale(a: Vec3, k: number): Vec3 {
  return [a[0] * k, a[1] * k, a[2] * k]
}
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const unit = (a: Vec3): Vec3 => scale(a, 1 / (Math.hypot(a[0], a[1], a[2]) || 1))
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

// ---- the shapes the body is made of -------------------------------------------------

type Tag = 'trunk' | 'head' | 'leg' | 'deltoid' | 'upper' | 'fore' | 'hand'
type Shape = { kind: 'ellipsoid'; c: Vec3; r: Vec3 } | { kind: 'limb'; a: Vec3; b: Vec3; r1: number; r2: number }
interface Part {
  shape: Shape
  tag: Tag
  side: SideSign | 0
  /** A sphere round the shape, to skip it quickly when a point is far away. */
  centre: Vec3
  reach: number
}

/** Signed distance to an ellipsoid (a close approximation). */
function ellipsoidDistance(p: Vec3, c: Vec3, r: Vec3) {
  const x = (p[0] - c[0]) / r[0]
  const y = (p[1] - c[1]) / r[1]
  const z = (p[2] - c[2]) / r[2]
  const k0 = Math.hypot(x, y, z)
  const k1 = Math.hypot(x / r[0], y / r[1], z / r[2])
  return k1 === 0 ? -Math.min(...r) : (k0 * (k0 - 1)) / k1
}

/** Signed distance to a limb: a cone with rounded ends, radius r1 at a and r2 at b. */
function limbDistance(p: Vec3, a: Vec3, b: Vec3, r1: number, r2: number) {
  const ba = sub(b, a)
  const l2 = dot(ba, ba)
  const rr = r1 - r2
  const a2 = l2 - rr * rr
  const il2 = 1 / l2
  const pa = sub(p, a)
  const y = dot(pa, ba)
  const z = y - l2
  const q = sub(scale(pa, l2), scale(ba, y))
  const x2 = dot(q, q)
  const y2 = y * y * l2
  const z2 = z * z * l2
  const k = Math.sign(rr) * rr * rr * x2
  if (Math.sign(z) * a2 * z2 > k) return Math.sqrt(x2 + z2) * il2 - r2
  if (Math.sign(y) * a2 * y2 < k) return Math.sqrt(x2 + y2) * il2 - r1
  return (Math.sqrt(x2 * a2 * il2) + y * rr) * il2 - r1
}

const distance = (s: Shape, p: Vec3) => (s.kind === 'ellipsoid' ? ellipsoidDistance(p, s.c, s.r) : limbDistance(p, s.a, s.b, s.r1, s.r2))

/** Union that melts shapes together where they meet, over about `k` metres. */
function smoothMin(a: number, b: number, k: number) {
  const h = Math.max(k - Math.abs(a - b), 0) / k
  return Math.min(a, b) - h * h * k * 0.25
}

function figureParts(): Part[] {
  const parts: Part[] = []
  const ell = (tag: Tag, side: SideSign | 0, c: Vec3, r: Vec3) =>
    parts.push({ shape: { kind: 'ellipsoid', c, r }, tag, side, centre: c, reach: Math.max(...r) })
  const limb = (tag: Tag, side: SideSign | 0, a: Vec3, r1: number, b: Vec3, r2: number) =>
    parts.push({ shape: { kind: 'limb', a, b, r1, r2 }, tag, side, centre: scale(add(a, b), 0.5), reach: Math.hypot(...sub(b, a)) / 2 + Math.max(r1, r2) })

  // Head: cranium, the plane of the face, brow, jaw and chin, nose. No hair.
  ell('head', 0, [0, 1.668, -0.008], [0.074, 0.088, 0.093])
  ell('head', 0, [0, 1.648, 0.034], [0.064, 0.074, 0.06])
  ell('head', 0, [0, 1.668, 0.074], [0.056, 0.013, 0.02])
  ell('head', 0, [0, 1.586, 0.03], [0.053, 0.044, 0.058])
  ell('head', 0, [0, 1.556, 0.07], [0.021, 0.019, 0.017])
  limb('head', 0, [0, 1.655, 0.09], 0.007, [0, 1.622, 0.106], 0.012)
  ell('head', 0, [0, 1.619, 0.104], [0.014, 0.011, 0.011])
  // Neck, and the trunk: ribcage, abdomen, lower back, pelvis.
  limb('trunk', 0, [0, 1.44, -0.012], 0.052, [0, 1.56, -0.004], 0.044)
  ell('trunk', 0, [0, 1.27, -0.01], [0.15, 0.17, 0.098])
  ell('trunk', 0, [0, 1.08, 0.01], [0.13, 0.14, 0.088])
  ell('trunk', 0, [0, 1.08, -0.045], [0.1, 0.12, 0.05])
  ell('trunk', 0, [0, 0.945, -0.004], [0.145, 0.115, 0.1])
  ell('trunk', 0, [0, 1.0, -0.002], [0.136, 0.09, 0.094]) // fills the crease between waist and hips

  for (const side of [-1, 1] as SideSign[]) {
    const x = (v: number) => side * v
    // Head and neck, each side: cheekbone, ear, a soft line from behind the ear to
    // the top of the breastbone, and the slope of the trapezius to the shoulder.
    ell('head', 0, [x(0.045), 1.627, 0.056], [0.03, 0.021, 0.03])
    ell('head', 0, [x(0.076), 1.636, -0.006], [0.012, 0.029, 0.019])
    limb('trunk', 0, [x(0.055), 1.6, -0.012], 0.011, [x(0.013), 1.452, 0.044], 0.01)
    limb('trunk', 0, [x(0.03), 1.53, -0.036], 0.028, [x(0.165), 1.442, -0.018], 0.028)
    // Collarbone, a flat chest (no breasts), the waist, a hint of the back's width,
    // and a flat seat.
    limb('trunk', 0, [x(0.016), 1.455, 0.044], 0.01, [x(0.172), 1.446, 0.01], 0.01)
    ell('trunk', 0, [x(0.064), 1.316, 0.042], [0.072, 0.05, 0.038])
    ell('trunk', 0, [x(0.104), 1.1, 0.002], [0.04, 0.09, 0.07])
    ell('trunk', 0, [x(0.108), 1.24, -0.03], [0.045, 0.12, 0.06])
    ell('trunk', 0, [x(0.068), 0.9, -0.038], [0.075, 0.085, 0.068])

    // Arm, modelled a little away from the body: shoulder, a soft upper arm, the
    // elbow, a tapering forearm, the wrist.
    const sh = shoulder(side)
    const ax = armAxis(side)
    const out = armOut(side)
    const at = (t: number, o = 0, f = 0): Vec3 => add(add(sh, scale(ax, t)), add(scale(out, o), [0, 0, f]))
    ell('deltoid', side, at(0.045, 0.018), [0.055, 0.075, 0.058])
    limb('upper', side, at(0.03), 0.045, at(UPPER_ARM), 0.033)
    ell('upper', side, at(0.16, 0, 0.012), [0.032, 0.07, 0.03])
    ell('upper', side, at(0.14, 0, -0.016), [0.034, 0.085, 0.028])
    ell('upper', side, at(UPPER_ARM, 0, -0.008), [0.034, 0.03, 0.034])
    limb('fore', side, at(UPPER_ARM), 0.033, at(UPPER_ARM + FOREARM), 0.021)
    ell('fore', side, at(UPPER_ARM + 0.07, -0.004, 0.008), [0.032, 0.08, 0.028])
    ell('fore', side, at(UPPER_ARM + FOREARM + 0.005), [0.02, 0.02, 0.028])
    // Hand, palm toward the thigh: the palm, the four fingers together, the thumb in front.
    const h0 = UPPER_ARM + FOREARM
    ell('hand', side, at(h0 + 0.055, 0, 0.004), [0.016, 0.05, 0.04])
    ell('hand', side, at(h0 + 0.13, 0.002, 0.002), [0.012, 0.052, 0.033])
    limb('hand', side, at(h0 + 0.03, -0.006, 0.034), 0.012, at(h0 + 0.09, -0.012, 0.05), 0.009)

    // Leg: the thigh, front, back and inside; knee and kneecap; shin and calf; the
    // ankle bones; heel, arch and toes.
    limb('leg', 0, [x(0.085), 0.9, 0], 0.08, [x(0.092), 0.5, 0.008], 0.046)
    ell('leg', 0, [x(0.095), 0.7, 0.02], [0.065, 0.16, 0.06])
    ell('leg', 0, [x(0.09), 0.7, -0.03], [0.055, 0.15, 0.04])
    ell('leg', 0, [x(0.048), 0.8, 0], [0.038, 0.09, 0.052])
    ell('leg', 0, [x(0.093), 0.49, 0.012], [0.045, 0.05, 0.047])
    ell('leg', 0, [x(0.093), 0.497, 0.05], [0.02, 0.026, 0.01])
    limb('leg', 0, [x(0.093), 0.49, 0.01], 0.044, [x(0.098), 0.085, -0.01], 0.028)
    ell('leg', 0, [x(0.097), 0.37, -0.03], [0.045, 0.11, 0.042])
    ell('leg', 0, [x(0.098), 0.085, -0.01], [0.031, 0.034, 0.034])
    ell('leg', 0, [x(0.08), 0.087, -0.008], [0.011, 0.013, 0.011])
    ell('leg', 0, [x(0.117), 0.077, -0.012], [0.011, 0.013, 0.011])
    ell('leg', 0, [x(0.1), 0.04, -0.035], [0.034, 0.04, 0.042])
    ell('leg', 0, [x(0.1), 0.04, 0.04], [0.04, 0.032, 0.08])
    ell('leg', 0, [x(0.103), 0.022, 0.122], [0.045, 0.02, 0.05])
  }
  return parts
}

// ---- spreading points over the surface ----------------------------------------------

/** About how much skin a shape has, in square metres. */
function area(s: Shape) {
  if (s.kind === 'limb') return Math.PI * (s.r1 + s.r2) * Math.hypot(...sub(s.b, s.a)) + 2 * Math.PI * (s.r1 * s.r1 + s.r2 * s.r2)
  const [a, b, c] = s.r
  const p = 1.6075
  return 4 * Math.PI * (((a * b) ** p + (a * c) ** p + (b * c) ** p) / 3) ** (1 / p)
}

/** An even spread of (u, v) in the unit square (the R2 sequence), so no clumps. */
const spread = (n: number): [number, number] => [(0.5 + 0.7548776662 * n) % 1, (0.5 + 0.569840291 * n) % 1]
const onSphere = (u: number, v: number): Vec3 => {
  const z = 1 - 2 * u
  const r = Math.sqrt(Math.max(0, 1 - z * z))
  return [r * Math.cos(2 * Math.PI * v), r * Math.sin(2 * Math.PI * v), z]
}

/** Candidate points on one shape's own surface, `count` of them on average. */
function candidates(s: Shape, count: number, rand: () => number): Vec3[] {
  const out: Vec3[] = []
  const offset = Math.floor(rand() * 10000)
  if (s.kind === 'ellipsoid') {
    const [a, b, c] = s.r
    const most = Math.max(b * c, a * c, a * b)
    for (let n = 0; out.length < count && n < count * 3; n++) {
      const d = onSphere(...spread(n + offset))
      // Stretching a sphere into an ellipsoid thins the points where it stretches most: even that out.
      if (rand() * most > Math.hypot(b * c * d[0], a * c * d[1], a * b * d[2])) continue
      out.push([s.c[0] + a * d[0], s.c[1] + b * d[1], s.c[2] + c * d[2]])
    }
    return out
  }
  const w = sub(s.b, s.a)
  const length = Math.hypot(...w)
  const axis = unit(w)
  const u = unit(cross(axis, Math.abs(axis[1]) > 0.9 ? [0, 0, 1] : [0, 1, 0]))
  const v = cross(axis, u)
  const big = Math.max(s.r1, s.r2)
  const side = Math.PI * (s.r1 + s.r2) * length
  const lateral = Math.round((count * side) / area(s))
  for (let n = 0; out.length < lateral && n < lateral * 3; n++) {
    const [p, q] = spread(n + offset)
    const r = s.r1 + (s.r2 - s.r1) * p
    if (rand() * big > r) continue // a thicker ring has more skin
    const angle = 2 * Math.PI * q
    out.push(add(add(s.a, scale(axis, p * length)), add(scale(u, Math.cos(angle) * r), scale(v, Math.sin(angle) * r))))
  }
  // The rounded ends, which the shapes round them mostly cover.
  for (const [centre, r] of [[s.a, s.r1], [s.b, s.r2]] as [Vec3, number][]) {
    const ends = Math.round((count * 2 * Math.PI * r * r) / area(s))
    for (let n = 0; n < ends; n++) out.push(add(centre, scale(onSphere(rand(), rand()), r)))
  }
  return out
}

const DENSITY = 4600 // points per square metre of a shape, before the hidden ones go
const MELT = 0.028 // soft transitions: muscle masses suggested, not carved

let made: Body | null = null

/** The whole figure, about nine thousand points (made once, then shared). */
export function makeBody(): Body {
  if (made) return made
  const rand = random(7)
  const parts = figureParts()
  const surface = (p: Vec3) => {
    let d = Infinity
    for (const part of parts) {
      const c = part.centre
      // A shape whose bounding sphere is further than the surface so far cannot change it.
      if (Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]) - part.reach > d + MELT) continue
      d = smoothMin(d, distance(part.shape, p), MELT)
    }
    return d
  }
  // The direction the melted surface faces, from four nearby samples.
  const h = 0.0015
  const facing = (p: Vec3): Vec3 => {
    const a = surface([p[0] + h, p[1] - h, p[2] - h])
    const b = surface([p[0] - h, p[1] - h, p[2] + h])
    const c = surface([p[0] - h, p[1] + h, p[2] - h])
    const d = surface([p[0] + h, p[1] + h, p[2] + h])
    return unit([a - b - c + d, -a - b + c + d, -a + b - c + d])
  }

  const xyz: number[] = []
  const normals: number[] = []
  const bones: number[] = []
  const levels: number[] = []
  const arms: number[] = []

  for (const part of parts) {
    for (const p of candidates(part.shape, Math.round(area(part.shape) * DENSITY), rand)) {
      // A point inside another shape is hidden: drop it. One near where shapes melt
      // together is moved onto the melted surface.
      const d = surface(p)
      // (Where shapes melt together the surface stands up to MELT / 4 proud of each.)
      if (d < -(MELT / 4 + 0.006)) continue
      const n = facing(p) // close enough to the direction where it lands, a few millimetres on
      const s: Vec3 = sub(p, scale(n, d))
      if (Math.abs(surface(s)) > 0.005) continue

      // Which bone it goes with.
      let bone: number = BONE.body
      let level = LEVELS
      let arm = 0
      if (part.side) {
        const side = part.side
        const t = dot(sub(s, shoulder(side)), armAxis(side))
        arm = side
        if (part.tag === 'hand') bone = armBone(side) + 2
        else if (part.tag === 'deltoid' || t < UPPER_ARM - 0.04) bone = armBone(side)
        else {
          // Round the elbow the skin bends gradually.
          bone = armBone(side) + 1
          level = Math.round(LEVELS * smooth(UPPER_ARM - 0.04, UPPER_ARM + 0.04, t))
        }
      } else if (part.tag === 'trunk') {
        // Skin of the chest and back near a shoulder stretches with the arm.
        const side: SideSign = s[0] < 0 ? -1 : 1
        const near = Math.hypot(...sub(s, shoulder(side)))
        const share = Math.round(LEVELS * 0.7 * smooth(0.15, 0.05, near))
        if (Math.abs(s[0]) > 0.07 && share > 0) {
          bone = armBone(side)
          level = share
        }
      }
      xyz.push(s[0], s[1], s[2])
      normals.push(n[0], n[1], n[2])
      bones.push(bone)
      levels.push(level)
      arms.push(arm)
    }
  }
  made = {
    count: bones.length,
    rest: new Float32Array(xyz),
    normal: new Float32Array(normals),
    bone: new Uint8Array(bones),
    level: new Uint8Array(levels),
    arm: new Int8Array(arms),
  }
  return made
}

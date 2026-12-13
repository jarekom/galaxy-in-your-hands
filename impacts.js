import { solarMu, spinAngle } from './orbits.js'
import { displayRadius, formMoon, surface } from './planet-data.js'

const axes = ['x', 'y', 'z']
export const earthsPerSun = 332946
export const radiusAU = 0.0000426

// Preserve centre of mass and linear momentum when two reservoirs combine.
export function combine(a, b) {
  const f = b.mass / (a.mass + b.mass)
  for (const k of ['x', 'y', 'z', 'vx', 'vy', 'vz']) a[k] += (b[k] - a[k]) * f
  a.mass += b.mass
}

function scar(body, other, direction, age, time, twist, kind, strength) {
  const w = body.world
  w.impact = age
  w.scar = { direction, age, kind, other: other.world.index, strength, radius: w.radius }
  // Keep the surface continuous at impact. Signed tangential impulse can
  // slow the spin down or reverse it. Debris carries unresolved angular momentum.
  w.spinPhase = spinAngle(w, time)
  w.spinEpoch = time
  const frequency = 1 / (w.spinDays ?? w.illustrativeSpin)
  const next = frequency + twist * strength * 2.4 + 0.14 * strength
  w.spinDays = Math.sign(next || 1) / Math.min(5, Math.max(0.08, Math.abs(next)))
  w.volatiles *= 1 - 0.13 * strength
}

function refresh(body, host) {
  const w = body.world
  w.earthMasses = body.budget * earthsPerSun
  w.radius = displayRadius(w.earthRadii)
  w.surface = surface(w, host)
}

// Illustrative hit-and-run model. Resolve the normal and tangent separately,
// then distribute the post-impact relative velocity around the original COM.
export function collide(n, host, a, b, age, time) {
  if (b.mass > a.mass && a.world) [a, b] = [b, a]
  const first = a.world,
    second = b.world
  const r = axes.map((k) => b[k] - a[k])
  const v = axes.map((k) => b['v' + k] - a['v' + k])
  const distance = Math.hypot(...r)
  const normal = distance ? r.map((x) => x / distance) : [1, 0, 0]
  const speed = Math.hypot(...v)
  const approach = normal.reduce((sum, x, i) => sum + x * v[i], 0)
  const grazing = Math.sqrt(Math.max(0, 1 - (approach / (speed || 1)) ** 2))
  const twist = (normal[0] * v[1] - normal[1] * v[0]) / (speed || 1)
  const total = a.mass + b.mass
  const f = b.mass / total
  const contact = a.radius + b.radius
  const escape = Math.sqrt((2 * solarMu * total) / contact)
  const strength = Math.min(1, Math.max(0.22, (speed / escape) * 0.55))
  const returning = first?.scar?.other === second.index && age - first.impact < 1.5
  const bounce = first && !returning && f >= 0.2 && (grazing > 0.48 || speed > 1.35 * escape)
  n.changes++
  if (first) {
    const kind = bounce ? 'Hit and run' : 'Merger'
    scar(a, b, normal, age, time, twist, kind, strength)
    scar(
      b,
      a,
      normal.map((x) => -x),
      age,
      time,
      twist,
      kind,
      strength,
    )
  }
  if (bounce) {
    // Material stripped from the smaller body is captured by the larger.
    const transfer = (0.02 + 0.09 * strength) * (1 - 0.5 * grazing)
    const share = f * (1 - transfer)
    const volume = second.earthRadii ** 3 * transfer
    first.earthRadii = Math.cbrt(first.earthRadii ** 3 + volume)
    second.earthRadii *= Math.cbrt(1 - transfer)
    first.volatiles += ((second.volatiles - first.volatiles) * f * transfer) / (1 - share)
    for (const k of ['mass', 'budget']) {
      a[k] += b[k] * transfer
      b[k] *= 1 - transfer
    }
    axes.forEach((k, i) => {
      const key = 'v' + k
      const centre = a[k] + f * r[i],
        drift = a[key] + f * v[i]
      const out =
        0.91 * (v[i] - approach * normal[i]) + Math.abs(approach) * (0.34 + 0.44 * grazing) * normal[i]
      a[k] = centre - share * contact * 1.003 * normal[i]
      b[k] = centre + (1 - share) * contact * 1.003 * normal[i]
      a[key] = drift - share * out
      b[key] = drift + (1 - share) * out
    })
    refresh(a, host)
    refresh(b, host)
    n.message = first.name + ' and ' + second.name + ' struck and separated'
    return
  }
  combine(a, b)
  second.lost = first ? 'Merged with ' + first.name : 'Fell into the star'
  if (first) {
    a.budget += b.budget
    first.earthRadii = Math.cbrt(first.earthRadii ** 3 + second.earthRadii ** 3)
    first.volatiles += (second.volatiles - first.volatiles) * f
    refresh(a, host)
    first.rings ||= grazing > 0.25
    const star = n.bodies[0]
    const hill = Math.hypot(a.x - star.x, a.y - star.y, a.z - star.z) * Math.cbrt(a.mass / (3 * star.mass))
    if (grazing > 0.48 && !first.moon)
      first.moon = formMoon(first, hill / (first.earthRadii * radiusAU), grazing, f)
  }
  n.bodies.splice(n.bodies.indexOf(b), 1)
  n.message = second.name + (first ? ' merged with ' + first.name : ' fell into the star')
}

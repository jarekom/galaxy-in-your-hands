// Distances in AU, velocities in AU/day. All systems share the same epoch.
export const daysPerSecond = 0.1
const year = 365.25636
const tau = Math.PI * 2
export const solarMu = (tau / year) ** 2 // AU³/day²
export const periodDays = (au, mass) => year * Math.sqrt(au ** 3 / mass)
export const axisAU = (days, mass) => Math.cbrt(mass * (days / year) ** 2)

export function elements(world, hostMass) {
  const { limits = {}, projected, eccentricity } = world
  let days = world.days > 0 && !limits.days ? world.days : null
  let au = world.au > 0 && !projected && !limits.au ? world.au : null
  let estimated = null
  if (hostMass > 0) {
    if (days) {
      const axis = axisAU(days, hostMass)
      // Allow for rounding and small differences between published fits.
      if (!au || Math.abs(axis / au - 1) > 0.02) {
        au = axis
        estimated = 'au'
      }
    } else if (au) {
      days = periodDays(au, hostMass)
      estimated = 'days'
    }
  }
  const e = !limits.eccentricity && eccentricity >= 0 && eccentricity < 1 ? (eccentricity ?? 0) : 0
  return { au, days, e, estimated, illustrative: !au || !days }
}

export function orbitalPhase(world, time) {
  const days = world.elements.days ?? world.illustrativeDays
  const elapsed = (time - (world.epoch ?? 0)) * (world.rate ?? daysPerSecond)
  return world.phase + tau * (elapsed / days)
}

export function spinAngle(world, time) {
  return (
    (world.spinPhase ?? world.phase) +
    (tau * (time - (world.spinEpoch ?? 0)) * daysPerSecond) / (world.spinDays ?? world.illustrativeSpin)
  )
}

// Solve M = E - e sin(E). Safeguard Newton's step near periapsis.
export function eccentricAnomaly(mean, e) {
  const m = mean % tau
  if (!e || !m) return m
  let low = m - e,
    high = m + e,
    angle = m
  for (let i = 0; i < 40; i++) {
    const error = angle - e * Math.sin(angle) - m
    if (Math.abs(error) < 1e-13) break
    if (error > 0) high = angle
    else low = angle
    const next = angle - error / (1 - e * Math.cos(angle))
    angle = next > low && next < high ? next : (low + high) / 2
  }
  return angle
}

// Rz(node) Rx(inclination) Rz(argument of periapsis). A live fit can
// supply the two in-plane unit vectors directly, including retrograde paths.
export function orbitalBasis(world) {
  if (world.basis) return world.basis
  const node = world.node ?? 0,
    peri = world.periAngle ?? 0
  const c = Math.cos(node),
    s = Math.sin(node)
  const axis = (angle) => {
    const x = Math.cos(angle),
      y = Math.sin(angle) * Math.cos(world.tilt)
    return [c * x - s * y, s * x + c * y, Math.sin(angle) * Math.sin(world.tilt)]
  }
  return { x: axis(peri), y: axis(peri + Math.PI / 2) }
}

export function stateAt(world, time) {
  const { au, days, e, illustrative } = world.elements
  if (illustrative) return null
  const angle = eccentricAnomaly(orbitalPhase(world, time), e)
  const cos = Math.cos(angle),
    sin = Math.sin(angle)
  const minor = Math.sqrt(1 - e * e)
  const rate = tau / days / (1 - e * cos)
  const basis = orbitalBasis(world)
  const vector = (x, y) => basis.x.map((c, i) => c * x + basis.y[i] * y)
  return {
    position: vector(au * (cos - e), au * minor * sin),
    velocity: vector(-au * sin * rate, au * minor * cos * rate),
  }
}

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a, b) => a.map((_, i) => a[(i + 1) % 3] * b[(i + 2) % 3] - a[(i + 2) % 3] * b[(i + 1) % 3])
const unit = (v) => v.map((x) => x / Math.hypot(...v))

// Osculating conic in its own perifocal basis, including unbound trajectories.
// Neither camera coordinates nor the compressed display ellipse enter this fit.
export function conic({ position: r, velocity: v }, mass) {
  const mu = solarMu * mass
  const distance = Math.hypot(...r)
  const h = cross(r, v)
  const energy = dot(v, v) / 2 - mu / distance
  const marginal = Math.abs(energy) < (1e-10 * mu) / distance
  const fate = marginal ? 'Marginal' : energy < 0 ? 'Bound' : 'Escaping'
  const vector = cross(v, h).map((x, i) => x / mu - r[i] / distance)
  const e = marginal ? 1 : Math.hypot(...vector)
  const peri = dot(h, h) / (mu * (1 + e))
  const x = unit(e < 1e-12 ? r : vector)
  const y = unit(cross(h, x))
  const a = marginal ? Infinity : mu / (2 * Math.abs(energy))
  let mean, rate
  if (marginal) {
    // Barker's equation for a parabola.
    const d = dot(r, y) / (2 * peri)
    mean = d + d ** 3 / 3
    rate = Math.sqrt(mu / (2 * peri ** 3))
  } else {
    rate = Math.sqrt(mu / a ** 3)
    if (energy < 0) {
      const E = Math.atan2(dot(r, y) / Math.sqrt(1 - e * e), dot(r, x) + a * e)
      mean = E - e * Math.sin(E)
    } else {
      const H = Math.asinh(dot(r, y) / (a * Math.sqrt(e * e - 1)))
      mean = e * Math.sinh(H) - H
    }
  }
  return { energy, h, fate, e, peri, a, x, y, mean, rate }
}

export function conicPosition({ x, y, e, a, peri, mean, rate }, days) {
  const m = mean + rate * days
  let u, v
  if (e < 1) {
    const E = eccentricAnomaly(m, e)
    u = a * (Math.cos(E) - e)
    v = a * Math.sqrt(1 - e * e) * Math.sin(E)
  } else if (e === 1) {
    const d = 2 * Math.sinh(Math.asinh(1.5 * m) / 3)
    u = peri * (1 - d * d)
    v = 2 * peri * d
  } else {
    let H = Math.asinh(m / e) + Math.sign(m)
    for (let i = 0; i < 30; i++) {
      const step = (e * Math.sinh(H) - H - m) / (e * Math.cosh(H) - 1)
      H -= step
      if (Math.abs(step) < 1e-12) break
    }
    u = a * (e - Math.cosh(H))
    v = a * Math.sqrt(e * e - 1) * Math.sinh(H)
  }
  return x.map((value, i) => value * u + y[i] * v)
}

export function boundState(path, days) {
  const { a, e, x, y, mean, rate } = path
  const E = eccentricAnomaly(mean + rate * days, e)
  const speed = (a * rate) / (1 - e * Math.cos(E))
  const u = -Math.sin(E) * speed
  const v = Math.sqrt(1 - e * e) * Math.cos(E) * speed
  return { position: conicPosition(path, days), velocity: x.map((c, i) => c * u + y[i] * v) }
}

export function escapeDays({ fate, mean, rate, peri, e, a }, distance) {
  if (fate === 'Bound') return Infinity
  if (fate === 'Marginal') {
    const d = Math.sqrt(distance / peri - 1)
    return (d + d ** 3 / 3 - mean) / rate
  }
  const H = Math.acosh((distance / a + 1) / e)
  return (e * Math.sinh(H) - H - mean) / rate
}

export function displayEccentricity(world) {
  if (world.densityPeak != null) return world.elements.e
  return Math.min(world.elements.e, 0.28, (world.excursion ?? Infinity) / world.orbit)
}

// Display units per AU at a particular point on the original orbit.
export function displayScale(world, position) {
  if (world.densityPeak != null) return world.orbit / world.elements.au
  const e = displayEccentricity(world)
  return (world.orbit * (1 - e * e)) / (Math.hypot(...position) + e * dot(position, orbitalBasis(world).x))
}

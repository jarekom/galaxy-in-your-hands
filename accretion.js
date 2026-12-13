import { conic, periodDays, solarMu, stateAt } from './orbits.js'
import { displayRadius, formMoon, surface } from './planet-data.js'
import { accretedSize, maturity } from './formation.js'

const earthsPerSun = 332946
const tickRate = 60
const tau = 2 * Math.PI

// Common clock for the gas and all bodies. Positions are AU and velocities
// AU/day in an inertial frame. The star moves under the same pair forces.
export function createNursery(host, worlds, unit, draw) {
  const rate = periodDays(unit, host.mass) / 8
  const star = { x: 0, y: 0, vx: 0, vy: 0, mass: host.mass, radius: host.solarRadii * 0.00465047 }
  const bodies = [star]
  for (const world of worlds) {
    world.rate = rate
    const escape2 = (2 * solarMu * world.earthMasses) / earthsPerSun / (world.earthRadii * 0.0000426)
    const circular2 = (solarMu * host.mass) / world.au
    // Illustrative random grain speeds and finite feeding zones limit focusing.
    world.focus = Math.min(2, Math.sqrt(escape2 / circular2) / 0.15)
    if (world.sibling) {
      // Place the first conjunction near the shared ring's inner edge.
      const primary = worlds[world.index - 1]
      const meeting = 43 + 35 * draw()
      const longitude = primary.phase + (tau * meeting * rate) / primary.days
      world.periAngle = longitude + (draw() - 0.5) * 0.6
      world.phase = longitude - world.periAngle - (tau * meeting * rate) / world.days
    }
    const { position, velocity } = stateAt(world, 0)
    bodies.push({
      world,
      x: position[0],
      y: position[1],
      vx: velocity[0],
      vy: velocity[1],
      mass: 0,
      radius: 0,
      budget: world.earthMasses / earthsPerSun,
    })
  }
  return { bodies, unit, rate, tick: 0, lastEncounter: 0, changes: 0 }
}

// Kick-drift-kick leapfrog, with smaller steps on close approaches. Each
// pair receives equal and opposite impulses, including the central star.
function kick(bodies, dt) {
  for (let i = 0; i < bodies.length; i++) {
    const a = bodies[i]
    for (let j = i + 1; j < bodies.length; j++) {
      const b = bodies[j]
      const dx = b.x - a.x,
        dy = b.y - a.y
      const r2 = dx * dx + dy * dy
      const impulse = (solarMu * dt) / (r2 * Math.sqrt(r2))
      a.vx += impulse * dx * b.mass
      a.vy += impulse * dy * b.mass
      b.vx -= impulse * dx * a.mass
      b.vy -= impulse * dy * a.mass
    }
  }
}

function merge(system, a, b, age) {
  if (b.mass > a.mass && a.world) [a, b] = [b, a]
  const { nursery, host } = system
  const survivor = a.world,
    lost = b.world
  const f = b.mass / (a.mass + b.mass)
  const dx = a.x - b.x,
    dy = a.y - b.y
  const vx = a.vx - b.vx,
    vy = a.vy - b.vy
  const impact = Math.abs(dx * vy - dy * vx) / Math.max(1e-16, Math.hypot(dx, dy) * Math.hypot(vx, vy))
  for (const k of ['x', 'y', 'vx', 'vy']) a[k] += (b[k] - a[k]) * f
  a.mass += b.mass
  lost.lost = survivor ? 'Merged with ' + survivor.name : 'Fell into the star'
  if (survivor) {
    a.budget += b.budget
    survivor.earthMasses = a.budget * earthsPerSun
    survivor.earthRadii = Math.cbrt(survivor.earthRadii ** 3 + lost.earthRadii ** 3)
    survivor.radius = displayRadius(survivor.earthRadii)
    survivor.impact = age
    survivor.volatiles += (lost.volatiles - survivor.volatiles) * f
    survivor.surface = surface(survivor, host)
    // A grazing impact leaves more angular momentum in orbit. Rings and
    // a possible satellite represent the bound fraction of the ejecta.
    survivor.rings ||= impact > 0.25
    const hill =
      Math.hypot(a.x - nursery.bodies[0].x, a.y - nursery.bodies[0].y) * Math.cbrt(a.mass / (3 * host.mass))
    if (impact > 0.48 && !survivor.moon) {
      survivor.moon = formMoon(survivor, hill / (survivor.earthRadii * 0.0000426), impact, f)
    }
  }
  nursery.bodies.splice(nursery.bodies.indexOf(b), 1)
  nursery.lastEncounter = age
  nursery.changes++
  nursery.message = lost.name + (survivor ? ' merged with ' + survivor.name : ' fell into the star')
}

function step(system, age, dt) {
  const { nursery } = system
  const { bodies, unit } = nursery
  const star = bodies[0]
  for (let i = 1; i < bodies.length; i++) {
    const b = bodies[i]
    const size = accretedSize(age, b.world)
    // Accrete co-moving material from the local reservoir. The effective
    // contact radius includes loose material surrounding the solid core.
    b.mass = b.budget * size ** 3
    const loose = Math.max(0, Math.min(1, (110 - age) / 35))
    const hill = Math.hypot(b.x - star.x, b.y - star.y) * Math.cbrt(b.mass / (3 * star.mass))
    b.radius = size * b.world.earthRadii * 0.0000426 + loose * Math.min(0.36 * hill, 0.025 * unit)
  }
  while (dt > 0) {
    let h = dt,
      contact = false
    for (let i = 0; i < bodies.length && !contact; i++) {
      const a = bodies[i]
      for (let j = i + 1; j < bodies.length; j++) {
        const b = bodies[j]
        const dx = b.x - a.x,
          dy = b.y - a.y
        const r = Math.sqrt(dx * dx + dy * dy)
        const vx = b.vx - a.vx,
          vy = b.vy - a.vy
        const speed2 = vx * vx + vy * vy
        if (r <= a.radius + b.radius) {
          merge(system, a, b, age)
          contact = true
          break
        }
        if (
          !i &&
          r > 4.4 * unit &&
          dx * vx + dy * vy > 0 &&
          speed2 > (2 * solarMu * (star.mass + b.mass)) / r
        ) {
          b.world.lost = 'Escaped'
          nursery.message = b.world.name + ' escaped'
          nursery.lastEncounter = age
          nursery.changes++
          bodies.splice(j--, 1)
          continue
        }
        if (i && r < 5 * (a.radius + b.radius)) nursery.lastEncounter = age
        const frequency2 = (speed2 + (solarMu * (a.mass + b.mass)) / r) / (r * r)
        h = Math.min(h, 0.045 / Math.sqrt(frequency2))
      }
    }
    if (contact) continue
    kick(bodies, h / 2)
    for (const b of bodies) {
      b.x += h * b.vx
      b.y += h * b.vy
    }
    kick(bodies, h / 2)
    dt -= h
  }
}

function fit(system, start) {
  const { nursery } = system
  const [star, ...planets] = nursery.bodies
  for (const b of planets) {
    const w = b.world
    const position = [b.x - star.x, b.y - star.y, 0]
    const velocity = [b.vx - star.vx, b.vy - star.vy, 0]
    const path = conic({ position, velocity }, star.mass + b.mass)
    w.escaping = path.fate !== 'Bound'
    w.epoch = start + nursery.tick / tickRate
    w.escapeState = w.escaping ? { position, velocity } : null
    if (w.escaping) continue
    w.au = w.elements.au = path.a
    w.days = w.elements.days = tau / path.rate
    w.eccentricity = w.elements.e = path.e
    w.phase = path.mean
    w.periAngle = Math.atan2(path.x[1], path.x[0])
    w.tilt = path.h[2] < 0 ? Math.PI : 0
    w.orbit = path.a / nursery.unit
  }
}

// Only coast on Kepler orbits after a quiet interval and a separation check.
// Crossing or unbound paths continue interacting past the end of the disk.
function separated({ bodies }) {
  const [star, ...planets] = bodies
  planets.sort((a, b) => a.world.au - b.world.au)
  return planets.every(({ world: w, mass }, i) => {
    if (w.escaping || w.tilt) return false
    if (!i) return true
    const prev = planets[i - 1]
    const hill = 0.5 * (w.au + prev.world.au) * Math.cbrt((mass + prev.mass) / (3 * star.mass))
    return w.au * (1 - w.elements.e) - prev.world.au * (1 + prev.world.elements.e) > 3.5 * hill
  })
}

export function advanceSystem(system, start, time) {
  const n = system?.nursery
  if (!n || n.settled) return
  const target = Math.floor((time - start) * tickRate + 1e-8)
  while (n.tick < target) {
    const age = ++n.tick / tickRate
    step(system, age, n.rate / tickRate)
    if (n.tick % tickRate === 0 && age >= maturity + 30 && age - n.lastEncounter > 30) {
      fit(system, start)
      if (separated(n)) {
        n.settled = age
        return
      }
    }
  }
  fit(system, start)
}

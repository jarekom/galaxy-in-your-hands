import { axisAU, conic, periodDays, solarMu, stateAt } from './orbits.js'
import { accretedSize } from './formation.js'
import { collide, combine, earthsPerSun, radiusAU } from './impacts.js'

const tickRate = 60
const tau = 2 * Math.PI
const coords = ['x', 'y', 'z']
const separation = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)

function central(host) {
  return {
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    mass: host.mass,
    radius: (host.solarRadii || 0) * 0.00465047,
  }
}

function planet(world, growing) {
  const { position, velocity } = stateAt(world, 0)
  const budget = world.limits?.earthMasses ? 0 : (world.earthMasses || 0) / earthsPerSun
  world.spinPhase = world.phase
  return {
    world,
    budget,
    scale: world.orbit / world.elements.au,
    initialTilt: world.tilt,
    x: position[0],
    y: position[1],
    z: position[2],
    vx: velocity[0],
    vy: velocity[1],
    vz: velocity[2],
    mass: growing ? 0 : budget,
    radius: growing ? 0 : (world.earthRadii || 0) * radiusAU,
  }
}

// Catalogue values stay intact. Only the visited system gets a live copy.
// Re-entering resumes its clock, without integrating hours of unseen history.
export function openOrbits(star, system, time) {
  if (system.nursery || !system.worlds.length) return system
  if (star.motion) {
    star.motion.dynamics.last = time
    return star.motion
  }
  if (star.event) return system
  const worlds = structuredClone(system.worlds)
  const host = system.host ?? star
  const bodies = [central(host)]
  const fastest = Math.min(...worlds.map((w) => w.elements.days ?? w.illustrativeDays))
  const pair = star.feature?.binary
  const rate = Math.min(fastest / 15, pair ? pair.days / 8 : Infinity,
    ...worlds.filter((w) => w.moon).map((w) => w.moon.days * 0.75))
  const n = { bodies, rate, last: time, elapsed: 0, tick: 0, changes: 0, speed: 1, illustrative: [] }
  for (const w of worlds) {
    w.rate = rate
    if (!host.mass || w.elements.illustrative) {
      w.epoch = time
      w.elements.illustrative = true
      w.spinPhase = w.phase
      n.illustrative.push(w)
      continue
    }
    const b = planet(w, false)
    bodies.push(b)
    if (w.moon) addMoon(n, b)
  }
  fit(n, time)
  star.motion = { ...system, worlds, dynamics: n }
  return star.motion
}

export function advanceOrbits(system, time) {
  const n = system?.dynamics
  if (!n) return
  const elapsed = Math.max(0, time - n.last) * n.speed
  n.elapsed += elapsed
  for (const w of n.illustrative) {
    w.epoch = time
    w.phase += (tau * elapsed * n.rate) / (w.elements.days ?? w.illustrativeDays)
    w.rate = n.rate * n.speed
  }
  n.last = time
  const target = Math.floor(n.elapsed * tickRate + 1e-8)
  while (n.tick < target) {
    n.tick++
    step(n, system.host, n.tick / tickRate, n.rate / tickRate)
  }
  // Keep integration deterministic. Sample the fitted orbits at display
  // time, including at low speed where many frames share one physics tick.
  const remainder = Math.max(0, n.elapsed - n.tick / tickRate)
  fit(n, time, remainder * n.rate)
}

export function createNursery(host, worlds, unit, draw) {
  const rate = periodDays(unit, host.mass) / 8
  const bodies = [central(host)]
  for (const world of worlds) {
    world.rate = rate
    const escape2 = (2 * solarMu * world.earthMasses) / earthsPerSun / (world.earthRadii * radiusAU)
    const circular2 = (solarMu * host.mass) / world.au
    world.focus = Math.min(2, Math.sqrt(escape2 / circular2) / 0.15)
    if (world.sibling) {
      // Neighbouring embryos share a local plane and approach near periapsis.
      const primary = worlds[world.index - 1]
      const meeting = 43 + 35 * draw()
      const longitude = primary.phase + (tau * meeting * rate) / primary.days
      world.periAngle = longitude + (draw() - 0.5) * 0.6
      world.phase = longitude - world.periAngle - (tau * meeting * rate) / world.days
    }
    bodies.push(planet(world, true))
  }
  return { bodies, unit, rate, tick: 0, changes: 0, start: 0 }
}

// Split the parent system about its local barycentre before adding the moon
// to the same force calculation. A disk moon draws mass from its reservoir.
function addMoon(n, parent) {
  const moon = parent.world.moon
  const mass = moon.earthMasses / earthsPerSun
  const total = parent.mass + (n.unit ? 0 : mass)
  // A very luminous star can have a disk with a centuries-long year.
  // Give synthetic moons a wider orbit within the parent's Hill sphere.
  if (n.unit && moon.days < n.rate * 0.7) {
    const star = n.bodies[0]
    const hill = separation(parent, star) * Math.cbrt(total / (3 * star.mass))
    moon.days = Math.max(moon.days, Math.min(n.rate * 0.7, periodDays(0.32 * hill, total)))
  }
  const au = axisAU(moon.days, total)
  moon.axisAU = au
  const orbit = {
    elements: { au, days: moon.days, e: moon.eccentricity },
    phase: moon.seed,
    tilt: moon.tilt ?? parent.initialTilt,
  }
  const relative = stateAt(orbit, 0)
  const body = { parent, mass, radius: moon.earthRadii * radiusAU }
  for (const [i, k] of coords.entries()) {
    parent[k] -= (relative.position[i] * mass) / total
    parent['v' + k] -= (relative.velocity[i] * mass) / total
    body[k] = parent[k] + relative.position[i]
    body['v' + k] = parent['v' + k] + relative.velocity[i]
  }
  parent.mass = total - mass
  parent.satellite = body
  n.bodies.push(body)
}

function foldMoon(n, parent) {
  const moon = parent.satellite
  if (!moon) return
  combine(parent, moon)
  n.bodies.splice(n.bodies.indexOf(moon), 1)
  parent.satellite = null
}

function kick(bodies, dt) {
  for (let i = 0; i < bodies.length; i++) {
    const a = bodies[i]
    for (let j = i + 1; j < bodies.length; j++) {
      const b = bodies[j]
      const dx = b.x - a.x,
        dy = b.y - a.y,
        dz = b.z - a.z
      const r2 = Math.max(dx * dx + dy * dy + dz * dz, 1e-24)
      const impulse = (solarMu * dt) / (r2 * Math.sqrt(r2))
      a.vx += impulse * dx * b.mass
      a.vy += impulse * dy * b.mass
      a.vz += impulse * dz * b.mass
      b.vx -= impulse * dx * a.mass
      b.vy -= impulse * dy * a.mass
      b.vz -= impulse * dz * a.mass
    }
  }
}

function grow(n, age) {
  const star = n.bodies[0]
  for (const b of n.bodies) {
    if (!b.world) continue
    const size = accretedSize(age, b.world)
    b.mass = b.budget * size ** 3 - (b.satellite?.mass ?? 0)
    const loose = Math.max(0, Math.min(1, (110 - age) / 35))
    const hill = separation(b, star) * Math.cbrt(b.mass / (3 * star.mass))
    b.radius = size * b.world.earthRadii * radiusAU + loose * Math.min(0.36 * hill, 0.025 * n.unit)
    if (size === 1 && b.world.moon && !b.satellite) addMoon(n, b)
  }
}

// Kick-drift-kick with short substeps for close approaches. Contact uses
// physical coordinates. Compressed tracks never trigger an impact.
function step(n, host, age, dt) {
  const { bodies, unit } = n
  const star = bodies[0]
  if (unit) grow(n, age)
  // Bound CPU time even for pathological catalogue fits or near singularities.
  for (let substep = 0; dt > 0 && substep < 512; substep++) {
    let h = dt,
      changed = false
    for (let i = 0; i < bodies.length && !changed; i++) {
      const a = bodies[i]
      for (let j = i + 1; j < bodies.length; j++) {
        const b = bodies[j]
        const dx = b.x - a.x,
          dy = b.y - a.y,
          dz = b.z - a.z
        const r = Math.max(1e-12, Math.sqrt(dx * dx + dy * dy + dz * dz))
        const vx = b.vx - a.vx,
          vy = b.vy - a.vy,
          vz = b.vz - a.vz
        const speed2 = vx * vx + vy * vy + vz * vz
        const radial = dx * vx + dy * vy + dz * vz
        if (b.parent === a && r <= a.world.earthRadii * radiusAU + b.radius) {
          foldMoon(n, a)
          a.world.moon = null
          changed = true
          break
        }
        if (b.parent === a && radial > 0 && speed2 * r > 2 * solarMu * (a.mass + b.mass)) {
          const hill = separation(a, star) * Math.cbrt(a.mass / (3 * star.mass))
          if (r > hill) {
            // An unbound satellite still pulls on the system. Remove its
            // share from the disk budget so growth cannot replace it.
            b.parent = a.satellite = a.world.moon = null
            b.detached = true
            if (unit) {
              a.budget -= b.mass
              a.world.earthMasses = a.budget * earthsPerSun
              n.message = a.world.name + ' lost its moon'
              n.changes++
            }
          }
        }
        if (unit && (a === star || a.world) && b.world && b.mass > 0 && a.mass > 0) {
          if (r <= a.radius + b.radius && radial <= 0) {
            foldMoon(n, a)
            foldMoon(n, b)
            collide(n, host, a, b, age, n.start + age)
            changed = true
            break
          }
          if (!i && r > 4.4 * unit && radial > 0 && speed2 > (2 * solarMu * (star.mass + b.mass)) / r) {
            foldMoon(n, b)
            b.world.lost = 'Escaped'
            n.message = b.world.name + ' escaped'
            n.changes++
            bodies.splice(j, 1)
            changed = true
            break
          }
        }
        const frequency2 = (speed2 + (solarMu * (a.mass + b.mass)) / r) / (r * r)
        h = Math.min(h, 0.035 / Math.sqrt(frequency2))
      }
    }
    if (changed) continue
    kick(bodies, h / 2)
    for (const b of bodies) {
      b.x += h * b.vx
      b.y += h * b.vy
      b.z += h * b.vz
    }
    kick(bodies, h / 2)
    dt -= h
  }
}

function fit(n, time, ahead = 0) {
  const star = n.bodies[0]
  let mass = star.mass
  const offset = [0, 0, 0]
  for (const b of n.bodies) {
    if (b === star) continue
    const centre = b.parent ?? star
    const position = coords.map((k) => b[k] - centre[k])
    const velocity = coords.map((k) => b['v' + k] - centre['v' + k])
    mass += b.mass
    for (const [i, k] of coords.entries())
      offset[i] -= (b[k] - star[k] + ahead * (b['v' + k] - star['v' + k])) * b.mass
    if (b.detached) continue
    if (b.parent) {
      b.parent.world.moon.position = position.map((x, i) => x + velocity[i] * ahead)
      continue
    }
    const w = b.world
    const path = conic({ position, velocity }, star.mass + b.mass)
    w.escaping = path.fate !== 'Bound'
    w.epoch = time
    w.rate = n.rate * (n.speed ?? 1)
    w.escapeState = w.escaping ? { position, velocity } : null
    w.scaleAU = n.unit ? 1 / n.unit : b.scale
    if (w.escaping) continue
    w.elements.au = path.a
    w.elements.days = tau / path.rate
    w.elements.e = path.e
    if (n.unit) {
      w.au = path.a
      w.days = w.elements.days
      w.eccentricity = path.e
    }
    w.phase = path.mean + path.rate * ahead
    w.basis = { x: path.x, y: path.y }
    w.tilt = Math.atan2(Math.hypot(path.h[0], path.h[1]), path.h[2])
    w.orbit = path.a * w.scaleAU
    w.contactRadius = b.radius * w.scaleAU
  }
  n.reflex = mass > 0 ? offset.map((x) => x / mass) : null
}

export function advanceSystem(system, start, time) {
  const n = system?.nursery
  if (!n) return
  n.start = start
  const target = Math.floor((time - start) * tickRate + 1e-8)
  while (n.tick < target) {
    const age = ++n.tick / tickRate
    step(n, system.host, age, n.rate / tickRate)
  }
  fit(n, start + n.tick / tickRate)
}

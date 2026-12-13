import {
  conic,
  conicPosition,
  daysPerSecond,
  displayScale,
  escapeDays,
  orbitalPhase,
  solarMu,
  stateAt,
} from './orbits.js'

const au = 149597870700
const earthRadius = 6371008.4
const earthMass = 5.97217e24
const sunMass = 1.98847e30
const c = 299792458
const G = 6.6743e-11
export const flashDelay = 0.9
export const diskReady = 6.8
export const passDuration = 8

// The time-lapse starts slowly to separate the light front from the shell.
// Continue at a constant rate after the initial ramp, even on a late revisit.
const ramp = 10
const rampDays = 0.003 * Math.expm1(ramp)
const rampRate = rampDays + 0.003
export const novaDays = (seconds) =>
  seconds > ramp ? rampDays + rampRate * (seconds - ramp) : 0.003 * Math.expm1(Math.max(0, seconds))
const novaSeconds = (days) =>
  days > rampDays ? ramp + (days - rampDays) / rampRate : Math.log1p(days / 0.003)

export function scenario(star, system, mode) {
  const mass = star.mass || system.host?.mass || 1
  const assumed = !star.mass
  if (mode === 'collapse') return { mass, assumed, remnant: mass }
  const massive = mass >= 8 && star.classification?.type !== 'White dwarf'
  const remnant = massive ? 1.4 : 0.4 * mass
  const ejecta = mass - remnant
  // Scale down the reference energies for smaller, hypothetical explosions.
  const scale = Math.min(1, ejecta / 8.6)
  const kinetic = scale * 1e44
  return {
    mass,
    assumed,
    remnant,
    massive,
    kinetic,
    radiation: scale * 1e42,
    speed: Math.sqrt((2 * kinetic) / (ejecta * sunMass)),
  }
}

function sized(world) {
  return (
    world.earthRadii > 0 &&
    world.earthMasses > 0 &&
    !world.limits?.earthRadii &&
    !world.limits?.earthMasses &&
    !world.estimatedRadius &&
    (world.simulated || world.massProvenance === 'Mass')
  )
}

export function intercepted(energy, radius, distance) {
  return energy * ((radius * earthRadius) / (2 * distance * au)) ** 2
}

export function damageBand(world, model, lightAU, shellAU) {
  if (!sized(world) || !lightAU || !shellAU || (model.assumed && !world.simulated)) return 'Heating possible'
  const energy =
    intercepted(model.radiation, world.earthRadii, lightAU) +
    intercepted(model.kinetic, world.earthRadii, shellAU)
  const binding = (G * (earthMass * world.earthMasses) ** 2) / (earthRadius * world.earthRadii)
  // Illustrative coupling range. Only break up if even the low end exceeds binding.
  const low = (0.01 * energy) / binding
  const high = 5 * low
  if (low >= 1) return 'Breakup'
  if (high >= 1) return 'Possible breakup'
  if (high >= 0.5) return 'Severe heating'
  if (high >= 0.02) return 'Possible atmosphere loss'
  return 'Heated'
}

// Intersect a spherical front with the moving planet in AU and days.
function crossing(world, launch, speed) {
  const perDay = (speed * 86400) / au
  let lo = 0,
    hi = (world.elements.au * (1 + world.elements.e)) / perDay
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2
    const state = stateAt(world, launch + mid / daysPerSecond)
    if (Math.hypot(...state.position) > perDay * mid) lo = mid
    else hi = mid
  }
  return { days: hi, au: perDay * hi, at: launch + novaSeconds(hi) }
}

function explosion(world, event) {
  const launch = event.epoch + flashDelay
  if (world.elements.illustrative) {
    return { flash: launch + 1, hit: launch + 4, damage: 'Heating possible' }
  }
  const light = crossing(world, launch, c)
  const shell = crossing(world, launch, event.speed)
  const state = stateAt(world, launch + shell.days / daysPerSecond)
  const scale = displayScale(world, state.position)
  const record = {
    flash: light.at,
    hit: shell.at,
    days: shell.days,
    shellAU: shell.au,
    scale,
    damage: damageBand(world, event, light.au, shell.au),
  }
  if (!event.assumed || world.simulated) {
    record.path = conic(state, event.remnant)
    const exit = escapeDays(record.path, 4.5 / scale)
    record.retire = launch + novaSeconds(shell.days + exit)
  }
  if (record.damage === 'Breakup') record.retire = shell.at
  return record
}

export function stellarEvent(star, system, mode, epoch) {
  const event = {
    targetId: star.id,
    mode,
    epoch,
    simulatedSystem: system.simulated,
    ...scenario(star, system, mode),
  }
  event.worlds = system.worlds.map((world) => ({
    id: world.id,
    name: world.name,
    phase: orbitalPhase(world, epoch),
    state: stateAt(world, epoch),
    ...(mode === 'nova' ? explosion(world, event) : {}),
  }))
  return event
}

export function tidalRadius(world, mass) {
  if (!sized(world)) return null
  return (
    ((world.earthRadii * earthRadius) / au) * Math.cbrt((mass * sunMass) / (world.earthMasses * earthMass))
  )
}

export function canPass(event, world, time) {
  if (
    event?.mode !== 'collapse' ||
    time < event.epoch + diskReady ||
    !world?.elements ||
    world.elements.illustrative ||
    (event.assumed && !world.simulated)
  )
    return false
  const record = event.worlds[world.index]
  return record?.id === world.id && !record.path && !!tidalRadius(world, event.mass)
}

// Set the current position to apoapsis. The new transverse speed fixes the
// periapsis analytically, so an entire encounter can fall between two frames.
export function sendOnPass(event, world, time, penetration = 0.45) {
  if (!canPass(event, world, time) || !(penetration > 0)) return false
  const { position, velocity } = stateAt(world, time)
  const start = Math.hypot(...position)
  const tidal = tidalRadius(world, event.mass)
  const peri = tidal * penetration
  if (peri >= start) return false
  const radial = position.reduce((sum, x, i) => sum + x * velocity[i], 0) / start ** 2
  const tangent = velocity.map((v, i) => v - radial * position[i])
  const speed = Math.sqrt((2 * solarMu * event.mass * peri) / (start * (start + peri)))
  const path = conic(
    { position, velocity: tangent.map((x) => (x * speed) / Math.hypot(...tangent)) },
    event.mass,
  )
  path.mean = -Math.PI
  const hit = time + passDuration
  const damage = path.peri < 0.7 * tidal ? 'Tidal breakup' : path.peri <= tidal ? 'Partial loss' : 'Intact'
  Object.assign(event.worlds[world.index], {
    pass: time,
    hit,
    path,
    tidal,
    damage,
    scale: displayScale(world, position),
    retire: damage === 'Tidal breakup' ? hit : Infinity,
  })
  return true
}

export function eventTime(event, time) {
  const launch = event.epoch + flashDelay
  return event.mode === 'nova' && time > launch ? launch + novaDays(time - launch) / daysPerSecond : time
}

export function changedPosition(event, record, time) {
  if (!record?.path) return
  if (record.pass != null) {
    const elapsed = time - record.pass
    if (elapsed < 0) return
    // Slow the view through the last 90° near periapsis, even for distant
    // worlds. Convert eccentric anomaly back to elapsed days.
    const half = Math.PI / record.path.rate
    let days = 2 * half + (elapsed - 2 * passDuration) * daysPerSecond
    if (elapsed < 2 * passDuration) {
      const x = elapsed / passDuration - 1
      const slope = Math.min(Math.PI, 4 * Math.acos(record.path.e))
      const E = slope * x + (Math.PI - slope) * x ** 5
      days = half + (E - record.path.e * Math.sin(E)) / record.path.rate
    }
    return conicPosition(record.path, days)
  }
  if (time >= record.hit)
    return conicPosition(record.path, novaDays(time - event.epoch - flashDelay) - record.days)
}

export function outcome(record, time) {
  if (time >= record.retire)
    return record.retire === record.hit ? record.damage : 'Escaped · ' + record.damage
  if (time >= record.hit) return (record.path?.fate ?? 'Orbit uncertain') + ' · ' + record.damage
  if (time >= record.flash) return 'Flash heating · shell approaching'
  if (time >= record.pass) return 'Close pass · falling inward'
  return record.state ? 'Original orbit' : 'Illustrative orbit'
}

// Interpolate the visible shell through each body's compressed radius at impact.
export function shellRadius(event, time) {
  const days = novaDays(time - event.epoch - flashDelay)
  let last = 0,
    from = 0,
    next = Infinity,
    to
  for (const record of event.worlds) {
    if (record.days <= days && record.days > last) {
      last = record.days
      from = record.shellAU * record.scale
    } else if (record.days > days && record.days < next) {
      next = record.days
      to = record.shellAU * record.scale
    }
  }
  if (!to) return from + (days - last) / (last || 0.1)
  return from + ((to - from) * (days - last)) / (next - last)
}

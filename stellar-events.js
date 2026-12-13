import {
  boundState,
  conic,
  conicPosition,
  daysPerSecond,
  displayScale,
  eccentricAnomaly,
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
export const passDuration = 6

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
    const state = stateAt(world, launch + mid / (world.rate ?? daysPerSecond))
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
  const state = stateAt(world, launch + shell.days / (world.rate ?? daysPerSecond))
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
  event.worlds = system.worlds.map((world) => {
    const record = { id: world.id, name: world.name }
    if (world.lost) return { ...record, previousLoss: true, damage: world.lost, retire: epoch, hit: epoch }
    if (world.escaping) {
      const path = conic(world.escapeState, event.mass)
      const scale = 1 / system.nursery.unit
      return {
        ...record,
        state: world.escapeState,
        departing: true,
        path,
        scale,
        rate: world.rate,
        damage: 'Already unbound',
        retire: epoch + escapeDays(path, 4.5 / scale) / world.rate,
      }
    }
    return {
      ...record,
      phase: orbitalPhase(world, epoch),
      state: stateAt(world, epoch),
      ...(mode === 'nova' ? explosion(world, event) : {}),
    }
  })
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
  return (
    record?.id === world.id &&
    !world.lost &&
    !world.escaping &&
    record.pass == null &&
    !!tidalRadius(world, event.remnant)
  )
}

// A cinematic clock only changes how quickly the ellipse is traversed.
// Resolve the short interval around every periapsis, even at high e.
function passAngle(e, x) {
  const slope = Math.min(Math.PI, 3 * Math.acos(e))
  return slope * x + (Math.PI - slope) * x ** 5
}

function elapsedDays(record, time) {
  if (record.pass == null) return (time - record.boost) * record.rate
  const { path, closest } = record
  const cycles = (time - closest) / (2 * passDuration)
  const laps = Math.floor(cycles + 0.5)
  const E = passAngle(path.e, 2 * (cycles - laps))
  return (laps * 2 * Math.PI + E - path.e * Math.sin(E) - path.mean) / path.rate
}

function currentState(world, record, time) {
  if (!record.path) return stateAt(world, time)
  return boundState(record.path, elapsedDays(record, time))
}

function encounter(record, world, time, tidal) {
  const { path } = record
  const ratio = path.peri / tidal
  const gas = world.surface.style === 'bands'
  // r_t scales as density^(-1/3). Compare with a denser inner layer.
  // Densities in g/cm³, layer fractions and passage count are illustrative.
  const density = (5.5134 * world.earthMasses) / world.earthRadii ** 3
  const coreLimit = Math.cbrt(Math.min(0.5, density / (gas ? 8 : 12)))
  const damage = ratio < coreLimit ? 'Tidal breakup' : ratio <= 1 ? 'Partial loss' : 'Intact'
  const passes = damage === 'Intact' ? 1 : 3
  const initial = eccentricAnomaly(path.mean, path.e)
  let lo = -1,
    hi = 1
  for (let i = 0; i < 48; i++) {
    const mid = (lo + hi) / 2
    if (passAngle(path.e, mid) < initial) lo = mid
    else hi = mid
  }
  const closest = time - (passDuration * (lo + hi)) / 2 + (initial > 0 ? 2 * passDuration : 0)
  const hit = closest + (passes - 1) * 2 * passDuration
  Object.assign(record, {
    pass: time,
    closest,
    passes,
    hit,
    gas,
    tidal,
    damage,
    ratio,
    coreSize: Math.cbrt(gas ? 0.12 : 0.32) * coreLimit,
    retire: damage === 'Tidal breakup' ? hit : Infinity,
  })
}

export function tidalStage(record, time) {
  if (record?.pass == null || time < record.pass) return
  const lap = Math.max(
    0,
    Math.min(record.passes - 1, Math.round((time - record.closest) / (2 * passDuration))),
  )
  const elapsed = time - record.closest - lap * 2 * passDuration
  const contact = Math.max(0, 1 - Math.abs(elapsed) / 2.6)
  const u = Math.min(1, Math.max(0, (elapsed + 2.3) / 3.6))
  const progress = lap + u * u * (3 - 2 * u)
  const deep = record.ratio < 0.8
  const depth = Math.min(1, Math.max(0, (1 - record.ratio) * 3))
  const stripped = Math.min(1, progress / (deep ? 2 : 3)) * depth
  const core = Math.max(0, (stripped - 0.75) * 4)
  const breaking = record.damage === 'Tidal breakup' && lap === 2
  const size =
    (1 - stripped * (1 - record.coreSize)) * (breaking ? Math.min(1, Math.max(0, -elapsed / 0.9)) : 1)
  return {
    lap,
    elapsed,
    size,
    core,
    breaking,
    stretch: contact * contact * (0.3 + 0.9 * depth),
    shedding: record.damage !== 'Intact' && elapsed > -2.6 && elapsed < 3.5,
  }
}

export function canGrow(event, time) {
  return (
    event?.mode === 'collapse' &&
    time >= event.epoch + diskReady &&
    event.remnant < event.mass * 128 &&
    !event.worlds.some((r) => r.pass != null && time < r.hit + 3.5)
  )
}

// Instantaneous addition of central mass without an impulse on the planets.
// Keep a common accelerated clock until a body enters the tidal demonstration.
export function increaseMass(event, worlds, time) {
  if (!canGrow(event, time)) return false
  event.remnant *= 2
  const adjusted = []
  for (const w of worlds) {
    const r = event.worlds[w.index]
    if (time >= r.retire || w.elements.illustrative || w.escaping || (event.assumed && !w.simulated)) continue
    const state = currentState(w, r, time)
    const path = conic(state, event.remnant)
    const scale = r.scale ?? displayScale(w, state.position)
    const tidal = tidalRadius(w, event.remnant)
    const previous = tidalStage(r, time)
    if (previous) {
      r.remaining = previous.size
      r.exposed = previous.core
    }
    Object.assign(r, {
      boost: time,
      state,
      path,
      scale,
      pass: undefined,
      hit: undefined,
      damage: r.remaining < 1 ? 'Partial loss' : 'Orbit contracted',
    })
    if (tidal && path.peri <= tidal) encounter(r, w, time, tidal)
    else adjusted.push(r)
  }
  if (adjusted.length) {
    const rate = Math.min(...adjusted.map((r) => (2 * Math.PI) / r.path.rate)) / 5
    for (const r of adjusted) r.rate = rate
  }
  return true
}

// Set the current position to apoapsis. The new transverse speed fixes the
// periapsis analytically, so an entire encounter can fall between two frames.
export function sendOnPass(event, world, time, penetration = 0.45) {
  if (!canPass(event, world, time) || !(penetration > 0)) return false
  const record = event.worlds[world.index]
  const { position, velocity } = currentState(world, record, time)
  const start = Math.hypot(...position)
  const tidal = tidalRadius(world, event.remnant)
  const peri = tidal * penetration
  if (peri >= start) return false
  const radial = position.reduce((sum, x, i) => sum + x * velocity[i], 0) / start ** 2
  const tangent = velocity.map((v, i) => v - radial * position[i])
  const speed = Math.sqrt((2 * solarMu * event.remnant * peri) / (start * (start + peri)))
  const path = conic(
    { position, velocity: tangent.map((x) => (x * speed) / Math.hypot(...tangent)) },
    event.remnant,
  )
  path.mean = -Math.PI
  record.path = path
  record.scale ??= displayScale(world, position)
  encounter(record, world, time, tidal)
  return true
}

export function eventTime(event, time, rate = daysPerSecond) {
  const launch = event.epoch + flashDelay
  return event.mode === 'nova' && time > launch ? launch + novaDays(time - launch) / rate : time
}

export function changedPosition(event, record, time) {
  if (!record?.path) return
  if (record.departing) return conicPosition(record.path, (time - event.epoch) * record.rate)
  if (event.mode === 'collapse') {
    if (time < (record.pass ?? record.boost)) return
    return conicPosition(record.path, elapsedDays(record, time))
  }
  if (time >= record.hit)
    return conicPosition(record.path, novaDays(time - event.epoch - flashDelay) - record.days)
}

export function outcome(record, time) {
  if (time >= record.retire)
    return record.retire === record.hit ? record.damage : 'Escaped · ' + record.damage
  if (record.departing) return record.damage
  if (time >= record.hit) return (record.path?.fate ?? 'Orbit uncertain') + ' · ' + record.damage
  if (time >= record.pass) {
    const { lap, elapsed, core, breaking } = tidalStage(record, time)
    const material = breaking
      ? 'Core breaking apart'
      : core
        ? 'Dense core exposed'
        : record.gas
          ? 'Gas streaming away'
          : lap
            ? 'Mantle stripping'
            : 'Crust fragmenting'
    return (
      'Pass ' +
      (lap + 1) +
      ' of ' +
      record.passes +
      ' · ' +
      (elapsed < -2.6 ? 'Falling inward' : elapsed > 2.6 ? 'Moving outward' : material)
    )
  }
  if (time >= record.boost) return 'Bound · ' + record.damage
  if (time >= record.flash) return 'Flash heating · shell approaching'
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

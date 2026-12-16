import { prepareWorlds, randomStream } from './planet-data.js'
import { periodDays } from './orbits.js'
import { createNursery } from './accretion.js'

const version = 'systems:1:'
const earthsPerSun = 332946
export const solarRadiusAU = 0.00465047

export function eligible(star) {
  if (star?.feature || star?.classification?.type === 'Pulsar') return false
  if (!star?.id || star.core || star.planets?.length || star.mode !== 'star' || star.event) return false
  return star.source === 'Simulation' || randomStream(version + 'include:' + star.id)() < 0.5
}

// Illustrative host defaults in solar units and K. Never overwrite the catalogue.
function hostModel(star) {
  const { type, family } = star.classification ?? {}
  let model = {
    M: [0.35, 0.4, 3400],
    K: [0.75, 0.75, 4600],
    F: [1.3, 1.4, 6500],
    A: [2, 2, 8500],
    B: [8, 4, 19000],
    O: [25, 9, 34000],
  }[family] ?? [1, 1, 5772]
  if (type === 'White dwarf') model = [0.6, 0.013, 10000]
  else if (/supergiant/i.test(type)) model = [15, 600, 3800]
  else if (/giant|Cepheid/i.test(type)) model = [3, 35, 4800]
  else if (type === 'RR Lyrae') model = [0.65, 5, 6500]
  return {
    mass: star.mass || model[0],
    solarRadii: star.solarRadii || model[1],
    temperature: star.temperature || model[2],
    assumed: ['mass', 'solarRadii', 'temperature'].filter((key) => !star[key]),
  }
}

export function hillRadius(a, b, mass) {
  return ((a.au + b.au) / 2) * Math.cbrt((a.earthMasses + b.earthMasses) / (3 * mass * earthsPerSun))
}

// Approximate mass and radius pairs spanning terrestrial to Jovian examples.
const examples = {
  rocky: [
    [0.11, 0.53],
    [0.82, 0.95],
    [1, 1],
    [2, 1.25],
  ],
  intermediate: [
    [3, 1.5],
    [5, 1.85],
    [7, 2.4],
    [9, 2.8],
  ],
  neptune: [
    [12, 3.4],
    [14.5, 4],
    [17, 3.88],
    [23, 4.6],
  ],
  giant: [
    [75, 8],
    [95, 9.14],
    [318, 11],
    [530, 12],
  ],
}

function createDiskSystem(star) {
  const host = { ...hostModel(star), seed: star.seed }
  const draw = randomStream('disk:' + star.seed)
  const orientation = randomStream('orientation:' + star.seed)
  // Each pressure maximum supplies a finite reservoir. Widths and heights
  // are independent so neighbouring rings seldom have the same spacing.
  const count = 3 + Math.floor(draw() * 3)
  const lanes = []
  let span = 0
  for (let i = 0; i < count; i++) {
    if (i) span += 0.65 + 1.3 * draw()
    lanes.push({ offset: span, density: 0.25 + 0.75 * draw() })
  }
  const edge = host.solarRadii * solarRadiusAU
  const unit = Math.max(12 * edge, 0.5 * edge * (host.temperature / (295 + draw() * 150)) ** 2)
  const records = []
  const inner = 0.79 + 0.13 * draw()
  const outer = 2.75 + 0.27 * draw()
  const richest = lanes.slice(0, -1).sort((a, b) => b.density - a.density)[0]
  for (const lane of lanes) {
    const orbit = inner + ((outer - inner) * lane.offset) / span
    const au = orbit * unit
    const temperature = Math.round(host.temperature * Math.sqrt(edge / (2 * au)) * (0.86 + 0.13 * draw()))
    const cold = temperature < 245
    const family =
      cold && lane.density > 0.86
        ? 'giant'
        : cold && lane.density > 0.67
          ? 'neptune'
          : lane.density > 0.68
            ? 'intermediate'
            : 'rocky'
    const options = examples[family]
    const [mass, radius] = options[Math.floor(draw() * options.length)]
    const budget = 0.5 + lane.density
    const fragments = lane === richest && lane.density > 0.53
    const record = {
      au,
      orbit,
      temperature,
      family,
      densityPeak: lane.density,
      earthMasses: mass * budget,
      earthRadii: radius * Math.cbrt(budget),
      volatiles: Math.max(0, Math.min(1, draw() * 0.85 + (340 - temperature) / 430)),
      simulated: true,
      tilt: (0.035 + 0.15 * orientation()) * (orientation() < 0.5 ? -1 : 1),
      node: orientation() * 2 * Math.PI,
      periAngle: orientation() * 2 * Math.PI,
      eccentricity: fragments ? 0.025 * draw() : 0.045 + 0.16 * draw(),
      rings: family === 'giant' && draw() < 0.45,
    }
    records.push(record)
    // Dense rings can fragment into two embryos. Start them on neighbouring
    // ellipses with different mean motions, and let gravity decide the outcome.
    if (fragments) {
      record.periAngle = 0
      const ratio = 1.055 + 0.055 * draw()
      const share = 0.12 + 0.22 * draw()
      const sibling = {
        ...record,
        orbit: orbit * ratio,
        au: au * ratio,
        sibling: true,
        earthMasses: record.earthMasses * share,
        earthRadii: record.earthRadii * Math.cbrt(share),
        eccentricity: 1 - 1 / ratio + 0.035 * (draw() - 0.5),
        rings: false,
      }
      record.earthMasses *= 1 - share
      record.earthRadii *= Math.cbrt(1 - share)
      records.push(sibling)
    }
  }
  records.forEach((p, i) => {
    const suffix = ' ' + String.fromCharCode(98 + i)
    p.days = periodDays(p.au, host.mass)
    p.name = star.name + suffix
    if (star.planetIdPrefix) p.id = star.planetIdPrefix + suffix
  })
  const worlds = prepareWorlds({ ...host, id: star.id }, records)
  return { host, worlds, simulated: true, nursery: createNursery(host, worlds, unit, draw) }
}

function generate(star) {
  const host = hostModel(star)
  const draw = randomStream(version + 'properties:' + (star.seed ?? star.id))
  const count = 1 + Math.floor(8 * draw() ** 1.8)
  const candidates = []
  let giants = 0
  for (let i = 0; i < count; i++) {
    const roll = draw()
    // Reserve a non-giant in every system. A 6% draw yields about 5% after this cap.
    const giant = roll >= 0.94 && giants < 2 && (i < count - 1 || giants < i)
    const family = giant
      ? 'giant'
      : roll < 0.5
        ? 'rocky'
        : roll < 0.8 || roll >= 0.94
          ? 'intermediate'
          : 'neptune'
    if (giant) giants++
    const options = examples[family]
    const [mass, radius] = options[Math.floor(draw() * options.length)]
    const scale = 0.91 + 0.18 * draw()
    candidates.push({
      family,
      earthMasses: mass * scale ** 3,
      earthRadii: radius * scale,
      eccentricity: 0.02 + 0.19 * draw() ** 2,
      tilt: (draw() - 0.5) * 0.36,
      rank: draw() + (giant ? 0.65 : family === 'neptune' ? 0.4 : 0),
    })
  }
  const records = []
  const edge = host.solarRadii * solarRadiusAU
  for (const candidate of candidates.sort((a, b) => a.rank - b.rank)) {
    const previous = records.at(-1)
    for (let attempt = 0; attempt < 12; attempt++) {
      const au = previous
        ? previous.au * (1.35 + 1.35 * draw() + attempt * 0.25)
        : Math.max(3 * edge, 0.035 * Math.sqrt(host.mass)) * (1 + 12 * draw() ** 2)
      const inner = au * (1 - candidate.eccentricity)
      if (inner <= edge + candidate.earthRadii * 0.00004264) continue
      if (
        previous &&
        (inner <= previous.au * (1 + previous.eccentricity) ||
          au - previous.au < 10 * hillRadius(previous, { ...candidate, au }, host.mass))
      )
        continue
      records.push({
        ...candidate,
        name: star.name + ' ' + String.fromCharCode(98 + records.length),
        simulated: true,
        volatiles: randomStream('water:' + star.id + ':' + records.length)(),
        au,
        days: periodDays(au, host.mass),
        spinDays: null,
        temperature: Math.round(host.temperature * Math.sqrt(edge / (2 * au)) * (0.83 + 0.17 * draw())),
      })
      break
    }
  }
  return { host, worlds: prepareWorlds({ ...host, id: star.id }, records), simulated: true }
}

// A committed event remembers whether the system was already discovered.
// A remnant never gets a fresh draw.
export function resolveSystem(star, enabled = true) {
  if (enabled && star.source === 'Simulation' && star.seed && !star.core)
    return (star.system ??= createDiskSystem(star))
  if (enabled && (star.mode === 'birth' || star.event?.simulatedSystem || eligible(star)))
    return generate(star)
  const host = star.binaryMass ? { mass: star.binaryMass } : undefined
  return { worlds: star.planets ?? [], simulated: false, host }
}

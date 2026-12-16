import { elements, periodDays } from './orbits.js'

// JPL J2000 elements (Table 2a), sidereal years, mean km, 10^24 kg and signed spin days.
const solar = [
  ['Mercury', 0.38709843, 0.20563661, 7.00559432, 0.2408467, 2439.4, 0.330103, 58.6462, 'mercury'],
  ['Venus', 0.72332102, 0.00676399, 3.39777545, 0.61519726, 6051.8, 4.86731, -243.018, 'venus_atmosphere'],
  ['Earth', 1.00000018, 0.01673163, -0.00054346, 1.0000174, 6371.0084, 5.97217, 0.99726968, 'earth_daymap'],
  ['Mars', 1.52371243, 0.09336511, 1.85181869, 1.8808476, 3389.5, 0.641691, 1.02595676, 'mars'],
  ['Jupiter', 5.20248019, 0.0485359, 1.29861416, 11.862615, 69911, 1898.125, 0.41354, 'jupiter'],
  ['Saturn', 9.54149883, 0.05550825, 2.49424102, 29.447498, 58232, 568.317, 0.44401, 'saturn'],
  ['Uranus', 19.18797948, 0.0468574, 0.77298127, 84.016846, 25362, 86.8099, -0.71833, 'uranus'],
  ['Neptune', 30.06952752, 0.00895439, 1.7700552, 164.79132, 24622, 102.4092, 0.67125, 'neptune'],
]
const perihelia = [
  77.45771895, 131.76755713, 102.93005885, -23.91744784, 14.27495244, 92.86136063, 172.43404441, 46.68158724,
]
const nodes = [
  48.33961819, 76.67261496, -5.11260389, 49.71320984, 100.29282654, 113.63998702, 73.96250215, 131.78635853,
]
const lunar = {
  type: 'Moon',
  style: 'rock',
  color: 0xbcb7b0,
  seed: 4.7,
  ice: 0,
  haze: 0,
  earthMasses: 0.0123,
  earthRadii: 0.2727,
  size: 0.2727,
  days: 27.32,
  eccentricity: 0.055,
  tilt: 0.0898,
}
export const solarWorlds = solar.map(
  ([name, au, eccentricity, inclination, years, km, mass, spinDays, map], i) => ({
    name,
    au,
    eccentricity,
    inclination,
    days: years * 365.25,
    earthRadii: km / 6371.0084,
    earthMasses: mass / 5.97217,
    massProvenance: 'Mass',
    spinDays,
    map,
    rings: name === 'Saturn',
    tilt: (inclination * Math.PI) / 180,
    node: (nodes[i] * Math.PI) / 180,
    periAngle: ((perihelia[i] - nodes[i]) * Math.PI) / 180,
    moon: name === 'Earth' ? lunar : null,
  }),
)

const properties = ['au', 'days', 'earthRadii', 'eccentricity', 'inclination', 'earthMasses', 'temperature']
export function archiveWorld(row, references) {
  const [
    name,
    au,
    days,
    earthRadii,
    eccentricity,
    inclination,
    earthMasses,
    temperature,
    massProvenance,
    method,
    flags = [],
    refs = [],
  ] = row
  const limits = {},
    sources = {}
  for (const [i, key] of properties.entries()) {
    limits[key] = flags[i] ?? null
    sources[key] = references[refs[i]] ?? null
  }
  return {
    name,
    au,
    days,
    earthRadii,
    eccentricity,
    inclination,
    earthMasses,
    temperature,
    massProvenance,
    method,
    limits,
    sources,
    spinDays: null,
    projected: method === 'Microlensing' || method === 'Imaging',
    estimatedRadius: !!sources.earthRadii?.endsWith('/pscp_calc.html'),
  }
}

// Separate streams keep appearance stable across orbital changes and catalogue reordering.
export function randomStream(key) {
  let seed = 2166136261
  for (let i = 0; i < key.length; i++) seed = Math.imul(seed ^ key.charCodeAt(i), 16777619)
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// For synchronous rotation and small eccentricity the tidal power per unit
// area scales as R³ e² n⁵. Use a relative index with fixed dissipation.
function tidalHeat(radius, eccentricity, days) {
  return (radius / 0.286) ** 3 * (eccentricity / 0.004) ** 2 * (1.77 / days) ** 5
}

// Satellites are properties of their parent. Their physical orbit informs
// heating while the display compresses distance and slows the motion.
export function formMoon(world, hillRadii, impact = 0, fraction = 0) {
  if (hillRadii <= 10) return null
  const draw = randomStream('moon:' + world.id + ':' + world.earthMasses)
  const distance = Math.min(0.38 * hillRadii, 4 + draw() * 12)
  const days = periodDays(distance * world.earthRadii * 0.0000426, world.earthMasses / 332946)
  const radius = Math.min(0.68, Math.cbrt(world.earthMasses * (impact ? 0.055 * fraction : 0.00015)))
  const eccentricity = 0.001 + draw() ** 2 * (impact ? 0.035 : 0.016)
  const heat = tidalHeat(radius, eccentricity, days)
  const water = world.volatiles * (impact ? 0.65 + 0.3 * impact : 1)
  const cold = world.temperature < 255 && water > 0.25
  const ocean = water > 0.47 && radius > 0.24 && world.temperature >= 270 && world.temperature < 322
  const molten = heat > 1.5 || world.temperature > 1300
  let shell
  if (cold) {
    // Without sustained resurfacing an old frozen crust preserves impact basins.
    const fractured = heat > 0.006
    const jets = heat > 0.05
    shell = {
      type: jets ? 'icy moon with ice jets' : fractured ? 'ice-covered ocean moon' : 'icy moon',
      style: fractured ? 'ice' : 'frost',
      color: fractured ? 0xaccde3 : 0xcbd6df,
      activity: jets ? 'ice' : null,
    }
  } else if (molten) {
    shell = { type: 'volcanic moon with lava flows', style: 'basalt', color: 0x9f6543, activity: 'lava' }
  } else if (ocean) {
    shell = { type: 'ocean moon', style: 'ocean', color: 0x348dc7, activity: null }
  } else {
    shell = { type: 'rocky moon', style: 'rock', color: draw() < 0.5 ? 0xb6a18d : 0xa8acb5, activity: null }
  }
  return {
    ...shell,
    earthRadii: radius,
    earthMasses: radius ** 3 * 0.62,
    days,
    eccentricity,
    seed: draw() * 93,
    haze: shell.style === 'ocean' ? 0.34 : 0.035,
    ice: cold ? 1 : 0,
    size: 0.18 + 0.12 * Math.min(1, radius / 0.45),
  }
}

function volcanism(world, style) {
  if (!world.simulated || (style !== 'terrain' && style !== 'ice')) return null
  const tides = tidalHeat(world.earthRadii, world.elements.e, world.elements.days)
  // Larger interiors retain heat longer. Impacts supply additional heat.
  const warmth = 0.32 * Math.min(1.6, world.earthRadii) + (world.impact != null ? 0.4 : 0)
  const heat = warmth + Math.min(1, tides) + 0.6 * randomStream('interior:' + world.id)()
  if (style === 'ice') return world.volatiles > 0.27 && heat > 0.56 ? 'ice' : null
  if (heat > 0.83 || world.temperature > 1250) return 'lava'
  return heat > 0.51 && world.volatiles > 0.08 ? 'gas' : null
}

export function surface(world, host) {
  // Catalogue IDs persist across visits. Created names start again in
  // each session, so include the repeatable birth seed for those systems.
  const key = host.seed ? world.id + ':' + host.seed : world.id
  const draw = randomStream('surface:1:' + key)
  const { earthMasses, limits = {}, elements } = world
  const size = limits.earthRadii ? null : world.earthRadii
  const density =
    size &&
    earthMasses &&
    !limits.earthMasses &&
    !world.estimatedRadius &&
    (world.massProvenance === 'Mass' || world.simulated)
      ? (5.5134 * earthMasses) / size ** 3
      : null
  const temp =
    (!limits.temperature && world.temperature) ||
    (elements.au && host.solarRadii && host.temperature
      ? host.temperature * Math.sqrt((0.00465 * host.solarRadii) / (2 * elements.au))
      : null)
  const hot = temp > 850
  const cold = temp > 0 && temp < 235
  const gas = size > 3 || (density && density < 2 && size > 1.5)
  // A volatile budget is part of the simulated disk. Never infer surface
  // water or life from an archive radius and equilibrium temperature.
  const water = world.simulated && temp >= 235 && temp <= 335 ? world.volatiles : 0
  const style = gas
    ? 'bands'
    : !size
      ? 'haze'
      : cold
        ? 'ice'
        : water > 0.72
          ? 'ocean'
          : water > 0.26
            ? 'continents'
            : 'terrain'
  // Always take the same draws, even if an impact changes the surface type.
  const paletteIndex = draw()
  const seed = draw() * 93
  const green = style === 'continents' && temp < 310 && draw() < 0.5
  const type = {
    bands: size >= 6 ? 'Gas giant' : 'Gas-rich planet',
    haze: 'Hazy planet',
    ice: 'Cold rocky planet',
    ocean: 'Ocean planet',
    continents: green
      ? 'Earth-like planet with simulated vegetation'
      : 'Earth-like planet with barren continents',
    terrain: hot ? 'Hot rocky planet' : 'Arid rocky planet',
  }[style]
  const palette = hot
    ? [0xf2ac67, 0xc55c42, 0xffce89]
    : cold
      ? temp < 155
        ? [0x6597bd, 0x8fbccc, 0x96a2d5]
        : [0x929ba4, 0xb1bbc5, 0x97989d]
      : gas
        ? [0xc98e67, 0x799bbd, 0xd0a37a]
        : [0xc77b51, 0xb96547, 0xbd9b71, 0xaf725b]
  return {
    style,
    type,
    activity: volcanism(world, style),
    green,
    density,
    color: palette[Math.floor(paletteIndex * palette.length)],
    seed,
    haze: (gas || !size ? 0.65 : 0.18) + draw() * 0.3,
    ice: cold ? 0.65 + draw() * 0.35 : temp && temp < 350 ? 0.38 : 0,
  }
}

// Keep even small worlds selectable at system scale. Inspection uses this
// same radius to frame the close-up, so small worlds still fill the view.
export const displayRadius = (radii) => 0.028 + 0.016 * Math.sqrt(Math.min(14, radii || 1))

function spaceOrbits(worlds) {
  // Reserve an annulus for each visible globe, moon orbit or ring. Share
  // the remaining field by log distance. Never feed these units into gravity.
  const extent = worlds.map((w) => w.radius * (w.moon ? (w.rings ? 3.55 : 2.8) : w.rings ? 2.26 : 1))
  const weights = worlds.slice(1).map((w, i) => {
    const ratio = w.elements.au / worlds[i].elements.au
    return 0.6 + Math.min(1.8, Math.log(ratio || 2))
  })
  const occupied = extent.reduce((sum, width) => sum + 2 * width, 0) - extent[0] - extent.at(-1)
  const free = Math.max(0.1 * weights.length, 2.34 - occupied)
  const total = weights.reduce((sum, weight) => sum + weight, 0)
  const gaps = weights.map((weight) => (free * weight) / total)
  let orbit = 0.74
  for (const [i, w] of worlds.entries()) {
    const before = gaps[i - 1] ?? Infinity
    const after = gaps[i] ?? Infinity
    if (i) orbit += extent[i - 1] + extent[i] + before
    w.orbit = orbit
    // Compress only the displayed radial excursion, leaving a gap even
    // when neighbouring ellipses have opposing apsides.
    w.excursion = 0.34 * Math.min(before, after)
  }
}

export function prepareWorlds(host, records) {
  const worlds = records
    .map((record) => ({
      ...record,
      id: record.id ?? host.id + ':planet:' + record.name,
      hostId: host.id,
      elements: elements(record, host.mass),
    }))
    .sort((a, b) => (a.elements.au ?? Infinity) - (b.elements.au ?? Infinity))
    .map((world, index) => {
      const draw = randomStream('motion:1:' + world.id)
      const appearance = surface(world, host)
      // A giant can also form a satellite from its own disk of material.
      if (world.simulated && appearance.style === 'bands' && randomStream('satellite:' + world.id)() < 0.6) {
        const hill = world.au * Math.cbrt(world.earthMasses / (3 * host.mass * 332946))
        world.moon = formMoon(world, hill / (world.earthRadii * 0.0000426))
      }
      return {
        ...world,
        index,
        surface: appearance,
        phase: world.map ? -0.43 - index * 2.4 : draw() * Math.PI * 2,
        tilt: world.tilt ?? (draw() - 0.5) * 0.08,
        node: world.node ?? randomStream('node:' + world.id)() * 2 * Math.PI,
        periAngle: world.periAngle ?? randomStream('apsis:' + world.id)() * 2 * Math.PI,
        illustrativeDays: 10 + 70 * draw(),
        illustrativeSpin: 0.6 + draw() * 3,
        radius: displayRadius(world.earthRadii),
        orbit: world.orbit ?? 1.66,
      }
    })
  // A forming disk already has a shared scale so genuine encounters can occur.
  if (worlds.length > 1 && !records[0].orbit) spaceOrbits(worlds)
  return worlds
}

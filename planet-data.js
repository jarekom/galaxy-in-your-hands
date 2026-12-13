import { elements } from './orbits.js'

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
export const solarWorlds = solar.map(
  ([name, au, eccentricity, inclination, years, km, mass, spinDays, map]) => ({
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

export function surface(world, host) {
  const draw = randomStream('surface:1:' + world.id)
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
    green,
    density,
    color: palette[Math.floor(draw() * palette.length)],
    seed: draw() * 93,
    haze: (gas || !size ? 0.65 : 0.18) + draw() * 0.3,
    ice: cold ? 0.65 + draw() * 0.35 : temp && temp < 350 ? 0.38 : 0,
  }
}

export const displayRadius = (radii) => 0.054 + 0.032 * Math.sqrt(Math.min(14, radii || 1))

export function prepareWorlds(host, records) {
  const worlds = records
    .map((record) => ({
      ...record,
      id: host.id + ':planet:' + record.name,
      hostId: host.id,
      elements: elements(record, host.mass),
    }))
    .sort((a, b) => (a.elements.au ?? Infinity) - (b.elements.au ?? Infinity))
    .map((world, index) => {
      const draw = randomStream('motion:1:' + world.id)
      return {
        ...world,
        index,
        surface: surface(world, host),
        phase: world.map ? -0.43 - index * 2.4 : draw() * Math.PI * 2,
        tilt: world.tilt ?? (draw() - 0.5) * 0.08,
        illustrativeDays: 10 + 70 * draw(),
        illustrativeSpin: 0.6 + draw() * 3,
        radius: displayRadius(world.earthRadii),
        orbit: world.orbit ?? 1.66,
      }
    })
  // Reserve room for the enlarged globes, then apportion the rest by log distance.
  if (worlds.length > 1 && !records[0].orbit) {
    let span = 0
    const offsets = worlds.map(({ elements }, i) => {
      if (i) {
        const ratio = elements.au / worlds[i - 1].elements.au
        span += 0.26 + Math.min(1.6, Math.log(ratio || 2)) * 0.28
      }
      return span
    })
    worlds.forEach((world, i) => {
      world.orbit = 0.79 + (2.24 * offsets[i]) / span
    })
  }
  return worlds
}

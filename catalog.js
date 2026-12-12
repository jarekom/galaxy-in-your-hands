import { Vector3, Color } from 'three'

import { m31, milkyWay } from './morphology.js'

const rad = Math.PI / 180
export const M31 = 'Andromeda'
export const MW = 'Milky Way'

// Approximate disk-plane intersection of a J2000 sightline. We know
// angular coordinates in M31, not a separate distance to every star.
export function andromedaPoint(ra, dec) {
  const a = (ra - 10.6847083) * rad,
    d = dec * rad,
    d0 = 41.26875 * rad
  const east = Math.cos(d) * Math.sin(a)
  const north = Math.sin(d) * Math.cos(d0) - Math.cos(d) * Math.sin(d0) * Math.cos(a)
  const forward = Math.sin(d) * Math.sin(d0) + Math.cos(d) * Math.cos(d0) * Math.cos(a)
  const { pa, inclination: i } = m31
  const major = east * Math.sin(pa) + north * Math.cos(pa)
  const minor = north * Math.sin(pa) - east * Math.cos(pa)
  return new Vector3(major, minor / Math.cos(i), 0).multiplyScalar(
    m31.distance / m31.kpcPerUnit / (forward + minor * Math.tan(i)),
  )
}

// ICRS to Galactic rotation (ESA Gaia). Put the Galactic centre at zero,
// with the Sun on the negative x-axis. One scene unit represents 250 pc.
export function galacticPoint(ra, dec, pc) {
  const x = pc * Math.cos(dec * rad) * Math.cos(ra * rad)
  const y = pc * Math.cos(dec * rad) * Math.sin(ra * rad)
  const z = pc * Math.sin(dec * rad)
  return new Vector3(
    -0.0548755604 * x - 0.8734370902 * y - 0.4838350155 * z - 8122,
    0.4941094279 * x - 0.44482963 * y + 0.7469822445 * z,
    -0.867666149 * x - 0.1980763734 * y + 0.4559837762 * z,
  ).divideScalar(1000 * milkyWay.kpcPerUnit)
}

export function fromGalactic(lon, lat, pc) {
  const r = pc * Math.cos(lat * rad)
  return new Vector3(r * Math.cos(lon * rad) - 8122, r * Math.sin(lon * rad), pc * Math.sin(lat * rad))
    .divideScalar(1000 * milkyWay.kpcPerUnit)
}

const solar = [
  ['Mercury', 0.3871, 87.97, 0.383, 'mercury'],
  ['Venus', 0.7233, 224.7, 0.949, 'venus_atmosphere'],
  ['Earth', 1, 365.256, 1, 'earth_daymap'],
  ['Mars', 1.5237, 686.98, 0.532, 'mars'],
  ['Jupiter', 5.2029, 4332.59, 11.21, 'jupiter'],
  ['Saturn', 9.537, 10759.2, 9.45, 'saturn'],
  ['Uranus', 19.189, 30688.5, 4.01, 'uranus'],
  ['Neptune', 30.07, 60182, 3.88, 'neptune'],
]

function planets(rows) {
  const order = ([, au, days]) => au || (days ? (days / 365.25) ** (2 / 3) : Infinity)
  return [...rows]
    .sort((a, b) => order(a) - order(b))
    .map(([name, au, days, earthRadii, map], index) => ({
      name,
      au,
      days,
      earthRadii,
      map,
      index,
      gas: earthRadii > 3,
      rings: name === 'Saturn',
      radius: 0.054 + 0.032 * Math.sqrt(Math.min(14, earthRadii || 1)),
      orbit: 0.79 + (rows.length === 1 ? 0.87 : (2.24 * index) / (rows.length - 1)),
      phase: 0.43 + index * 2.4,
      tilt: 0.04 * Math.sin(index * 3.7),
      color: [0x78bdff, 0xfd956a, 0xfac892, 0x92c8ac, 0x98a8ff][index % 5],
    }))
}

export function andromedaStars(rows) {
  const counts = new Map()
  for (const [id] of rows) counts.set(id, (counts.get(id) ?? 0) + 1)
  return rows.map(([id, ra, dec, value, extra, lggs, flag]) => {
    const variable = !flag
    const v1 = variable && extra === 579568
    return {
      name: v1 ? 'M31-V1' : counts.get(id) > 1 ? 'PAndromeda ' + extra : id,
      point: andromedaPoint(ra, dec),
      aliases: variable
        ? [id, 'PAndromeda ' + extra, ...(v1 ? ['Hubble V1', 'V1', 'Hubble variable number one'] : [])]
        : [lggs && 'LGGS ' + lggs, 'RSG ' + id],
      kind: variable ? 'Cepheid variable' : 'Red supergiant candidate',
      source: variable ? 'PAndromeda' : 'Massey et al.',
      period: variable ? value : null,
      temperature: variable ? null : value,
      tint: variable ? '#ffdfae' : '#ff975b',
      brightness: v1
        ? 1
        : variable
          ? Math.min(0.96, 0.18 + value / 65)
          : Math.min(1, 0.15 + (extra - 3.95) * 0.64),
      // Illustrative event options only. Luminosity is not a measured mass.
      outcome: variable ? null : extra >= 5.05 ? 'collapse' : 'nova',
    }
  })
}

const extraNames = {
  71683: 'Alpha Centauri A',
  71681: 'Alpha Centauri B',
  70890: 'Alpha Centauri C',
  8102: 'Tau Ceti',
  16537: 'Epsilon Eridani',
  113357: '51 Pegasi',
  32349: 'Sirius A',
}
const spectra = {
  O: '#8bbcff',
  B: '#a3caff',
  A: '#d2e5ff',
  F: '#fff4d8',
  G: '#ffdc98',
  K: '#ffae69',
  M: '#ff804d',
}
export function milkyWayStars(hyg, hosts, variables = []) {
  const sun = {
    name: 'Sun',
    aliases: ['Sol', 'Solar System', 'The Sun'],
    pc: 0,
    point: galacticPoint(0, 0, 0),
    source: 'Solar System',
    kind: 'G2 V',
    tint: '#ffe4a2',
    brightness: 1,
    planets: planets(solar),
    mass: 1,
    temperature: 5772,
  }
  const stars = [sun],
    identifiers = new Map()
  for (const [id, hip, hd, gl, bf, proper, ra, dec, pc, mag, spec] of hyg) {
    const ids = [hip && 'HIP ' + hip, hd && 'HD ' + hd, gl, bf, 'HYG ' + id].filter(Boolean)
    const star = {
      name: proper === 'p Eridani' ? proper + ' ' + gl.slice(-1) : proper || extraNames[hip] || ids[0],
      aliases: [...ids, extraNames[hip]],
      pc,
      point: galacticPoint(ra, dec, pc),
      source: 'HYG',
      kind: spec || 'Star',
      brightness: Math.max(0.12, Math.min(1, 1 - mag * 0.11)),
      outcome: /I[ab]/.test(spec) && !spec.includes('III') ? (/Ia/.test(spec) ? 'collapse' : 'nova') : null,
    }
    for (const key of ids) if (!identifiers.has(key)) identifiers.set(key, star)
    stars.push(star)
  }
  for (const [name, hip, hd, ra, dec, pc, spec, mass, temp, worlds] of hosts) {
    let host = identifiers.get(hip) ?? identifiers.get(hd) ?? identifiers.get(name)
    if (!host || host.planets) {
      host = {
        name,
        aliases: [hip, hd],
        pc,
        point: galacticPoint(ra, dec, pc),
        kind: spec || 'Planet host',
        source: 'NASA Exoplanet Archive',
        brightness: 0.46,
      }
      stars.push(host)
    }
    if (host.name.startsWith('HIP ') || host.name.startsWith('HD ')) host.name = name
    host.aliases.push(name)
    host.planets = planets(worlds)
    host.temperature = temp
    host.mass = mass
    host.outcome = null
  }
  for (const [id, a, b, pc, value, label] of variables) {
    const cepheid = typeof value === 'number'
    const gaia = 'Gaia DR3 ' + id
    stars.push({
      name: label || gaia,
      aliases: [gaia, id],
      pc,
      point: cepheid ? fromGalactic(a, b, pc) : galacticPoint(a, b, pc),
      kind: cepheid ? 'Classical Cepheid' : 'RR Lyrae · ' + value,
      source: cepheid ? 'Skowron et al. · WISE' : 'Li et al. · Gaia DR3',
      period: cepheid ? value : null,
      tint: cepheid ? '#ffdfa9' : '#b6daff',
      brightness: cepheid ? 0.88 : 0.65,
      survey: true,
    })
  }
  for (const star of stars) {
    star.tint ??= spectra[star.kind[0]] ?? '#ffe8bf'
    star.kind = star.kind.replace(/\.+$/, '') || 'Star'
  }
  return stars
}

export function buildCatalogue(andromeda, hyg, hosts, variables) {
  return [andromedaStars(andromeda), milkyWayStars(hyg, hosts, variables)].map((stars, i) => {
    const name = i ? MW : M31
    stars.forEach((s, index) =>
      Object.assign(s, { index, galaxy: name, mode: 'star', start: 0, color: new Color(s.tint) }),
    )
    const core = {
      name: i ? 'Sagittarius A*' : 'M31*',
      aliases: i ? ['Sgr A*'] : ['Andromeda core'],
      galaxy: name,
      mode: 'collapse',
      kind: 'Supermassive black hole',
      point: new Vector3(),
      start: -10,
    }
    return {
      name, stars: [...stars, core], core,
      unit: i ? 0.0025 : 0.06,
      kpcPerUnit: (i ? milkyWay : m31).kpcPerUnit,
    }
  })
}

import { Vector3, Color } from 'three'
import { archiveWorld, prepareWorlds, solarWorlds } from './planet-data.js'
import { appearance, classify } from './classification.js'
import { linkFeatures } from './featured.js'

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


export function andromedaStars(rows) {
  const counts = new Map()
  for (const [id] of rows) counts.set(id, (counts.get(id) ?? 0) + 1)
  return rows.map(([id, ra, dec, value, extra, lggs, flag]) => {
    const variable = !flag
    const v1 = variable && extra === 579568
    return {
      id: M31 + (variable ? ':pandromeda:' + extra : ':massey:' + id),
      classification: classify('', { variability: variable ? 'Cepheid' : null, candidate: !variable }),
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
export function milkyWayStars(hyg, hosts, variables = []) {
  const sun = {
    id: MW + ':solar:Sun',
    spectrum: 'G2 V',
    name: 'Sun',
    aliases: ['Sol', 'Solar System', 'The Sun'],
    pc: 0,
    point: galacticPoint(0, 0, 0),
    source: 'Solar System',
    kind: 'G2 V',
    tint: '#ffe4a2',
    brightness: 1,
    solarRadii: 1,
    mass: 1,
    temperature: 5772,
  }
  sun.planets = prepareWorlds(sun, solarWorlds)
  const stars = [sun],
    identifiers = new Map()
  for (const [id, hip, hd, gl, bf, proper, ra, dec, pc, mag, spec] of hyg) {
    const ids = [hip && 'HIP ' + hip, hd && 'HD ' + hd, gl, bf, 'HYG ' + id].filter(Boolean)
    const star = {
      id: MW + ':hyg:' + id,
      spectrum: spec,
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
  if (hosts.version != null && hosts.version !== 2) throw Error('Unsupported planet catalogue version')
  const { references = [] } = hosts
  for (const [name, hip, hd, ra, dec, pc, spec, mass, temp, worlds, radius, limits = [], refs = []] of hosts.hosts ?? hosts) {
    let host = identifiers.get(hip) ?? identifiers.get(hd) ?? identifiers.get(name)
    if (!host || host.planets) {
      host = {
        id: MW + ':archive:' + name,
        spectrum: spec,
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
    host.aliases.push(host.name, name, hip, hd)
    if (host.name.startsWith('HIP ') || host.name.startsWith('HD ')) host.name = name
    host.archiveSpectrum = spec
    if (!host.spectrum && spec) host.kind = host.spectrum = spec
    host.temperature = limits[2] ? null : temp
    host.mass = limits[0] ? null : mass
    host.solarRadii = limits[1] ? null : radius
    host.stellarLimits = limits
    host.stellarSources = refs.map(index => references[index] ?? null)
    host.planets = prepareWorlds(host, worlds.map(row => archiveWorld(row, references)))
    host.outcome = null
  }
  for (const [id, a, b, pc, value, label] of variables) {
    const cepheid = typeof value === 'number'
    const gaia = 'Gaia DR3 ' + id
    stars.push({
      id: MW + ':gaia:' + id,
      classification: classify('', { variability: cepheid ? 'Cepheid' : 'RR Lyrae' }),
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
    star.kind = star.kind.replace(/\.+$/, '') || 'Star'
  }
  return stars
}

export function buildCatalogue(andromeda, hyg, hosts, variables) {
  const m31Stars = andromedaStars(andromeda)
  const mwStars = milkyWayStars(hyg, hosts, variables)
  linkFeatures(mwStars)
  for (const s of mwStars) {
    if (s.feature?.binary?.hole) {
      // Keep the HYG sightline, updating only the distance from the Sun.
      const sun = mwStars[0].point
      s.pc = 2220
      s.point.sub(sun).setLength(s.pc / (1000 * milkyWay.kpcPerUnit)).add(sun)
    }
  }
  // Approximate J2000 sightline from the XMM designation, projected like the other M31 targets.
  m31Stars.push({
    id: M31 + ':3xmm:J004301.4+413017', name: '3XMM J004301.4+413017',
    aliases: ['3X J0043', 'M31 pulsar', 'Andromeda pulsar', 'X-ray pulsar'],
    point: andromedaPoint(10.75583, 41.50472), source: 'Esposito et al. · XMM-Newton',
    kind: 'X-ray pulsar', brightness: 0.9, spinSeconds: 1.2,
  })
  mwStars.push({
    id: MW + ':psr:J0534+2200', name: 'Crab Pulsar', aliases: ['PSR B0531+21', 'PSR J0534+2200'],
    point: fromGalactic(184.56, -5.78, 2000), pc: 2000, source: 'Lewandowski et al.',
    kind: 'Pulsar', brightness: 1,
  }, {
    id: MW + ':psr:J0835-4510', name: 'Vela Pulsar', aliases: ['PSR B0833-45', 'PSR J0835-4510'],
    point: galacticPoint(128.83606, -45.17643, 287), pc: 287, source: 'SIMBAD · CDS',
    kind: 'Pulsar', brightness: 1,
  })
  return [m31Stars, mwStars].map((stars, i) => {
    const name = i ? MW : M31
    stars.forEach((s, index) => {
      // The archive supplies PSR identifiers but no spectral classes for these hosts.
      if (/^PSR [BJ]\d/.test(s.name)) s.kind = 'Pulsar'
      if (s.kind === 'Pulsar' || s.kind === 'X-ray pulsar')
        s.classification = { ...classify(), type: 'Pulsar' }
      s.classification ??= classify(s.spectrum)
      s.appearance = appearance(s.classification)
      s.tint ??= s.appearance.tint
      Object.assign(s, { index, galaxy: name, mode: 'star', start: 0, color: new Color(s.tint) })
    })
    const core = {
      id: name + ':core',
      source: 'Galactic nucleus',
      core: true,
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

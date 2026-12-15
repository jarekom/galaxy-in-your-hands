import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildCatalogue, galacticPoint, andromedaPoint, M31, MW } from '../catalog.js'
import { destinations, findDestinations } from '../destinations.js'
import { resolveSystem } from '../systems.js'
import { canTransform } from '../session.js'
import { objectFact, starLabel } from '../classification.js'
import { binaryOffset } from '../companions.js'

const read = (name) => JSON.parse(readFileSync(new URL('../public/' + name + '.json', import.meta.url)))
const galaxies = buildCatalogue(read('andromeda'), read('hyg'), read('hosts'), read('variables'))
const entries = destinations(galaxies)
const lookup = (q, scope) => findDestinations(entries, q, scope)[0]

test('catalogue IDs are unique and independent of rendering order', () => {
  const ids = entries.filter(e => e.star).map(e => (e.planet ?? e.star).id)
  assert.ok(ids.every(Boolean))
  assert.equal(new Set(ids).size, ids.length)
  const rows = read('hyg').slice(0, 2)
  const star = buildCatalogue([], rows, [])[1].stars[1]
  const reordered = buildCatalogue([], rows.reverse(), [])[1].stars[2]
  assert.equal(star.id, reordered.id)
  assert.notEqual(star.index, reordered.index)
  const host = lookup('Proxima Centauri').star
  assert.equal(host.spectrum, 'M5Ve')
  assert.equal(host.archiveSpectrum, 'M5.5 V')
  assert.equal(lookup('HIP 70890 b').planet, lookup('Proxima b').planet)
  assert.equal(lookup('Proxima b').planet.hostId, host.id)
})

test('type queries agree with the catalogue and galaxy filters', () => {
  assert.equal(lookup('Aldebaran').star.classification.type, 'Red giant')
  assert.equal(lookup('yellow stars').star, lookup('Sun').star)
  assert.equal(lookup('white dwarf').star.classification.type, 'White dwarf')
  assert.equal(lookup('red giants', M31), undefined)
  assert.equal(lookup('supergiants', M31).star.classification.candidate, true)
  assert.equal(lookup('red supergiant candidates').star.galaxy, M31)
  assert.equal(lookup('Cepheids', MW).star.classification.variability, 'Cepheid')
  assert.equal(lookup('RR Lyrae').star.classification.variability, 'RR Lyrae')
  assert.equal(lookup('forming stars'), undefined)
  assert.equal(lookup('supernova remnants'), undefined)
  const cygnus = lookup('Cygnus X-1').star
  assert.deepEqual(findDestinations(entries, 'black holes').map(e => e.star), [galaxies[0].core, cygnus, galaxies[1].core])
  assert.equal(lookup('black hole', MW).star, cygnus)
})

test('featured stops reuse catalogue hosts and never draw random planets or start stellar events', () => {
  const stops = findDestinations(entries, 'featured systems')
  assert.equal(stops.length, 7)
  assert.equal(new Set(stops.map(e => e.star.id)).size, stops.length)
  for (const { star } of stops) {
    assert.equal(lookup(star.feature.name).star, star)
    assert.equal(resolveSystem(star).simulated, false)
    assert.equal(canTransform(star), false)
    assert.equal(objectFact(star), star.feature.fact)
  }
  assert.equal(lookup('triple star').star, lookup('HIP 71683').star)
  assert.equal(lookup('Alpha Centauri B').star.feature, lookup('Alpha Centauri').star.feature)
  assert.equal(lookup('HD 226868').star.pc, 2220)
  assert.equal(lookup('PDS 70').star.mode, 'star')
  assert.equal(findDestinations(entries, 'binary systems').length, 4)
  const pair = lookup('Kepler-16').star
  assert.ok(Math.abs(resolveSystem(pair).host.mass - 0.89225) < 1e-8)
  assert.equal(pair.mass, 0.6897)
  assert.ok(pair.planets[0].elements.au > 0.7)
})

test('stellar pairs orbit their common centre and repeat after one period', () => {
  for (const name of ['Kepler-16', 'Kepler-47', 'Cygnus X-1', 'Alpha Centauri']) {
    const star = lookup(name).star
    const pair = star.feature.binary
    const primary = pair.primary ?? star.mass
    const start = binaryOffset(pair, star.mass, 0)
    const midway = binaryOffset(pair, star.mass, 0.5)
    const end = binaryOffset(pair, star.mass, 1)
    assert.ok(Math.hypot(start.x - end.x, start.y - end.y) < 1e-10)
    assert.ok(Math.hypot(start.x - midway.x, start.y - midway.y) > pair.separation)
    assert.ok(Math.abs(primary * start.fraction - pair.secondary * (1 - start.fraction)) < 1e-10)
  }
})

test('pulsar searches find observed neutron stars and preserve archive planets', () => {
  const pulsars = findDestinations(entries, 'pulsar')
  assert.equal(pulsars.length, 7)
  assert.deepEqual(findDestinations(entries, 'neutron stars'), pulsars)
  assert.equal(findDestinations(entries, 'pulsars', MW).length, 6)
  assert.equal(lookup('pulsar', M31).name, '3XMM J004301.4+413017')
  assert.match(objectFact(lookup('pulsar', M31).star), /1.2 seconds/)
  assert.equal(lookup('PSR B0531+21').name, 'Crab Pulsar')
  assert.equal(lookup('J0835-4510').name, 'Vela Pulsar')
  assert.equal(lookup('PSR B1257+12').star.planets.length, 3)
  for (const {star, planet} of pulsars) {
    assert.ok(!planet && !star.event && !canTransform(star))
    assert.match(starLabel(star), /pulsar/i)
    assert.equal(resolveSystem(star).simulated, false)
  }
})

test('the atlas contains survey positions and unique labels within each galaxy', () => {
  for (const { stars, core } of galaxies) {
    assert.equal(new Set(stars.map((s) => s.name)).size, stars.length)
    assert.ok(stars.every((s) => Number.isFinite(s.point.length())))
    assert.equal(core.point.length(), 0)
    assert.ok(stars.some((s) => s.outcome === 'collapse'))
    assert.ok(stars.some((s) => s.outcome === 'nova'))
  }
  const m31 = galaxies[0].stars
  assert.equal(m31.filter((s) => s.period).length, 2686)
  assert.equal(m31.filter((s) => s.temperature).length, 7543)
  assert.ok(m31.every((s) => !s.planets))
  assert.ok(galaxies[1].stars.length > 15000)
  assert.equal(entries.filter((e) => e.planet && !e.planet.map).length, 6449)
})

test('coordinate transforms preserve local distances and point the Sun towards the Galactic centre', () => {
  assert.ok(andromedaPoint(10.6847083, 41.26875).length() < 1e-9)
  assert.ok(galacticPoint(266.4051, -28.936175, 8122).length() < 0.001)
  const sun = lookup('Sol').star
  for (const s of galaxies[1].stars)
    if (s.pc) assert.ok(Math.abs(s.point.distanceTo(sun.point) * 250 - s.pc) < 0.001)
})

test('identifiers and aliases map to their physical hosts', () => {
  assert.equal(lookup('hip32349').star, lookup('sirius').star)
  assert.equal(lookup('hd 48915').name, 'Sirius')
  assert.equal(lookup('alpha centauri a').name, 'Rigil Kentaurus')
  assert.equal(lookup('pAndromeda 579568').star, lookup('Hubble V1').star)
  assert.equal(lookup('PSO J010.3637+41.1696').name, 'M31-V1')
  assert.equal(lookup('M31').name, M31)
  assert.equal(lookup('M31*').star, galaxies[0].core)
  assert.equal(lookup('Sgr A*').star, galaxies[1].core)
  assert.equal(lookup('Proxima b').star, lookup('Proxima Centauri').star)
  assert.equal(lookup('GJ 1061').star, lookup('GJ 1061 b').star)
  assert.equal(lookup('TRAPPIST-1e').planet.name, 'TRAPPIST-1 e')
  assert.equal(lookup('Kepler-22b').star.name, 'Kepler-22')
  assert.equal(lookup('Earth', M31), undefined)
  assert.equal(lookup('M31-V1', MW), undefined)
  assert.equal(lookup('unlisted destination'), undefined)
})

test('the outer Milky Way has searchable survey stars in every quadrant', () => {
  const distant = galaxies[1].stars.filter(s => s.survey)
  assert.ok(distant.some(s => s.kind === 'Classical Cepheid' && s.period > 0))
  assert.ok(distant.some(s => s.kind.includes('RR Lyrae')))
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
    const quadrant = distant.filter(({ point: p }) =>
      sx * p.x > 0 && sy * p.y > 0 && Math.hypot(p.x, p.y) > 32)
    assert.ok(quadrant.length > 1000)
    const star = quadrant[0]
    assert.equal(lookup(star.aliases[0]).star, star)
  }
})

test('simulations preserve all archive systems, aliases and catalogue totals', () => {
  assert.equal(lookup('TRAPPIST-1').star.planets.length, 7)
  const known = galaxies[1].stars.filter(s => s.planets)
  assert.equal(known.length, 4841)
  for (const host of known) assert.equal(resolveSystem(host).worlds, host.planets)
  for (const star of galaxies[0].stars) {
    resolveSystem(star)
    assert.equal(star.planets, undefined)
  }
  assert.equal(lookup('planets', M31), undefined)
})

test('every Solar System planet has its own destination, orbital data and local texture', () => {
  const sun = lookup('solar system').star
  assert.deepEqual(
    sun.planets.map((p) => p.name),
    ['Mercury', 'Venus', 'Earth', 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune'],
  )
  for (const planet of sun.planets) {
    assert.equal(lookup(planet.name).planet, planet)
    assert.equal(lookup(planet.name).star, sun)
    assert.ok(planet.days > 0 && planet.au > 0)
    assert.equal(
      readFileSync(new URL('../public/solar/' + planet.map + '.jpg', import.meta.url)).readUInt16BE(0),
      0xffd8,
    )
  }
})

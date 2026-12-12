import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildCatalogue, galacticPoint, andromedaPoint, M31, MW } from '../catalog.js'
import { destinations, findDestinations } from '../destinations.js'

const read = (name) => JSON.parse(readFileSync(new URL('../public/' + name + '.json', import.meta.url)))
const galaxies = buildCatalogue(read('andromeda'), read('hyg'), read('hosts'), read('variables'))
const entries = destinations(galaxies)
const lookup = (q, scope) => findDestinations(entries, q, scope)[0]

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

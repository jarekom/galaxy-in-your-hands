import test from 'node:test'
import assert from 'node:assert/strict'
import { eligible, resolveSystem, hillRadius, solarRadiusAU } from '../systems.js'
import { createSession } from '../session.js'
import { destinations, discover, findDestinations } from '../destinations.js'
import { objectFact } from '../classification.js'
import { Vector3 } from 'three'
import { createPlanets } from '../planets.js'

const star = (i) => ({ id: 'test:' + i, name: 'Test ' + i, mode: 'star', source: 'HYG' })
test('inclusion, multiplicity, types and packing over 10,000 fixed IDs', () => {
  const types = { rocky: 0, intermediate: 0, neptune: 0, giant: 0 }
  let included = 0,
    total = 0
  for (let i = 0; i < 10000; i++) {
    const s = star(i)
    if (i % 2) s.classification = { type: 'Red supergiant candidate' }
    const { host, worlds, simulated } = resolveSystem(s)
    if (!simulated) {
      assert.equal(worlds.length, 0)
      continue
    }
    included++
    assert.ok(worlds.length >= 1 && worlds.length <= 8)
    assert.ok(worlds.filter((p) => p.family === 'giant').length <= 2)
    assert.ok(worlds.some((p) => p.family !== 'giant'))
    assert.ok(host.assumed.includes('mass'))
    assert.equal(s.planets, undefined)
    for (const [index, p] of worlds.entries()) {
      types[p.family]++
      total++
      assert.ok(p.simulated && p.temperature > 0 && p.days > 0)
      assert.ok(p.eccentricity >= 0.02 && p.eccentricity <= 0.21 && Math.abs(p.tilt) <= 0.18)
      const inner = p.au * (1 - p.eccentricity)
      assert.ok(inner > solarRadiusAU * host.solarRadii + p.earthRadii * 0.00004264)
      if (!index) continue
      const prev = worlds[index - 1]
      assert.ok(inner > prev.au * (1 + prev.eccentricity))
      assert.ok(p.au - prev.au >= 10 * hillRadius(prev, p, host.mass))
    }
  }
  assert.ok(included >= 4800 && included <= 5200)
  assert.ok(total / included < 4)
  for (const [key, expected] of Object.entries({ rocky: 0.5, intermediate: 0.3, neptune: 0.15, giant: 0.05 }))
    assert.ok(Math.abs(types[key] / total - expected) < 0.025)
})

test('cores and remnants never draw, creating a star seeds its system before maturity', () => {
  const session = createSession()
  const created = session.beginBirth('Andromeda', 1)
  assert.equal(eligible(created), false)
  const initial = resolveSystem(created)
  assert.ok(initial.worlds.length)
  session.advanceBirths(62, () => {})
  assert.deepEqual(resolveSystem(created), initial)
  assert.equal(eligible(created), true)
  assert.equal(eligible({ ...created, core: true }), false)
  assert.equal(eligible({ ...created, mode: 'nova' }), false)
  assert.equal(eligible({ ...created, mode: 'collapse' }), false)
  assert.deepEqual(resolveSystem(created, false).worlds, [])
})

test('revisiting a simulated host after an event rebuilds its worlds from search IDs', () => {
  const stars = Array.from({ length: 10 }, (_, i) => star(i))
  const host = stars.find(eligible)
  const galaxy = { name: 'Andromeda', stars }
  const entries = destinations([galaxy])
  const first = resolveSystem(host)
  const planet = first.worlds[0]
  assert.equal(findDestinations(entries, planet.name).length, 0)
  discover(entries, galaxy, host, first.worlds)
  const [match] = findDestinations(entries, planet.name, galaxy.name)
  assert.equal(match.planet.id, planet.id)
  assert.equal(match.planet.surface, undefined)
  assert.match(objectFact(host, planet), /Simulated/)
  assert.equal(findDestinations(entries, planet.name, 'Milky Way').length, 0)
  stars.reverse()
  for (const other of stars) resolveSystem(other)
  const session = createSession()
  session.preview(host, 'nova', 0)
  session.confirm(host, 'nova', 200, 1)
  const event = session.commit(host, 2, true)
  assert.equal(event.worlds.length, first.worlds.length)
  assert.ok(event.worlds[0].state.velocity.every(Number.isFinite))
  assert.equal(eligible(host), false)
  assert.deepEqual(resolveSystem(match.star), first)
  assert.equal(host.planets, undefined)
})

test('one bounded mesh pool follows orbital tracks, clears rings and hides at overview', () => {
  const renderer = createPlanets()
  const host = { fx: { object: { position: new Vector3() } } }
  const view = { x: 0.5, y: 0.1 }
  const update = (worlds) => renderer.update(host, worlds, 10, view, 1, null)
  const systems = Array.from({ length: 50 }, (_, i) => resolveSystem(star(i)).worlds)
  const largest = systems.reduce((a, b) => (a.length > b.length ? a : b))
  update(largest.map((p) => ({ ...p, rings: true })))
  const pool = [...renderer.object.children]
  assert.equal(pool.length, largest.length * 2)
  for (const worlds of systems) {
    update(worlds)
    assert.equal(renderer.object.children.length, pool.length)
    assert.equal(renderer.object.visible, !!worlds.length)
    for (const { index } of worlds) {
      const track = pool[index * 2]
      const mesh = pool[index * 2 + 1]
      assert.equal(mesh.children[0].visible, false)
      const local = mesh.position
        .clone()
        .sub(track.position)
        .applyQuaternion(track.quaternion.clone().invert())
      assert.ok(Math.abs(local.divide(track.scale).length() - 1) < 1e-10)
    }
  }
  update([])
  assert.equal(renderer.object.visible, false)
})

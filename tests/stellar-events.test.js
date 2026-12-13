import test from 'node:test'
import assert from 'node:assert/strict'
import { Vector3 } from 'three'
import { createPlanets } from '../planets.js'
import { buildCatalogue } from '../catalog.js'
import { conic, conicPosition, escapeDays, periodDays, solarMu, stateAt } from '../orbits.js'
import { available } from '../session.js'
import { destinations, findDestinations } from '../destinations.js'
import { prepareWorlds } from '../planet-data.js'
import {
  canPass,
  changedPosition,
  damageBand,
  eventTime,
  intercepted,
  outcome,
  sendOnPass,
  shellRadius,
  stellarEvent,
} from '../stellar-events.js'

const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) < tol, a + ' vs ' + b)
const same = (a, b) => a.forEach((x, i) => near(x, b[i]))
const sun = buildCatalogue([], [], [])[1].stars[0]
const worlds = sun.planets
const earth = worlds[2]

test('equal-mass replacement preserves every orbit including Earth', () => {
  const event = stellarEvent(sun, { worlds }, 'collapse', 3)
  assert.equal(event.remnant, 1)
  for (const time of [3, 40, 6000]) {
    for (const [i, world] of worlds.entries()) {
      const record = event.worlds[i]
      assert.deepEqual(record.state, stateAt(world, 3))
      assert.equal(changedPosition(event, record, time), undefined)
      assert.deepEqual(stateAt(world, eventTime(event, time)), stateAt(world, time))
      assert.ok(available({ event }, world, time))
    }
  }
})

test('symmetric mass loss preserves position and velocity across all three energy branches', () => {
  const state = { position: [1, 0, 0], velocity: [0, Math.sqrt(solarMu), 0] }
  for (const [mass, fate] of [
    [0.6, 'Bound'],
    [0.5, 'Marginal'],
    [0.4, 'Escaping'],
  ]) {
    const path = conic(state, mass)
    assert.equal(path.fate, fate)
    same(conicPosition(path, 0), state.position)
    same(path.h, [0, 0, state.velocity[1]])
    same(
      conicPosition(path, 0.001).map((x, i) => (x - state.position[i]) / 0.001),
      state.velocity.map((x, i) => (i === 0 ? -solarMu * mass * 0.0005 : x)),
    )
    if (mass > 0.5) same(conicPosition(path, (2 * Math.PI) / path.rate), state.position)
    else near(Math.hypot(...conicPosition(path, escapeDays(path, 4))), 4)
  }
})

test('eccentric phase can change the outcome, and damage does not determine the orbit', () => {
  const [world] = prepareWorlds({ mass: 1, id: 's' }, [
    { ...earth, eccentricity: 0.6, days: periodDays(1, 1), au: 1 },
  ])
  world.phase = 0
  const peri = stateAt(world, 0)
  const apo = stateAt(world, world.days * 5)
  assert.equal(conic(peri, 0.4).fate, 'Escaping')
  assert.equal(conic(apo, 0.4).fate, 'Bound')
  world.phase = Math.PI
  const event = stellarEvent(sun, { worlds: [world] }, 'nova', 0)
  const record = event.worlds[0]
  assert.equal(record.path.fate, 'Bound')
  assert.equal(record.damage, 'Possible atmosphere loss')
  assert.equal(record.retire, Infinity)
  same(changedPosition(event, record, record.hit), stateAt(world, eventTime(event, record.hit)).position)
})

test('physical fluence, moving front crossings, qualitative limits and the 10 solar mass example', () => {
  const event = stellarEvent(sun, { worlds }, 'nova', 10)
  assert.equal(event.mass, 1)
  assert.equal(event.remnant, 0.4)
  assert.equal(event.massive, false)
  const example = stellarEvent({ mass: 10 }, { worlds: [] }, 'nova', 0)
  assert.equal(example.remnant, 1.4)
  assert.equal(example.kinetic, 1e44)
  assert.equal(example.radiation, 1e42)
  near(example.speed, Math.sqrt(2e44 / (8.6 * 1.98847e30)), 1e-6)
  near(intercepted(1e42, 1, 1) / intercepted(1e42, 1, 2), 4)
  for (const [i, r] of event.worlds.entries()) {
    assert.ok(r.flash < r.hit)
    near(shellRadius(event, r.hit), r.scale * r.shellAU)
    near(Math.hypot(...stateAt(worlds[i], eventTime(event, r.hit)).position), r.shellAU)
    assert.equal(r.path.fate, 'Escaping')
    assert.ok(Number.isFinite(r.retire))
  }
  assert.equal(event.worlds[0].damage, 'Breakup')
  assert.equal(event.worlds[2].damage, 'Possible atmosphere loss')
  assert.equal(event.worlds[4].damage, 'Heated')
  for (const missing of [{ earthRadii: null }, { massProvenance: 'Msini' }, { limits: { earthMasses: 1 } }])
    assert.equal(damageBand({ ...earth, ...missing }, event, 0.01, 0.01), 'Heating possible')
  const [unknown] = prepareWorlds(sun, [{ name: 'X' }])
  const record = stellarEvent(sun, { worlds: [unknown] }, 'nova', 0).worlds[0]
  assert.equal(record.path, undefined)
  assert.ok(available({ event: { worlds: [record] } }, unknown, 500))
})

test('close, grazing and wide passes have frame-independent fates and only change their target', () => {
  for (const [ratio, damage] of [
    [0.45, 'Tidal breakup'],
    [0.92, 'Partial loss'],
    [2, 'Intact'],
  ]) {
    const event = stellarEvent(sun, { worlds }, 'collapse', 0)
    const other = structuredClone(event.worlds[1])
    assert.equal(canPass(event, earth, 1), false)
    assert.ok(sendOnPass(event, earth, 10, ratio))
    assert.equal(sendOnPass(event, earth, 11), false)
    const record = event.worlds[2]
    same(changedPosition(event, record, 10), stateAt(earth, 10).position)
    near(Math.hypot(...changedPosition(event, record, record.hit)), ratio * record.tidal)
    for (const dt of [1 / 120, 2.7, 50]) {
      for (let t = 10; t < record.hit; t += dt) {
        assert.ok(available({ event }, earth, t))
        assert.ok(changedPosition(event, record, t).every(Number.isFinite))
      }
      assert.equal(available({ event }, earth, record.hit + dt), ratio >= 0.7)
      assert.ok(outcome(record, record.hit + dt).includes(damage))
    }
    assert.deepEqual(event.worlds[1], other)
  }
})

test('retired targets disappear from normal search and suggestions even after leaving', () => {
  const galaxies = buildCatalogue([], [], [])
  const host = galaxies[1].stars[0]
  const entries = destinations(galaxies)
  host.event = stellarEvent(host, { worlds: host.planets }, 'nova', 10)
  const time = host.event.worlds[2].retire
  for (const query of ['', 'Earth', 'planets']) {
    const hasEarth = (t) => findDestinations(entries, query, '', t).some((e) => e.name === 'Earth')
    assert.ok(hasEarth(time - 0.01))
    assert.ok(!hasEarth(time))
  }
  assert.equal(findDestinations(entries, 'Sol', '', time)[0].star, host)
})

test('the pooled scene clears debris, stale tracks, damage and selection after an event', () => {
  const scene = createPlanets()
  const host = { mass: 1, mode: 'star', start: 0, fx: { object: { position: new Vector3() } } }
  const [world] = prepareWorlds(host, [{ ...earth, map: null, au: 1, days: periodDays(1, 1) }])
  const draw = (time) => scene.update(host, [world], time, { x: 0, y: 0 }, 1, null)
  draw(0)
  const [orbit, planet] = scene.object.children
  host.mode = 'nova'
  host.event = stellarEvent(host, { worlds: [world] }, host.mode, 0)
  const [record] = host.event.worlds
  draw(record.hit - 0.000001)
  const before = planet.position.clone()
  assert.ok(orbit.visible && planet.visible)
  draw(record.hit)
  assert.ok(before.distanceTo(planet.position) < 1e-6)
  assert.equal(orbit.visible, false)
  assert.ok(planet.material.uniforms.damage.value > 0)
  draw(record.retire + 1)
  assert.equal(planet.visible, false)
  scene.release()
  assert.equal(scene.object.children.length, 2)
  host.mode = 'collapse'
  host.event = stellarEvent(host, { worlds: [world] }, host.mode, 0)
  assert.ok(sendOnPass(host.event, world, 8))
  draw(15.5)
  assert.ok(planet.scale.x > planet.scale.y)
  assert.equal(planet.material.uniforms.damage.value, 0)
  draw(16.1)
  assert.equal(planet.visible, false)
  const fragments = scene.object.children.find((o) => o.isPoints)
  assert.ok(fragments.geometry.attributes.position.count <= 420)
  let disposed = false
  fragments.geometry.addEventListener('dispose', () => {
    disposed = true
  })
  draw(20)
  assert.ok(disposed)
  assert.equal(scene.object.children.length, 2)
  delete host.event
  host.mode = 'star'
  draw(21)
  assert.ok(planet.visible && orbit.visible)
  assert.equal(planet.scale.x, world.radius)
  assert.equal(planet.material.uniforms.light.value, 1)
})

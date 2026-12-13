import test from 'node:test'
import assert from 'node:assert/strict'
import { Vector3 } from 'three'
import { createSession, available } from '../session.js'
import { resolveSystem } from '../systems.js'
import { stateAt, solarMu } from '../orbits.js'
import { formationAt, accretedSize, readyAt } from '../formation.js'
import { destinations, discover, findDestinations } from '../destinations.js'
import { createPlanets } from '../planets.js'
import { objectFact } from '../classification.js'
import { stellarEvent, outcome } from '../stellar-events.js'

function create(seed) {
  const session = createSession(seed)
  const star = session.beginBirth('Andromeda', 0)
  const system = resolveSystem(star)
  const advance = (age) => session.advanceBirths(star.start + age, () => {})
  return { ...system, star, session, advance }
}

test('ignition peaks before clearing, embryos accrete in motion and tracks follow the rotating disk', () => {
  assert.equal(formationAt(11).flare, 0)
  assert.ok(formationAt(12.1).flare > 0.9)
  assert.ok(formationAt(15).flare < 0.01)
  const { star, worlds, nursery, advance } = create(2)
  const scene = createPlanets()
  star.fx = { object: { position: new Vector3() } }
  function draw(age) {
    advance(age)
    scene.update(star, worlds, star.start + age, { x: 0, y: 0 }, 1, null)
  }
  draw(22)
  const planet = scene.object.children.find((o) => o.isMesh)
  const initial = planet.position.clone()
  const mass = nursery.bodies[1].mass
  assert.ok(mass > 0)
  assert.equal(planet.scale.x, accretedSize(22, worlds[0]) * worlds[0].radius)
  draw(25)
  assert.ok(planet.position.distanceTo(initial) > 0.5)
  assert.ok(nursery.bodies[1].mass > mass)
  assert.ok(scene.object.children.find((o) => o.isLine).visible)
  const disk = scene.object.children.find((o) => o.isGroup)
  const lane = disk.children[0].material.uniforms.lanes.value[0]
  assert.equal(lane.z, worlds[0].densityPeak)
  assert.equal(lane.w, Math.atan2(planet.position.y, planet.position.x))
  for (const w of worlds) assert.equal(accretedSize(readyAt(w.index), w), 1)
  const gaps = worlds.slice(1).map((p, i) => p.orbit - worlds[i].orbit)
  assert.ok(Math.max(...gaps) > 1.3 * Math.min(...gaps))
  scene.release()
})

test('a glancing impact after disk clearing conserves mass and momentum and retires only the lost world', () => {
  const { star, worlds, nursery, advance } = create(2)
  const galaxy = { name: star.galaxy, stars: [star] }
  const entries = destinations([galaxy])
  discover(entries, galaxy, star, worlds)
  advance(60)
  const total = (key) => nursery.bodies.reduce((sum, b) => sum + b.mass * (key ? b[key] : 1), 0)
  const before = [total(), total('vx'), total('vy')]
  const orbits = worlds.map((w) => w.au)
  advance(80)
  for (const [i, k] of [null, 'vx', 'vy'].entries()) assert.ok(Math.abs(total(k) - before[i]) < 1e-13)
  const lost = worlds.find((p) => p.lost)
  const survivor = worlds.find((p) => p.impact)
  assert.match(lost.lost, /Merged/)
  assert.ok(survivor.moon && survivor.rings)
  assert.ok(worlds.some((w, i) => !w.lost && !w.impact && Math.abs(w.au - orbits[i]) > 1e-6))
  assert.equal(available(star, lost, 81), false)
  assert.equal(findDestinations(entries, lost.name, '', 81).length, 0)
  assert.equal(findDestinations(entries, survivor.name, '', 81).length, 1)
  const event = stellarEvent(star, resolveSystem(star), 'collapse', 81)
  const prior = event.worlds[lost.index]
  assert.ok(prior.previousLoss)
  assert.equal(outcome(prior, 82), lost.lost)
  assert.match(objectFact(star, survivor), /debris rings · one moon/)
})

test('skipping, revisiting, and irregular frame intervals converge to the same settled system', () => {
  const a = create(3),
    b = create(3)
  a.advance(12)
  a.session.skipBirth(a.star, 15)
  a.advance(60)
  for (let age = 0; age < 100; age += 0.38) b.advance(age)
  a.advance(100)
  assert.ok(a.nursery.settled)
  assert.equal(a.nursery.tick, b.nursery.tick)
  assert.equal(resolveSystem(a.star).worlds, a.worlds)
  for (const [i, w] of a.worlds.entries()) {
    const other = b.worlds[i]
    assert.equal(w.lost, other.lost)
    if (w.lost) continue
    assert.deepEqual(stateAt(w, a.star.start + 100), stateAt(other, b.star.start + 100))
    assert.notDeepEqual(stateAt(w, a.star.start + 100), stateAt(w, a.star.start + 102))
  }
})

test('scattering can eject planets and the stellar reflex motion is included', () => {
  const { worlds, nursery, advance } = create(156)
  advance(70)
  const [star, b] = nursery.bodies
  assert.ok(Math.hypot(star.vx, star.vy) > 0)
  const state = stateAt(b.world, 71)
  assert.ok(Math.abs(state.position[0] - (b.x - star.x)) < 1e-10)
  assert.ok(Math.abs(state.velocity[1] - (b.vy - star.vy)) < 1e-10)
  let outward = false
  for (let age = 71; age <= 600; age++) {
    advance(age)
    for (const body of nursery.bodies.slice(1)) {
      const { escapeState: s } = body.world
      if (!s) continue
      const r = Math.hypot(...s.position)
      const v = Math.hypot(...s.velocity)
      assert.ok(v * v * r >= 2 * solarMu * star.mass)
      if (s.position[0] * s.velocity[0] + s.position[1] * s.velocity[1] > 0) outward = true
    }
  }
  assert.ok(outward)
  assert.ok(worlds.some((w) => w.lost === 'Escaped'))
})

test('the same disk produces the same simulated types, including volatile-rich and dry worlds', () => {
  const styles = new Set()
  for (let seed = 0; seed < 25; seed++) {
    const { star, worlds } = create(seed)
    assert.deepEqual(worlds, create(seed).worlds)
    for (const w of worlds) {
      styles.add(w.surface.style)
      assert.ok(objectFact(star, w).includes(w.surface.type))
      if (w.surface.style === 'ice') assert.ok(w.temperature < 235)
      if (w.surface.style === 'ocean') assert.ok(w.volatiles > 0.72)
    }
  }
  assert.deepEqual(styles, new Set(['ice', 'terrain', 'continents', 'ocean', 'bands']))
})

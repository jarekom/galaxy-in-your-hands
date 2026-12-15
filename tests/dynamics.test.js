import test from 'node:test'
import assert from 'node:assert/strict'
import { buildCatalogue } from '../catalog.js'
import { createSession } from '../session.js'
import { resolveSystem } from '../systems.js'
import * as physics from '../accretion.js'
import { stateAt } from '../orbits.js'
import { createPlanets } from '../planets.js'
import { Vector3 } from 'three'
import { planetRows } from '../inspector.js'
import { prepareWorlds } from '../planet-data.js'

test('a planet shades its rings and moon, and an intervening planet can eclipse a close-up', () => {
  const star = { id: 'eclipse', mass: 1, fx: { object: { position: new Vector3() } } }
  const worlds = prepareWorlds(star, [1, 2].map((au) => ({
    name: String(au), au, earthRadii: 1, tilt: 0, node: 0, periAngle: 0, rings: true,
  })))
  const [inner, outer] = worlds
  inner.phase = outer.phase = 0
  outer.moon = { ...buildCatalogue([], [], [])[1].stars[0].planets[2].moon, axisAU: 1, position: [1, 0, 0] }
  const scene = createPlanets(false)
  const draw = () => scene.update(star, worlds, 0, { x: 1, y: -0.25 }, 1, outer)
  draw()
  const [, hidden, , planet] = scene.object.children
  const [ring, moon] = planet.children
  const uniforms = (mesh) => mesh.material.uniforms
  assert.equal(hidden.visible, false)
  assert.equal(uniforms(planet).blockerCount.value, 1)
  assert.equal(uniforms(moon).blockerCount.value, 2)
  assert.equal(uniforms(ring).blockerCount.value, 2)
  assert.ok(uniforms(planet).ringCentre.value.w > 0)
  assert.notEqual(uniforms(ring).blockers.value, uniforms(hidden.children[0]).blockers.value)
  inner.phase = Math.PI / 2
  outer.moon.position = [0, 1, 0]
  outer.rings = false
  draw()
  for (const mesh of [planet, moon]) {
    assert.equal(uniforms(mesh).blockerCount.value, 0)
    assert.equal(uniforms(mesh).ringCentre.value.w, 0)
  }
  scene.release()
})

test('a nearby massive neighbour perturbs the inner orbit before contact', () => {
  function run(mass) {
    const star = { id: 'pair', mass: 1, solarRadii: 1 }
    star.planets = prepareWorlds(star, [
      { name: 'b', au: 1, earthMasses: 1, earthRadii: 1, tilt: 0, node: 0, periAngle: 0 },
      { name: 'c', au: 1.16, earthMasses: mass, earthRadii: 8, tilt: 0.025, node: 0, periAngle: 0 },
    ])
    for (const w of star.planets) w.phase = 0
    const system = physics.openOrbits(star, resolveSystem(star), 0)
    physics.advanceOrbits(system, 0.8)
    return system.worlds[0].elements
  }
  const isolated = run(0),
    perturbed = run(250)
  assert.ok(Math.abs(perturbed.au - isolated.au) > 1e-4)
  assert.ok(perturbed.e > isolated.e + 0.001)
})

test('a host with missing mass keeps a finite illustrative orbit with speed control', () => {
  const star = { id: 'unknown', mass: null }
  star.planets = prepareWorlds(star, [{ name: 'b', au: 2, days: 300 }])
  const system = physics.openOrbits(star, resolveSystem(star), 5)
  assert.equal(system.dynamics.reflex, null)
  const w = system.worlds[0],
    start = w.phase
  system.dynamics.speed = 4
  physics.advanceOrbits(system, 6)
  assert.equal(Object.fromEntries(planetRows(w, 6)).Orbit, 'Illustrative')
  assert.ok(Math.abs(w.phase - start - (2 * Math.PI * 4) / 15) < 1e-10)
})

test('an atlas visit moves Earth visibly and lets the Sun and Moon respond without editing the catalogue', () => {
  const sun = buildCatalogue([], [], [])[1].stars[0]
  const original = structuredClone(sun.planets)
  const system = physics.openOrbits(sun, resolveSystem(sun), 5)
  const earth = system.worlds[2]
  const start = stateAt(earth, 5).position
  const moon = earth.moon.position.slice()
  const sunStart = [...system.dynamics.reflex]
  physics.advanceOrbits(system, 9)
  const end = stateAt(earth, 9).position
  assert.ok(Math.hypot(...end.map((v, i) => v - start[i])) > 0.3)
  assert.notDeepEqual(earth.moon.position, moon)
  assert.notDeepEqual(system.dynamics.reflex, sunStart)
  assert.ok(system.dynamics.bodies.some((b) => b.parent?.world === earth && b.mass > 0))
  assert.deepEqual(sun.planets, original)
  assert.ok(system.worlds.every((w) => w.basis && Number.isFinite(w.elements.e)))
  const rows = Object.fromEntries(planetRows(earth, 9))
  assert.match(rows['Distance now'], /AU/)
  assert.equal(rows['Moon orbit'], '27.32 d')
  const rate = earth.rate
  system.dynamics.speed = 4
  physics.advanceOrbits(system, 10)
  assert.equal(earth.rate, rate * 4)
  const before = stateAt(earth, 10)
  const resumed = physics.openOrbits(sun, resolveSystem(sun), 100)
  physics.advanceOrbits(resumed, 100)
  assert.deepEqual(stateAt(resumed.worlds[2], 100), before)
})

test('sub-tick frames advance smoothly at quarter speed without changing the gravity steps', () => {
  const star = { id: 'slow', mass: 1 }
  star.planets = prepareWorlds(star, [{ name: 'b', au: 1, tilt: 0, eccentricity: 0 }])
  const system = physics.openOrbits(star, resolveSystem(star), 0)
  system.dynamics.speed = 0.25
  const world = system.worlds[0]
  let last = stateAt(world, 0).position
  for (let i = 1; i <= 144; i++) {
    physics.advanceOrbits(system, i / 144)
    const position = stateAt(world, i / 144).position
    const step = Math.hypot(...position.map((x, j) => x - last[j]))
    assert.ok(Math.abs(step - 2 * Math.PI / (60 * 144)) < 1e-6)
    last = position
  }
  assert.equal(system.dynamics.tick, 15)
})

test('a glancing encounter changes both trajectories, spin, size and volatile budgets while conserving momentum', () => {
  const session = createSession(4)
  const star = session.beginBirth('Andromeda', 0)
  const { worlds, nursery: n } = resolveSystem(star)
  const advance = (age) => session.advanceBirths(star.start + age, () => {})
  advance(60)
  const before = structuredClone(worlds)
  const totals = () =>
    ['mass', 'vx', 'vy', 'vz'].map((k) =>
      n.bodies.reduce((s, b) => s + b.mass * (k === 'mass' ? 1 : b[k]), 0),
    )
  const previous = totals()
  advance(61)
  totals().forEach((v, i) => assert.ok(Math.abs(v - previous[i]) < 1e-13))
  const pair = worlds.filter((w) => w.scar)
  assert.equal(pair.length, 2)
  for (const w of pair) {
    const initial = before[w.index]
    assert.equal(w.scar.kind, 'Hit and run')
    assert.ok(!w.lost)
    assert.notEqual(w.earthRadii, initial.earthRadii)
    assert.notEqual(w.volatiles, initial.volatiles)
    assert.ok(Math.abs(w.au - initial.au) > 1e-6)
    assert.ok(Number.isFinite(w.spinDays))
  }
  advance(90)
  assert.ok(pair.every((w) => !w.lost))
  assert.equal(n.changes, 1)
})

test('a merger is shown at surface contact, with a shrinking impactor, a crater and temporary ejecta', () => {
  const session = createSession(2)
  const star = session.beginBirth('Andromeda', 0)
  const { worlds } = resolveSystem(star)
  star.fx = { object: { position: new Vector3() } }
  const scene = createPlanets(false)
  function draw(age) {
    session.advanceBirths(age + 1, () => {})
    scene.update(star, worlds, age + 1, { x: 0, y: 0 }, 1, null)
    return scene.encounter
  }
  const near = draw(70.6)
  assert.equal(near.caption, 'Close approach')
  assert.ok(near.a.position.distanceTo(near.b.position) >= near.a.scale.x + near.b.scale.x - 1e-9)
  const { a, b, debris, caption } = draw(70.8)
  assert.equal(caption, 'Merger')
  assert.ok(Math.abs(a.position.distanceTo(b.position) - a.scale.x - b.scale.x) < 1e-8)
  assert.ok(Math.abs(debris.position.distanceTo(a.position) - a.scale.x) < 1e-8)
  const size = b.scale.x
  draw(71.4)
  assert.ok(b.visible && b.scale.x < size && a.material.uniforms.basin.value > 0)
  draw(76)
  assert.ok(!b.visible && !debris.parent)
  assert.equal(a.material.uniforms.basin.value, 1)
  scene.release()
})

test('after ignition the clock advances through growth and 3D orbits keep interacting after clearing', () => {
  const session = createSession(3)
  const star = session.beginBirth('Andromeda', 2)
  const { worlds, nursery } = resolveSystem(star)
  for (const age of [11.9, 12, 12.05, 13, 20, 61, 120]) session.advanceBirths(star.start + age, () => {})
  assert.equal(star.mode, 'star')
  const active = worlds.filter((w) => !w.lost)
  assert.ok(active.some((w) => Math.abs(w.tilt) > 0.04))
  assert.ok(active.some((w) => w.elements.e > 0.04))
  const tick = nursery.tick
  session.advanceBirths(star.start + 122, () => {})
  assert.equal(nursery.tick, tick + 120)
})

test('a moon stripped from a planet stays in the gravity calculation without orbiting it on screen', () => {
  const s = createSession(12)
  const star = s.beginBirth('Andromeda', 0)
  const { worlds, nursery } = resolveSystem(star)
  const outer = worlds[4]
  assert.ok(outer.moon)
  s.advanceBirths(123, () => {})
  assert.equal(outer.moon, null)
  assert.ok(nursery.bodies.some((b) => b.detached && b.mass > 0 && !b.parent))
})

test('the first few births show a range of stellar families in a repeatable order', () => {
  for (let i = 0; i < 40; i++) {
    const s = createSession(i)
    const types = Array.from({ length: 5 }, () => s.beginBirth('Andromeda', 0).classification.family)
    assert.equal(new Set(types).size, 5)
  }
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { Vector3 } from 'three'
import { createPlanets } from '../planets.js'
import { birthModel, formationAt, growth, maturity, readyAt } from '../formation.js'
import { createSession, available, canTransform } from '../session.js'
import { resolveSystem } from '../systems.js'
import { destinations, discover, findDestinations } from '../destinations.js'

test('seeded births span stellar types, favour low masses and keep their planets', () => {
  const samples = Array.from({ length: 100 }, (_, i) => birthModel(i))
  assert.ok(new Set(samples.map((s) => s.appearance.tint)).size >= 4)
  assert.ok(samples.filter((s) => s.mass < 1).length > 65)
  for (const model of samples) assert.deepEqual(model, birthModel(model.seed))
  for (const skip of [true, false]) {
    const session = createSession(42)
    const star = session.beginBirth('Andromeda', 0)
    const initial = resolveSystem(star)
    assert.deepEqual(initial, resolveSystem(createSession(42).beginBirth('Andromeda', 0)))
    assert.ok(!canTransform(star))
    if (skip) session.skipBirth(star, 8)
    const mature = []
    session.advanceBirths(skip ? 8 : maturity + 2, (s) => mature.push(s))
    assert.deepEqual(mature, [star])
    assert.ok(canTransform(star))
    assert.deepEqual(resolveSystem(star), initial)
  }
})

test('growth controls selection, discovery and a single set of timeline cues', () => {
  const session = createSession(1)
  const star = session.beginBirth('Milky Way', 1)
  const galaxy = { name: star.galaxy, stars: [star] }
  const entries = destinations([galaxy])
  const { worlds } = resolveSystem(star)
  discover(entries, galaxy, star, worlds)
  for (const world of worlds) {
    const age = readyAt(world.index)
    assert.equal(growth(3, world.index), 0)
    assert.ok(growth(age - 3, world.index) > 0)
    assert.equal(growth(age, world.index), 1)
    for (const delta of [-1, 0]) {
      const time = star.start + age + delta
      assert.equal(available(star, world, time), delta === 0)
      assert.equal(findDestinations(entries, world.name, '', time).length, delta === 0 ? 1 : 0)
    }
  }
  const cues = []
  const mature = []
  for (const age of [-1, 0, 3, 5, 9, 12, 13, 18, 50, 60, 70]) {
    session.advanceBirths(
      age + star.start,
      (s) => mature.push(s),
      (s, cue) => cues.push(cue),
    )
    assert.equal(canTransform(star), formationAt(age).mature)
  }
  assert.deepEqual(cues, ['birth', 'accretion', 'ignition'])
  assert.deepEqual(mature, [star])
  assert.deepEqual(findDestinations(entries, 'forming stars'), [])
})

test('disk and orbits share an inclined frame, reduced motion holds the dust still, and maturity releases it', () => {
  const session = createSession(5)
  const star = session.beginBirth('Andromeda', 0)
  star.fx = { object: { position: new Vector3() } }
  const { worlds } = resolveSystem(star)
  const scene = createPlanets(false, true)
  const draw = (age, y = 0) => scene.update(star, worlds, star.start + age, { x: 0, y }, 1, null)
  draw(3)
  const disk = scene.object.children.find((c) => c.isGroup)
  const track = scene.object.children.find((c) => c.isLine)
  const mesh = scene.object.children.find((c) => c.isMesh)
  nearTilt(scene.object.rotation.x, (-35 * Math.PI) / 180)
  assert.equal(disk.parent, track.parent)
  assert.equal(mesh.visible, false)
  draw(24, 0.4)
  nearTilt(scene.object.rotation.x, 0.4 - (35 * Math.PI) / 180)
  assert.equal(disk.children[0].material.uniforms.motion.value, 0)
  assert.ok(mesh.visible && mesh.scale.x < worlds[0].radius)
  assert.equal(track.visible, false)
  draw(50)
  assert.ok(track.visible && disk.parent)
  session.advanceBirths(star.start + maturity, () => {})
  draw(60)
  assert.equal(disk.parent, null)
  assert.equal(mesh.scale.x, worlds[0].radius)
  function nearTilt(a, b) {
    assert.ok(Math.abs(a - b) < 1e-10)
  }
})

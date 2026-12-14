import test from 'node:test'
import assert from 'node:assert/strict'
import { Vector3 } from 'three'
import { createSession, available } from '../session.js'
import { resolveSystem } from '../systems.js'
import { stateAt, solarMu } from '../orbits.js'
import { formationAt, accretedSize, readyAt } from '../formation.js'
import { destinations, discover, findDestinations } from '../destinations.js'
import { createPlanets } from '../planets.js'
import { formMoon } from '../planet-data.js'
import { objectFact } from '../classification.js'
import { stellarEvent, outcome } from '../stellar-events.js'

function create(seed) {
  const session = createSession(seed)
  const star = session.beginBirth('Andromeda', 0)
  const system = resolveSystem(star)
  const advance = (age) => session.advanceBirths(star.start + age, () => {})
  return { ...system, star, session, advance }
}

test('created worlds remember their birth seed through impacts and replays', () => {
  const first = create(2)
  const seeds = system => system.worlds.map(w => w.surface.seed)
  const original = seeds(first)
  assert.deepEqual(seeds(create(2)), original)
  assert.notEqual(seeds(create(5))[0], original[0])
  first.advance(90)
  assert.ok(first.worlds.some(w => w.impact))
  assert.deepEqual(seeds(first), original)
})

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
  assert.ok(objectFact(star, survivor).includes('debris rings · ' + survivor.moon.type))
})

test('a satellite needs orbital space and its surface responds to water, temperature and tidal heating', () => {
  const giant = { id: 5, earthMasses: 150, earthRadii: 9, temperature: 288, volatiles: 0.85 }
  assert.equal(formMoon(giant, 8), null)
  const warm = formMoon(giant, 100)
  assert.equal(warm.type, 'ocean moon')
  assert.deepEqual(formMoon(giant, 100), warm)
  assert.equal(formMoon({ ...giant, volatiles: 0.05 }, 100).type, 'rocky moon')
  const cold = { ...giant, temperature: 110 }
  assert.equal(formMoon(cold, 100).type, 'ice-covered ocean moon')
  const frozen = formMoon({ ...cold, id: 0 }, 100)
  assert.equal(frozen.type, 'icy moon')
  assert.notEqual(frozen.style, formMoon(cold, 100).style)
  assert.equal(formMoon(cold, 11).activity, 'ice')
  const close = formMoon(giant, 11)
  assert.ok(close.days < warm.days)
  assert.equal(close.activity, 'lava')
})

test('planet activity is described on the parent and limited to solid simulated surfaces', () => {
  const labels = { lava: 'lava flows', ice: 'ice volcanoes', gas: 'volcanic gas vents' }
  const seen = new Set()
  for (let seed = 0; seed < 25; seed++) {
    const { star, worlds } = create(seed)
    for (const w of worlds) {
      const { activity, style } = w.surface
      if (!activity) continue
      assert.equal(style, activity === 'ice' ? 'ice' : 'terrain')
      assert.ok(objectFact(star, w).includes(labels[activity]))
      seen.add(activity)
    }
  }
  assert.deepEqual(seen, new Set(Object.keys(labels)))
})

test('planets and moons share one surface program across both detail levels', () => {
  const { star, worlds, advance } = create(2)
  advance(90)
  star.fx = { object: { position: new Vector3() } }
  const programs = new Set()
  for (const detail of [true, false]) {
    const scene = createPlanets(detail)
    scene.update(star, worlds, star.start + 90, { x: 0, y: 0 }, 1)
    const planet = scene.object.children.find(o => o.isMesh && o.visible)
    const moon = planet.children.find(o => o.material.uniforms?.terrain)
    for (const mesh of [planet, moon]) {
      assert.equal(mesh.material.uniforms.octaveCount.value, detail ? 5 : 2)
      programs.add(mesh.material.fragmentShader)
    }
    scene.release()
  }
  assert.equal(programs.size, 1)
})

test('moon lighting follows the planet and plume motion is confined to inspection', () => {
  const { star, worlds, advance } = create(2)
  advance(90)
  const host = worlds.find((w) => w.impact && w.moon)
  assert.equal(host.moon.activity, 'lava')
  star.fx = { object: { position: new Vector3() } }
  for (const reduced of [false, true]) {
    const scene = createPlanets(false, reduced)
    const draw = (selected) => scene.update(star, worlds, star.start + 90, { x: 0, y: 0 }, 1, selected)
    draw(host)
    const planet = scene.object.children.find((o) => o.isMesh && o.visible)
    const moon = planet.children.find((o) => o.material.uniforms?.terrain)
    assert.ok(moon.visible)
    const toStar = moon.getWorldPosition(new Vector3()).negate().normalize()
    assert.ok(moon.material.uniforms.lightDir.value.distanceTo(toStar) < 1e-10)
    assert.equal(
      moon.children.some((o) => o.isPoints && o.visible),
      !reduced,
    )
    draw(null)
    assert.ok(!moon.children.some((o) => o.isPoints && o.visible))
    scene.release()
  }
})

test('skipping, revisiting, and irregular frame intervals converge with ongoing mutual gravity', () => {
  const a = create(3),
    b = create(3)
  a.advance(12)
  a.session.skipBirth(a.star, 15)
  a.advance(60)
  for (let age = 0; age < 100; age += 0.38) b.advance(age)
  b.advance(100)
  a.advance(100)
  assert.equal(a.nursery.tick, 6000)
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
  // Give the outer world a reproducible outward kick above escape speed.
  const outer = nursery.bodies.find((body) => body.world === worlds.at(-1))
  const speed =
    1.1 *
    Math.sqrt((2 * solarMu * star.mass) / Math.hypot(outer.x - star.x, outer.y - star.y, outer.z - star.z))
  const angle = Math.atan2(outer.y - star.y, outer.x - star.x)
  outer.vx = star.vx + speed * Math.cos(angle + 0.35)
  outer.vy = star.vy + speed * Math.sin(angle + 0.35)
  let outward = false
  for (let age = 71; age <= 600; age++) {
    advance(age)
    for (const body of nursery.bodies.slice(1)) {
      if (!body.world) continue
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

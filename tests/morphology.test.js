import test from 'node:test'
import assert from 'node:assert/strict'
import { Vector3 } from 'three'
import { andromedaPoint, galacticPoint } from '../catalog.js'
import { armRadius, arms, closeUpScale, homeOrientation, lens, m31, milkyWay, overviewSpin, structure } from '../morphology.js'
import { createStar } from '../star.js'

const rad = Math.PI / 180
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} differs from ${b}`)

test('overview rotation waits after aiming and eases up to less than one degree per second', () => {
  for (const milky of [true, false]) {
    const speed = overviewSpin(milky, 2)
    assert.ok(Math.abs(speed) > .5 * rad && Math.abs(speed) < rad)
    near(overviewSpin(milky, 0), 0)
    near(overviewSpin(milky, .4), 0)
    near(overviewSpin(milky, .9), speed / 2)
    near(overviewSpin(milky, 1000), speed)
  }
})

test('rotation slows progressively through the star field and continues at planet magnification', () => {
  for (const milky of [true, false]) {
    let speed = Math.abs(overviewSpin(milky, 2))
    for (const zoom of [2, 8, 100, 10000, 1000000]) {
      const next = Math.abs(overviewSpin(milky, 2, zoom))
      assert.ok(next > 0 && next < speed)
      near(overviewSpin(milky, 0, zoom), 0)
      speed = next
    }
  }
})

test('stellar landmarks rotate with a repeatable phase, and reduced motion holds them still', () => {
  const star = createStar()
  const { spin, surfaceOffset } = star.object.children[0].material.uniforms
  const update = (id, time, reduced) => star.update({ id, time, mode: 'star', age: time, reduced })
  update('Sun', 1)
  const phase = spin.value, offset = surfaceOffset.value
  update('Sun', 2)
  near(spin.value, 2 * phase)
  assert.ok(phase > 0)
  update('Hadar', 2)
  assert.notEqual(surfaceOffset.value, offset)
  update('Sun', 1)
  near(surfaceOffset.value, offset)
  near(spin.value, phase)
  update('Sun', 4, true)
  near(spin.value, 0)
})

test('black holes share cached light paths and reduced motion holds the gas while the disk forms', () => {
  const core = createStar()
  const collapse = createStar()
  const uniforms = collapse.object.children[0].material.uniforms
  assert.equal(uniforms.rayMap.value, core.object.children[0].material.uniforms.rayMap.value)
  for (const age of [4, 6, 20]) {
    collapse.update({ mode: 'collapse', time: age + 12, age, reduced: true })
    assert.equal(uniforms.t.value, 0)
    assert.equal(uniforms.age.value, age)
  }
  collapse.update({ mode: 'collapse', time: 33, age: 21 })
  assert.equal(uniforms.t.value, 33)
})

test('Andromeda home view recovers sky coordinates, north up and east left', () => {
  const home = homeOrientation(false)
  const major = new Vector3(1, 0, 0).applyQuaternion(home)
  const minor = new Vector3(0, 1, 0).applyQuaternion(home)
  near(Math.atan2(-major.x, major.y) / rad, 38)
  near(Math.hypot(minor.x, minor.y), Math.cos(77 * rad))
  assert.ok(minor.z > 0 && minor.x > 0 && minor.y > 0)
  for (const base of [217, 530]) {
    const d = base * lens(base, base)
    near(d * m31.kpcPerUnit, 780)
    for (const dec of [40.7, 42.2]) {
      const p = andromedaPoint(10.6847083, dec).applyQuaternion(home)
      near(p.x / (d - p.z), 0)
      near(p.y / (d - p.z), Math.tan((dec - 41.26875) * rad))
    }
    const east = andromedaPoint(11.1, 41.26875).applyQuaternion(home)
    assert.ok(east.x < 0)
  }
})

test('both offset M31 ring ridges follow their fitted radii', () => {
  const tracks = structure(false)
  for (const [strength, x, radius] of [[1, -1.5, 10.52], [0.55, -0.3, 15.5]]) {
    const ring = tracks.filter((t) => t.intensity === strength)
    assert.ok(ring.length > 100)
    for (const t of ring) near(Math.hypot(t.x * m31.kpcPerUnit - x, t.y * m31.kpcPerUnit + 0.3), radius)
  }
})

test('Milky Way arm anchors and local neighbourhood share Galactic coordinates', () => {
  for (const arm of Object.values(arms)) near(armRadius(arm, arm[2]), arm[3])
  const sun = galacticPoint(0, 0, 0)
  const nearby = structure(true).some((p) => Math.hypot(p.x - sun.x, p.y - sun.y) * milkyWay.kpcPerUnit < 0.5)
  assert.ok(nearby)
  assert.ok(sun.applyQuaternion(homeOrientation(true)).y < 0)
})

test('unselected objects never draw close-ups, even during deep zoom and flights', () => {
  for (const unit of [0.0025, 1]) {
    for (const aspect of [0.45, 1.8]) {
      for (const d of [0.0001, 1, 10, 217, 530]) assert.equal(closeUpScale(false, d, aspect, unit), 0)
      assert.equal(closeUpScale(true, 217, aspect, unit), 0)
      assert.equal(closeUpScale(true, 1.66 * unit / Math.min(1, aspect), aspect, unit), 1)
    }
  }
})

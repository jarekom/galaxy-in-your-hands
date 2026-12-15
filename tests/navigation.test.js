import test from 'node:test'
import assert from 'node:assert/strict'
import { Vector3 } from 'three'
import { buildCatalogue } from '../catalog.js'
import { neighbours, overviewWeight, pullBack, zoomLevels, zoomLeg } from '../navigation.js'

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8)

test('approach and departure each spend over a second inside the visible system', () => {
  for (const unit of [0.0025, 0.06]) {
    const { system, mapEntry } = zoomLevels(217, unit, 1.6)
    const leg = zoomLeg(system, 350, mapEntry)
    near(leg.at(0), system)
    near(leg.at(leg.duration), 350)
    assert.ok(leg.at(1.1) < mapEntry)
    let previous = system
    for (let t = 1 / 120; t <= leg.duration; t += 1 / 120) {
      const next = leg.at(t)
      assert.ok(next >= previous && next / previous < 1.1)
      previous = next
    }
  }
  near(zoomLeg(217, 217, 1).at(1), 217)
})

test('each pullback preserves the requested distance across galaxy and planet boundaries', () => {
  for (const galaxy of buildCatalogue([], [], [])) {
    assert.ok(galaxy.kpcPerUnit > 0)
    for (const aspect of [0.46, 1.6]) {
      const base = Math.max(217, 245 / aspect)
      const planet = galaxy.stars[0].planets?.[2]
      const levels = zoomLevels(base, galaxy.unit, aspect, planet)
      let distance = levels.world || levels.system
      const views = new Set()
      while (distance < base) {
        const { view, scale } = pullBack(levels, base, distance)
        const reference = view === 'planet' ? levels.world : view === 'system' ? levels.system : base
        near(reference / scale, distance)
        if (view === 'map') assert.ok(scale <= levels.mapLimit)
        views.add(view)
        distance *= 1.32
      }
      assert.deepEqual([...views], planet ? ['planet', 'system', 'map'] : ['system', 'map'])
      near(base / levels.mapLimit, levels.mapEntry)
      const entry = pullBack(levels, base, levels.system * 1.32 ** 7)
      assert.equal(entry.view, 'map')
      assert.ok(entry.scale > 100)
      near(levels.system * entry.scale * 1.32 ** 7 / base, 1)
    }
  }
})

test('only wide views pull the camera back to the centre', () => {
  assert.equal(overviewWeight(.5), 0)
  assert.equal(overviewWeight(1), 0)
  near(overviewWeight(2), .5)
  assert.equal(overviewWeight(4), 1)
  assert.equal(overviewWeight(9000), 1)
})

test('neighbours use 3D distance and exclude the origin, nucleus and invented stars', () => {
  const stars = [0, 4, 1, 9, 2, 3].map((z, index) => ({ index, point: new Vector3(0, 0, z) }))
  const core = { point: new Vector3(.1, 0, 0) }
  const extra = { point: new Vector3(.2, 0, 0) }
  const galaxy = { stars: [...stars, core, extra], core }
  assert.deepEqual(neighbours(galaxy, stars[0]).map(s => s.star.index), [2, 4, 5])
})

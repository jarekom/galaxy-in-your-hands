import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { archiveWorld, prepareWorlds, solarWorlds } from '../planet-data.js'
import { objectFact } from '../classification.js'
import { surfaceProfile } from '../geology.js'
import { noiseVolume } from '../noise.js'
import { displayEccentricity, displayScale, stateAt } from '../orbits.js'

const snapshot = JSON.parse(readFileSync(new URL('../public/hosts.json', import.meta.url)))
const worlds = snapshot.hosts.flatMap(([id, , , , , , , mass, temperature, rows, solarRadii]) =>
  prepareWorlds(
    { id, mass, temperature, solarRadii },
    rows.map((row) => archiveWorld(row, snapshot.references)),
  ),
)

test('archive preserves missing values, sources, limits and real zeros', () => {
  assert.equal(snapshot.version, 2)
  assert.equal(snapshot.hosts.length, 4840)
  assert.equal(worlds.length, 6449)
  assert.equal(worlds.filter((p) => p.au === null).length, 498)
  assert.equal(worlds.filter((p) => p.days === null).length, 352)
  assert.equal(worlds.filter((p) => p.days === null && p.au === null).length, 7)
  assert.equal(worlds.filter((p) => p.earthRadii === null).length, 49)
  assert.equal(worlds.filter((p) => p.eccentricity === 0).length, 3146)
  for (const p of worlds) {
    assert.equal(p.spinDays, null)
    assert.ok(p.radius > 0)
    if (p.elements.illustrative) continue
    const state = stateAt(p, 22)
    assert.ok([...state.position, ...state.velocity].every(Number.isFinite))
  }
  const b = worlds.find((p) => p.name === 'Proxima Cen b')
  assert.equal(b.massProvenance, 'Msini')
  assert.equal(b.surface.density, null)
  assert.equal(b.estimatedRadius, true)
  const e = worlds.find((p) => p.name === 'TRAPPIST-1 e')
  assert.ok(e.surface.density > 4)
  assert.ok(e.inclination > 89 && Math.abs(e.tilt) < 0.05)
  assert.match(e.sources.eccentricity, /adsabs/)
  assert.ok(worlds.some((p) => p.limits.au === -1))
  assert.ok(worlds.some((p) => p.limits.earthMasses === 1 && p.surface.density === null))
})

test('illustrations depend on the planet, independent of sort order and zoom', () => {
  const host = { id: 'example', mass: 1 }
  const a = { name: 'a', au: 1, earthRadii: 1, temperature: 170 }
  const b = { name: 'b', au: 0.5, earthRadii: 8, temperature: 1000 }
  const [original] = prepareWorlds(host, [a])
  const [giant, ice, unknown] = prepareWorlds(host, [a, b, { name: 'c' }])
  assert.deepEqual(original.surface, ice.surface)
  assert.deepEqual(stateAt(original, 12), stateAt(ice, 12))
  assert.equal(giant.surface.style, 'bands')
  assert.equal(ice.surface.style, 'ice')
  assert.equal(unknown.surface.style, 'haze')
  assert.notEqual(ice.surface.seed, giant.surface.seed)
})

test('worlds of the same type regenerate distinct geography without storing maps', () => {
  const record = { name: 'b', au: 1, simulated: true, earthRadii: 1, earthMasses: 1, eccentricity: .02 }
  for (const [temperature, volatiles] of [[1500, 0], [400, 0], [286, .59], [286, .8]]) {
    const profile = (id) => {
      const [w] = prepareWorlds({ id, mass: 1 }, [{ ...record, temperature, volatiles }])
      assert.equal(w.map, undefined)
      return surfaceProfile(w.surface.seed)
    }
    const first = profile('a')
    const second = profile('b')
    for (const key of ['origin', 'scale', 'seaLevel', 'cloudCover', 'activity'])
      assert.notDeepEqual(first[key], second[key])
    assert.deepEqual(profile('a'), first)
  }
  assert.equal(noiseVolume(), noiseVolume())
  assert.equal(noiseVolume().image.data.byteLength, 1024 * 1024)
})

test('compressed orbits leave room for the Moon, rings and neighbouring catalogue planets', () => {
  const solar = prepareWorlds({ id: 'sun', mass: 1 }, solarWorlds)
  let edge = 0
  for (const w of [...solar, ...worlds]) {
    if (!w.index) edge = 0
    const e = displayEccentricity(w)
    const extent = w.radius * (w.moon ? 2.65 : w.rings ? 2.26 : 1)
    const clearance = w.orbit * (1 - e) - extent - edge
    assert.ok(clearance > 0.025, w.name + ' clearance ' + clearance)
    edge = w.orbit * (1 + e) + extent
  }
  const mars = solar[3]
  assert.ok(displayEccentricity(mars) < mars.elements.e)
  const { position } = stateAt({ ...mars, phase: 0 }, 0)
  const periapsis = displayScale(mars, position) * Math.hypot(...position)
  assert.ok(Math.abs(periapsis - mars.orbit * (1 - displayEccentricity(mars))) < 1e-9)
})

test('visitor facts identify uncertain orbits and retain reported separation', () => {
  const host = { name: 'Test', mass: 1, id: 'fixture' }
  const fact = (data) => objectFact(host, prepareWorlds(host, [{ name: 'Test b', au: 3, ...data }])[0])
  assert.match(fact({ days: 365.256 }), /3 AU · Model ≈ 1 AU/)
  assert.match(fact({ projected: true }), /Projected 3 AU · Illustrative orbit/)
  assert.match(fact({ limits: { au: -1 } }), /> 3 AU · Illustrative orbit/)
  assert.match(fact({}), /estimated/)
})

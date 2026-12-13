import test from 'node:test'
import assert from 'node:assert/strict'
import { daysPerSecond, eccentricAnomaly, elements, periodDays, spinAngle, stateAt } from '../orbits.js'
import { prepareWorlds, solarWorlds } from '../planet-data.js'

const near = (a, b, tol = 1e-10) => assert.ok(Math.abs(a - b) < tol, a + ' vs ' + b)
const solar = prepareWorlds({ id: 'solar', mass: 1 }, solarWorlds)
test('Earth returns in one sidereal year regardless of display framing', () => {
  const earth = solar[2]
  near(earth.days, 365.25636, 0.0001)
  const start = stateAt(earth, 0)
  const finish = stateAt(earth, earth.days / daysPerSecond)
  for (const key of ['position', 'velocity']) start[key].forEach((value, i) => near(value, finish[key][i]))
  assert.deepEqual(stateAt({ ...earth, radius: 7, orbit: 900 }, 0), start)
  assert.ok(spinAngle(solar[1], 1) < spinAngle(solar[1], 0))
  assert.ok(spinAngle(solar[6], 1) < spinAngle(solar[6], 0))
  assert.ok(spinAngle(earth, 1) > spinAngle(earth, 0))
})

test('eccentric motion is fastest at periapsis and velocity is in AU per day', () => {
  const mercury = { ...solar[0], phase: 0 }
  const peri = stateAt(mercury, 0)
  const apo = stateAt(mercury, mercury.days / (2 * daysPerSecond))
  const norm = (v) => Math.hypot(...v)
  assert.ok(norm(peri.velocity) > norm(apo.velocity))
  near(norm(peri.position), mercury.au * (1 - mercury.eccentricity))
  near(norm(peri.position) * norm(peri.velocity), norm(apo.position) * norm(apo.velocity))
  const later = stateAt(mercury, 0.001),
    earlier = stateAt(mercury, -0.001)
  for (let i = 0; i < 3; i++) near((later.position[i] - earlier.position[i]) / 0.0002, peri.velocity[i])
  for (const m of [0, 0.0001, -0.1, 1, 4, 6.28]) {
    const E = eccentricAnomaly(m, 0.999999)
    near(E - 0.999999 * Math.sin(E), m)
  }
})

test('only usable measurements constrain an orbit and conflicting values stay intact', () => {
  const days = periodDays(1, 1)
  const record = { au: 3, days, eccentricity: 0 }
  const model = elements(record, 1)
  near(model.au, 1)
  assert.equal(model.estimated, 'au')
  assert.equal(record.au, 3)
  assert.equal(model.e, 0)
  assert.equal(elements({ au: 1 }, 1).days, days)
  assert.equal(elements({ days }, 1).au, 1)
  assert.ok(elements({ au: 1 }, null).illustrative)
  assert.ok(elements({ au: 1, projected: true }, 1).illustrative)
  assert.ok(elements({ au: 1, limits: { au: -1 } }, 1).illustrative)
  assert.equal(elements({ days, au: 1, limits: { days: 1 } }, 1).estimated, 'days')
  assert.equal(elements({ eccentricity: 0.9, limits: { eccentricity: 1 } }, 1).e, 0)
  assert.equal(stateAt({ elements: elements({}, 1) }, 0), null)
})

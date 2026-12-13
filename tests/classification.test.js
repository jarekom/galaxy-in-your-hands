import test from 'node:test'
import assert from 'node:assert/strict'
import { appearance, classify, objectFact, starLabel } from '../classification.js'

test('luminosity class distinguishes stars with the same spectral family', () => {
  for (const [code, family, luminosity, type] of [
    ['K5 III', 'K', 'III', 'Red giant'],
    ['M1III', 'M', 'III', 'Red giant'],
    ['K5V', 'K', 'V', 'Orange dwarf'],
    ['dK6', 'K', 'V', 'Orange dwarf'],
    ['G2 V', 'G', 'V', 'Yellow dwarf'],
    ['G2 IV', 'G', 'IV', 'Subgiant'],
    ['M5Ve', 'M', 'V', 'Red dwarf'],
    ['M2 Iab', 'M', 'Iab', 'Red supergiant'],
    ['K5', 'K', null, null],
  ])
    assert.deepEqual(classify(code), { family, luminosity, type, candidate: false, variability: null })
  for (const spectrum of ['', 'K5III+G0V', 'K0III/IV', 'G2 V:', 'DA/F', 'DG', 'D'])
    assert.equal(classify(spectrum).type, null)
})

test('white dwarfs, candidates and pulsators keep separate properties', () => {
  for (const spectrum of ['DA', 'DB2', 'DC', 'DO', 'DZA6', 'DQ7', 'DXP8', 'DAV4']) {
    const c = classify(spectrum)
    assert.equal(c.type, 'White dwarf')
    assert.equal(c.family, spectrum.slice(0, 2))
    assert.equal(c.luminosity, null)
  }
  assert.equal(classify('DAV4').variability, 'Variable')
  const candidate = classify('', { candidate: true })
  assert.equal(candidate.type, 'Red supergiant candidate')
  assert.equal(candidate.luminosity, null)
  assert.ok(appearance(classify('', { variability: 'Cepheid' })).pulse > 0)
  const compact = appearance(classify('DA'))
  const giant = appearance(classify('K5III'))
  assert.ok(compact.size < giant.size && compact.grain < giant.grain)
  assert.notEqual(compact.tint, giant.tint)
})

test('facts omit missing measurements and label simulations separately', () => {
  const star = { name: 'Sun', kind: 'G2 V', spectrum: 'G2 V', classification: classify('G2 V'), mode: 'star' }
  assert.equal(starLabel(star), 'Yellow dwarf · G2 V')
  assert.match(
    objectFact(star, { name: 'Earth', days: 365.256, map: 'earth' }),
    /^Earth orbits the Sun every 365.26 days\./,
  )
  assert.equal(
    objectFact(star, { name: 'Example', days: 0 }),
    'Example orbits the Sun.  NASA Exoplanet Archive · Illustration',
  )
  star.mode = 'collapse'
  star.event = {}
  assert.equal(starLabel(star), 'Black hole · Simulation')
  assert.match(objectFact(star), /simulated black hole/)
  assert.equal(star.classification.type, 'Yellow dwarf')
})

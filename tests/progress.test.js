import test from 'node:test'
import assert from 'node:assert/strict'
import { createProgress } from '../progress.js'

const earth = { id: 'solar:earth' }
const sun = { id: 'solar', planets: [earth] }
const galaxy = { stars: [sun] }
function fixture(value = null) {
  const storage = {
    getItem: () => value,
    setItem: (_, data) => { value = data },
    removeItem: () => { value = null },
  }
  return { load: () => createProgress([galaxy], () => storage), storage }
}

test('only opt-in saves catalogue IDs, forgetting stops subsequent writes', () => {
  const { load, storage } = fixture()
  const place = load()
  place.visit(galaxy, sun, earth)
  assert.equal(storage.getItem(), null)
  place.enable()
  assert.deepEqual(JSON.parse(storage.getItem()), {
    version: 1, enabled: true, star: sun.id, planet: earth.id,
  })
  assert.equal(load().saved.planet, earth)
  place.forget()
  place.visit(galaxy, sun)
  assert.equal(storage.getItem(), null)
})

test('generated worlds resolve to the host and created stars leave it unchanged', () => {
  const { load } = fixture()
  const place = load()
  place.enable()
  assert.ok(load().enabled)
  place.visit(galaxy, sun, { simulated: true, id: 'temporary' })
  place.visit(galaxy, { source: 'Simulation', id: 'created' })
  assert.deepEqual(load().saved, { galaxy, star: sun, planet: undefined })
})

test('stale, malformed and blocked bookmarks leave a normal start', () => {
  const data = { version: 1, enabled: true, star: sun.id, planet: earth.id }
  for (const change of [{ star: 'missing' }, { planet: 'missing' }, { version: 2 }]) {
    assert.equal(fixture(JSON.stringify({ ...data, ...change })).load().enabled, false)
  }
  assert.equal(fixture('{').load().enabled, false)
  const place = createProgress([galaxy], () => { throw new Error('blocked') })
  place.enable()
  assert.equal(place.enabled, false)
  assert.ok(place.error)
  place.forget()
  assert.ok(place.error)
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { buildCatalogue, MW } from '../catalog.js'
import { canTransform, createSession, experimentNote, orbitalPhase } from '../session.js'
import { destinations, findDestinations } from '../destinations.js'

const catalogue = () =>
  buildCatalogue(
    [],
    [],
    [['Sample', 'HIP 123', '', 10, 10, 10, 'K5 V', 0.8, 4100, [['Sample b', 1, 365, 1]]]],
  )

for (const mode of ['nova', 'collapse']) {
  test(mode + ' changes only the named host and preserves the catalogue until reload', () => {
    for (const alias of ['Sol', 'HIP 123']) {
      const session = createSession()
      const entries = destinations(catalogue())
      const find = (query) => findDestinations(entries, query)
      const star = find(alias)[0].star
      const original = structuredClone(star.planets)
      const category = mode === 'nova' ? 'supernova remnants' : 'black holes'
      const before = find(category).length
      assert.equal(session.preview(star, mode, 100).targetId, star.id)
      assert.equal(session.confirm(star, mode, 500, 10), true)
      assert.equal(session.preview(star, mode, 600), undefined)
      assert.equal(session.commit(star, 10.1, true), undefined)
      assert.equal(session.commit(star, 12, false), undefined)
      assert.equal(find(category).length, before)
      const event = session.commit(star, 13, true)
      assert.equal(event.epoch, 13)
      assert.equal(event.targetId, star.id)
      assert.equal(event.worlds[0].phase, orbitalPhase(original[0], 13))
      assert.equal(find(category).length, before + 1)
      assert.equal(find(alias)[0].star.mode, mode)
      assert.equal(find(original[0].name)[0].star.event, event)
      assert.deepEqual(star.planets, original)
      assert.equal(entries.filter((e) => !e.planet && e.star?.event).length, 1)
      assert.equal(canTransform(star), false)
      assert.equal(session.commit(star, 14, true), undefined)
      const reloaded = findDestinations(destinations(catalogue()), alias)[0].star
      assert.equal(reloaded.mode, 'star')
      assert.equal(reloaded.event, undefined)
      assert.deepEqual(reloaded.planets, original)
    }
  })
}

test('wrong, expired, cancelled or redirected commands never fire', () => {
  const [
    ,
    {
      stars: [sun, other, core],
    },
  ] = catalogue()
  const session = createSession()
  assert.match(experimentNote(sun), /would not undergo/)
  for (const star of [null, core, session.beginBirth(MW, 0)])
    assert.equal(session.preview(star, 'nova', 10), undefined)
  for (const [host, mode, now] of [
    [other, 'nova', 20],
    [sun, 'collapse', 20],
    [sun, 'nova', 5010],
  ]) {
    session.preview(sun, 'nova', 10)
    assert.equal(session.confirm(host, mode, now, 0), false)
    assert.equal(session.pending, null)
  }
  session.preview(sun, 'nova', 10)
  session.cancel()
  assert.equal(session.confirm(sun, 'nova', 20, 0), false)
  for (const target of [other, null, sun, { ...sun, mode: 'collapse' }]) {
    session.preview(sun, 'nova', 10)
    assert.ok(session.confirm(sun, 'nova', 20, 0))
    if (target === sun) session.cancel()
    assert.equal(session.commit(target, 1, true), undefined)
    assert.equal(session.commit(sun, 2, true), undefined)
  }
  assert.equal(sun.mode, 'star')
  assert.equal(other.mode, 'star')
})

test('created stars mature off screen and change search category once', () => {
  const session = createSession()
  const galaxies = catalogue()
  const a = session.beginBirth(MW, 1)
  const b = session.beginBirth(MW, 4)
  assert.notEqual(a.id, b.id)
  galaxies[1].stars.push(a, b)
  const entries = destinations(galaxies)
  const forming = () => findDestinations(entries, 'forming stars').map((e) => e.star)
  assert.deepEqual(forming(), [a, b])
  const mature = []
  for (const time of [62, 63]) session.advanceBirths(time, (star) => mature.push(star))
  assert.deepEqual(mature, [a])
  assert.deepEqual(forming(), [b])
  assert.ok(canTransform(a))
  assert.equal(findDestinations(entries, a.name)[0].star, a)
  assert.equal(findDestinations(destinations(catalogue()), a.name).length, 0)
})

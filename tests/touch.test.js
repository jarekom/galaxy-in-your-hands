import test from 'node:test'
import assert from 'node:assert/strict'
import { pinchOffset, touchControls } from '../touch.js'

function gestures() {
  const events = []
  const touch = touchControls({
    rotate: (...args) => events.push(['rotate', ...args]),
    pinch: (...args) => events.push(['pinch', ...args]),
    tap: (...args) => events.push(['tap', ...args]),
  })
  return { touch, events }
}

test('touch jitter allows a tap, dragging back to the start and losing capture do not', () => {
  const { touch, events } = gestures()
  touch.down(4, 120, 150)
  touch.move(4, 122, 149)
  touch.flush()
  touch.up(4, 122, 151)
  touch.down(8, 120, 150)
  touch.move(8, 140, 150)
  touch.flush()
  touch.up(8, 120, 150)
  touch.down(9, 100, 120)
  touch.up(9, 0, 0, true)
  touch.up(9, 100, 120)
  assert.deepEqual(events, [['tap', 122, 151], ['rotate', 20, 0], ['rotate', -20, 0]])
  assert.equal(touch.active, false)
})

test('two fingers share a midpoint, adding and lifting fingers rebases motion and suppresses taps', () => {
  const { touch, events } = gestures()
  touch.down(1, 100, 100)
  touch.down(2, 200, 100)
  touch.move(1, 120, 90)
  touch.move(2, 220, 90)
  touch.flush()
  touch.move(1, 70, 90)
  touch.move(2, 270, 90)
  touch.flush()
  touch.down(3, 300, 100)
  touch.move(2, 275, 95)
  touch.up(3, 300, 100)
  touch.up(1, 70, 90)
  touch.up(2, 280, 95)
  assert.deepEqual(events, [
    ['pinch', 1, { x: 150, y: 100, span: 100 }, { x: 170, y: 90, span: 100 }],
    ['pinch', 2, { x: 170, y: 90, span: 100 }, { x: 170, y: 90, span: 200 }],
    ['rotate', 5, 0],
  ])
})

test('a stationary second finger or cancelled pinch cannot create an accidental tap', () => {
  const { touch, events } = gestures()
  for (const cancelled of [false, true]) {
    touch.down(1, 120, 150)
    touch.down(2, 230, 180)
    touch.up(2, 230, 180, cancelled)
    touch.up(1, 120, 150)
  }
  touch.down(1, 100, 100)
  touch.clear()
  touch.up(1, 100, 100)
  assert.deepEqual(events, [])
})

test('pinch zoom and pan keep an off-centre point under the midpoint in either orientation', () => {
  const from = { x: .2, y: .7 }, to = { x: .51, y: .32 }
  for (const aspect of [.45, 2.1]) {
    for (const after of [.25, .6, 1.5]) {
      const shift = pinchOffset(from, to, .6, after, aspect)
      const x = .5 + ((from.x - .5) * .6 - shift.x / (.536 * aspect)) / after
      const y = .5 + ((from.y - .5) * .6 + shift.y / .536) / after
      assert.ok(Math.hypot(x - to.x, y - to.y) < 1e-10)
    }
  }
})

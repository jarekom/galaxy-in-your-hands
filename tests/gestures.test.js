import test from 'node:test'
import assert from 'node:assert/strict'
import { createHands, gestures } from '../hands.js'

test('tracking drops frames while busy and discards results after the camera stops', async (t) => {
  const video = { readyState: 2, currentTime: 0, play: async () => {} }
  let tick, task, stopped = false, closed = false
  const sent = [], events = []
  const capture = { active: true, getTracks: () => [{ stop: () => { stopped = true } }] }
  class Detector {
    constructor() { task = this }
    postMessage(data) { sent.push(data) }
    terminate() { this.terminated = true }
  }
  const globals = {
    navigator: { mediaDevices: { getUserMedia: async () => capture } },
    document: { createElement: () => video, hasFocus: () => true },
    requestAnimationFrame: (fn) => { tick = fn },
    cancelAnimationFrame: () => {},
    Worker: Detector,
    OffscreenCanvas: class {},
    createImageBitmap: async () => ({ close: () => { closed = true } }),
  }
  for (const [name, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { configurable: true, value })
    t.after(() => {
      if (old) Object.defineProperty(globalThis, name, old)
      else delete globalThis[name]
    })
  }
  const camera = createHands((event) => events.push(event), () => false, {})
  await camera.start()
  task.onmessage({ data: { ready: true } })
  await tick(100)
  video.currentTime++
  await tick(200)
  assert.deepEqual(sent.filter((m) => m.image).map((m) => m.time), [100])
  task.onmessage({ data: { time: 100, landmarks: [] } })
  const pending = tick(300)
  camera.stop()
  await pending
  task.onmessage({ data: { time: 300, landmarks: [] } })
  assert.ok(closed && stopped && task.terminated)
  assert.equal(events.filter((e) => e.type === 'landmarks').length, 1)
})

function hand(x, pose, y = 0.5, size = 0.13, gap = 0.1) {
  const p = (dx, dy) => ({ x: 1 - x + dx * size, y: y + dy * size, z: 0 })
  const h = Array.from({ length: 21 }, () => p(0, 1))
  h[4] = p(-1.05, 0)
  const up = { open: 4, grab: 4, point: 1, v: 2, fist: 0, pinch: 0 }[pose]
  for (let i = 0; i < 4; i++) {
    const j = 5 + 4 * i
    const dx = (i - 1.5) * 0.29
    h[j] = p(dx, 0)
    h[j + 1] = p(dx, -0.36)
    h[j + 2] = p(dx, -0.65)
    h[j + 3] = i < up ? p(i === 0 ? -0.58 : dx, -0.94) : p(dx, 0.46)
  }
  if (pose === 'pinch' || pose === 'grab') {
    h[4] = p(-0.31 - gap, -0.3)
    h[8] = p(-0.31, -0.3)
    if (pose === 'pinch') for (const i of [12, 16, 20]) h[i] = p(-0.22, -0.27)
  }
  return h
}

function replay() {
  let t = 0
  const actions = []
  const process = gestures(e => { if (e.type !== 'status') actions.push(e) })
  function frame(points, frames = 1, interval = 50) {
    for (let i = 0; i < frames; i++) process(points, 1, t += interval)
  }
  return { frame, actions }
}
const pair = (span, pose = 'pinch') => [hand(.5-span/2, pose), hand(.5+span/2, pose)]


test('repeat three zoom strokes and ignore the entire return, including a quick clap', () => {
  const {frame, actions} = replay()
  for (let i = 0; i < 3; i++) {
    frame(pair(.34), 4)
    for (const span of [.42,.49,.57,.64]) frame(pair(span).reverse())
    frame([hand(.23,'open'),hand(.77,'pinch')])
    frame(pair(.55,'open'))
    frame(pair(.13,'open'))
    frame(pair(.34,'open'), 10)
  }
  assert.equal(actions.length,12)
  assert.ok(actions.every(e=>e.type==='zoom' && e.ratio>1 && Math.abs(e.x-.5)<.01))
  assert.ok(actions.reduce((product,e)=>product*e.ratio,1)>6)
})

test('regrip, dropped hands and big discontinuities establish fresh baselines', () => {
  const {frame, actions} = replay()
  frame(pair(.33), 8)
  frame([],1)
  frame(pair(.49), 6)
  frame(pair(.75))
  frame([hand(.2,'pinch')], 20)
  frame([hand(.35,'fist')], 24)
  frame(pair(.38), 5)
  frame(pair(.54), 1, 350)
  frame(pair(.54), 5)
  assert.deepEqual(actions, [])
  frame(pair(.44))
  assert.equal(actions.length,1)
  assert.ok(actions[0].ratio < 1)
})

test('a held pinch tolerates noise, a loose pinch cannot start a zoom', () => {
  const {frame, actions} = replay()
  const loose = span => [hand(.5-span/2,'grab',.5,.1,.39),hand(.5+span/2,'grab',.5,.16,.39)]
  frame(loose(.5), 5)
  frame(loose(.38), 4)
  frame(pair(.5,'grab'), 22)
  frame(pair(.506,'grab'))
  assert.deepEqual(actions, [])
  frame(loose(.59))
  assert.equal(actions[0].type,'zoom')
})

test('selection requires a settled pointer and uses the pre-pinch location', () => {
  const {frame, actions} = replay()
  frame([hand(.32,'pinch')], 5)
  frame([hand(.32,'point')], 6)
  frame([hand(.4,'pinch')], 12)
  const selected = actions.filter(e=>e.type!=='point')
  assert.equal(selected.length,1)
  assert.equal(selected[0].type,'select')
  assert.ok(Math.abs(selected[0].x-.3954)<.001)
})

test('a star stays locked while the pointing finger bends and tracking briefly drops', () => {
  let time = 0
  const first = { name: 'first' }, neighbour = { name: 'neighbour' }
  const selected = []
  const process = gestures(e => {
    if (e.type === 'point') return e.x < .5 ? first : neighbour
    if (e.type === 'select') selected.push(e.star)
  })
  const send = (points, frames) => {
    for (let i = 0; i < frames; i++) process(points, 4 / 3, time += 50)
  }
  send([hand(.34, 'point')], 7)
  send([hand(.57, 'point', .58)], 3)
  send([], 2)
  send([hand(.55, 'pinch')], 6)
  assert.deepEqual(selected, [first])
  send([hand(.5, 'open')], 6)
  send([hand(.34, 'point')], 7)
  send([hand(.57, 'point')], 14)
  send([hand(.57, 'pinch')], 5)
  assert.deepEqual(selected, [first, neighbour])
})

test('empty sky, stale pointers and two-hand zoom cannot confirm a selection', () => {
  const { frame, actions } = replay()
  frame([hand(.35, 'point')], 7)
  frame([], 20)
  frame([hand(.43, 'pinch')], 6)
  frame([hand(.4, 'point')], 7)
  frame(pair(.33), 5)
  frame(pair(.45))
  assert.deepEqual(actions.filter(e => e.type !== 'point').map(e => e.type), ['zoom'])
  const process = gestures(e => {
    assert.notEqual(e.type, 'select')
    return null
  })
  for (let i = 0; i < 20; i++) process([hand(.44, i < 10 ? 'point' : 'pinch')], 1, i * 50)
})

test('busy views cannot start a misleading event countdown', () => {
  const events = []
  let blocked = 'Travelling'
  const process = gestures(e => events.push(e), () => blocked)
  for (let i = 0; i < 32; i++) process([hand(.5, i < 6 ? 'open' : 'v')], 1, i * 50)
  assert.deepEqual(events.map(e => e.text), ['Travelling'])
  blocked = ''
  for (let i = 32; i < 70; i++) process([hand(.5, i < 39 || i > 65 ? 'open' : 'v')], 1, i * 50)
  assert.equal(events.filter(e => e.type === 'nova').length, 0)
})

test('one grip pans, two pointers roll without cross-axis movement', () => {
  const {frame, actions} = replay()
  frame([hand(.32,'grab')], 5)
  frame([hand(.41,'grab')])
  frame(pair(.45,'point'), 6)
  frame([hand(.73,'point',.39),hand(.27,'point',.6)])
  assert.deepEqual(actions.map(e=>e.type),['grab','roll'])
})

test('a moving pointer, unarmed fist and moving V signs never trigger an event', () => {
  const {frame, actions} = replay()
  for(let i=0;i<10;i++) frame([hand(.15+i*.06,'point')])
  frame([hand(.74,'pinch')],7)
  frame([hand(.45,'fist')],26)
  for (let i=0; i<32;i++) frame(pair(i%10<5?.31:.62,'v'))
  assert.ok(actions.every(e=>e.type==='point'))
})

test('open-palm rotation and deliberate swipe are separate from two-hand gestures', () => {
  const {frame, actions} = replay()
  frame([hand(.28,'open')],6)
  frame([hand(.31,'open')])
  frame([hand(.32,'open')],6)
  frame([hand(.42,'open')])
  frame([hand(.59,'open')])
  frame([hand(.72,'open')])
  assert.ok(actions.some(e=>e.type==='rotate'))
  assert.equal(actions.filter(e=>e.type==='swipe').length,1)
})

test('steering then holding a fist stops without arming a stellar event', () => {
  for (const step of [33, 50, 100]) {
    let stops = 0, now = 0
    const events = []
    const process = gestures(e => events.push(e), undefined, { stop: () => stops++ })
    const send = (pose, count) => {
      for (let i = 0; i < count; i++) process(pose ? [hand(i < 8 ? .32 : .38, pose)] : [], 1, now += step)
    }
    send('open', 12)
    send('fist', Math.ceil(5000 / step))
    send(null, 2)
    send('fist', 40)
    send('v', 40)
    assert.ok(events.some(e => e.type === 'rotate'))
    assert.equal(stops, 2)
    assert.ok(!events.some(e => e.type === 'collapse' || e.type === 'nova' || e.text?.includes('%')))
  }
})

function systemReplay(step = 50) {
  let now = 0
  const actions = []
  const ui = { star: { name: 'Sun' }, stops: 0 }
  const process = gestures(e => {
    if (e.type !== 'status') actions.push(e.type)
  }, () => ui.busy, { eventStar: () => ui.star, stop: () => ui.stops++ })
  function send(pose, duration, x = .4) {
    const points = Array.isArray(pose) ? pose : pose ? [hand(x, pose)] : []
    for (let i = 0; i < duration; i += step) process(points, 1, now += step)
  }
  return { send, actions, ui }
}

test('a long fist only stops, two closures within three seconds collapse the focused star once', () => {
  for (const step of [33, 50, 100]) {
    const { send, actions, ui } = systemReplay(step)
    send('fist', 5000)
    assert.equal(ui.stops, 1)
    assert.deepEqual(actions, [])
    send('open', 350)
    send('fist', 650)
    send('open', 1900)
    assert.deepEqual(actions, [])
    send('fist', 4000)
    assert.deepEqual(actions, ['collapse'])
  }
})

test('reopening owns the palm through drift and brief intermediate finger poses', () => {
  for (const step of [33, 50, 100]) {
    const { send, actions } = systemReplay(step)
    send('fist', 300)
    send('point', 80)
    send('v', 80)
    send('open', 350)
    send('open', 450, .45)
    send('open', 200, .43)
    send('grab', 80)
    send('fist', 300, .44)
    assert.deepEqual(actions, ['collapse'])
  }
})

test('a deliberate move resumes steering and the next fist only stops', () => {
  const { send, actions } = systemReplay()
  send('fist', 300)
  send('open', 300)
  send('open', 300, .56)
  send('open', 200, .59)
  send('fist', 300)
  assert.deepEqual(actions, ['rotate'])
})

test('one curled finger on reopening is enough to distinguish a palm from a V', () => {
  const { send, actions } = systemReplay()
  const palm = hand(.4, 'open')
  palm[20] = hand(.4, 'fist')[20]
  send('fist', 300)
  send([palm], 400)
  send('fist', 300)
  assert.deepEqual(actions, ['collapse'])
})

test('a stationary reopen expires and steering resumes without a jump', () => {
  const { send, actions } = systemReplay()
  send('fist', 300)
  send('open', 300)
  send('open', 3200, .45)
  assert.deepEqual(actions, [])
  send('open', 200, .48)
  assert.deepEqual(actions, ['rotate'])
})

test('interruptions and steering discard a first fist', () => {
  for (const interrupt of ['timeout', 'move', 'loss', 'star', 'busy', 'flicker', 'pair', 'pan']) {
    const { send, actions, ui } = systemReplay()
    send('fist', 300)
    send('open', interrupt === 'flicker' ? 50 : 300)
    if (interrupt === 'timeout') send('open', 3100)
    if (interrupt === 'move') send('open', 200, .56)
    if (interrupt === 'loss') send(null, 50)
    if (interrupt === 'star') ui.star = { name: 'Sirius' }
    if (interrupt === 'busy') { ui.busy = 'Travelling'; send('open', 50); ui.busy = '' }
    if (interrupt === 'pair') { send(pair(.4), 200); send('open', 600) }
    if (interrupt === 'pan') send('grab', 300)
    send('fist', 2000)
    assert.ok(!actions.includes('collapse'), interrupt)
  }
})

test('one steady V starts a supernova directly and cannot span a focus change', () => {
  const { send, actions, ui } = systemReplay()
  send('v', 700)
  ui.star = { name: 'Sirius' }
  send('v', 1600)
  assert.deepEqual(actions, [])
  send('open', 300)
  send('v', 3000)
  assert.deepEqual(actions, ['nova'])
})

test('only the requested gesture can confirm, loss cancels and two Vs still create a star', () => {
  let request, time = 0
  const actions = []
  const process = gestures(e => {
    if (e.type !== 'status') actions.push(e.type)
  }, undefined, {request: () => request, cancel: () => request = null})
  const send = (points, n) => {
    for (let i = 0; i < n; i++) process(points, 1, time += 50)
  }
  request = {mode:'collapse'}
  send([hand(.32,'fist')], 12)
  send([], 1)
  send([hand(.32,'fist')], 30)
  assert.deepEqual(actions, [])
  request = {mode:'collapse'}
  send([hand(.32,'v')], 30)
  send([hand(.32,'fist')], 8)
  send([hand(.32,'open')], 8)
  send([hand(.32,'fist')], 40)
  request = {mode:'nova'}
  send([hand(.32,'v')], 36)
  request = null
  send(pair(.48,'open'), 10)
  send(pair(.48,'v'), 40)
  assert.deepEqual(actions,['collapse','nova','birth'])
})

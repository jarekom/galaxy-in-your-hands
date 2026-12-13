import test from 'node:test'
import assert from 'node:assert/strict'
import { createAudio } from '../audio.js'
import { phrase, scores } from '../scores.js'

test('three distinct multi-minute cycles vary and return to their opening', () => {
  const tempos = new Set()
  for (const id of Object.keys(scores)) {
    const parts = []
    let duration = 0
    for (let i = 0; i <= 32; i++) {
      const events = []
      const seconds = phrase(id, i, (...args) => events.push(args))
      if (i < 32) duration += seconds
      for (const [delay, from, to, peak, attack, decay, pan, type] of events) {
        // Orbit's last dotted-eighth echo crosses the next downbeat.
        const tail = id === 'orbit' ? 0.25 * 60 / scores[id].bpm : 0
        assert.ok(delay >= 0 && delay <= seconds + tail + 1e-9)
        assert.ok(from > 0 && to > 0 && peak > 0 && peak < 0.1)
        assert.ok(attack > 0 && decay > 0 && Math.abs(pan) <= 1)
        assert.notEqual(type, 'wind')
        assert.equal(from, to)
      }
      parts.push(events)
    }
    tempos.add(duration)
    assert.ok(duration > 120)
    assert.notDeepEqual(parts[0], parts[8])
    assert.deepEqual(parts[0], parts[32])
  }
  assert.equal(tempos.size, 3)
})

function context() {
  const param = {
    setTargetAtTime() {}, setValueAtTime() {}, linearRampToValueAtTime() {},
    exponentialRampToValueAtTime() {},
  }
  const node = () => ({
    gain: param, frequency: param, pan: param, threshold: param, ratio: param, knee: param, Q: param,
    connect(next) { return next }, disconnect() {}, setPeriodicWave() {},
    start() { ctx.voices++ }, stop() {},
  })
  const ctx = {
    currentTime: 0, sampleRate: 100, state: 'running', voices: 0,
    createGain: node, createDynamicsCompressor: node, createConvolver: node,
    createPeriodicWave: node, createOscillator: node, createBufferSource: node,
    createBiquadFilter: node, createStereoPanner: node,
    createBuffer: () => ({ length: 1, getChannelData: () => new Float32Array(1) }),
    resume() {}, close() { this.state = 'closed' },
  }
  return ctx
}

test('rapid switching reuses active voices and mute retires the scheduler', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  const contexts = []
  const audio = createAudio(() => {
    const ctx = context()
    contexts.push(ctx)
    return ctx
  })
  audio.volume(0.5)
  audio.play('hover')
  assert.equal(contexts.length, 0)
  await audio.start()
  const [ctx] = contexts
  await audio.start('light')
  await audio.start('drift')
  const voices = ctx.voices
  assert.ok(voices > 0)
  for (let i = 0; i < 10; i++)
    for (const id of Object.keys(scores)) await audio.start(id)
  assert.equal(contexts.length, 1)
  assert.equal(ctx.voices, voices)
  audio.stop()
  ctx.currentTime = 30
  t.mock.timers.tick(500)
  assert.equal(ctx.state, 'closed')
  assert.equal(ctx.voices, voices)
})

test('blocked audio is retryable and pending activation cannot undo mute', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  let ctx = context()
  ctx.resume = () => new Promise(() => {})
  const audio = createAudio(() => ctx)
  const requests = [audio.start(), audio.start('light')]
  t.mock.timers.tick(3001)
  for (const request of requests) await assert.rejects(request, /blocked/)
  assert.equal(audio.active, false)
  assert.equal(ctx.state, 'closed')
  ctx = context()
  const pending = audio.start('drift')
  audio.stop()
  await pending
  t.mock.timers.tick(200)
  assert.equal(ctx.voices, 0)
  assert.equal(ctx.state, 'closed')
  ctx = context()
  await audio.start()
  assert.ok(ctx.voices > 0)
  assert.equal(audio.selected, 'drift')
  audio.stop()
  t.mock.timers.tick(200)
})

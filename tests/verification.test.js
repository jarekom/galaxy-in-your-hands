import assert from 'node:assert/strict'
import { test } from 'node:test'
import { VerificationError, verifyFeedback } from '../feedback/verification.js'

function widgetFixture(t, width = 320) {
  const previous = globalThis.window
  const steps = [], removed = [], executed = []
  let handlers
  globalThis.window = { turnstile: {
    render(_, settings) { handlers = settings; return 'widget' },
    execute(id) { executed.push(id) },
    remove(id) { removed.push(id) },
  } }
  t.after(() => { globalThis.window = previous })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const control = new AbortController()
  const result = verifyFeedback({ clientWidth: width }, 'site-key', 'feedback_review', control.signal, step => steps.push(step))
  return { result, steps, removed, executed, control, get handlers() { return handlers } }
}

test('verification reports loading and browser checks and removes its widget once', async t => {
  const check = widgetFixture(t)
  await Promise.resolve()
  assert.deepEqual(check.steps, ['loading', 'browser'])
  assert.deepEqual(check.executed, ['widget'])
  assert.equal(check.handlers.appearance, 'execute')
  check.handlers.callback('verified')
  check.handlers['error-callback']()
  assert.equal(await check.result, 'verified')
  assert.deepEqual(check.removed, ['widget'])
})

test('automatic verification times out after 20 seconds', async t => {
  const check = widgetFixture(t)
  const failed = assert.rejects(check.result, error =>
    error instanceof VerificationError && /Human verification took too long/.test(error.message))
  await Promise.resolve()
  t.mock.timers.tick(20_000)
  await failed
  assert.deepEqual(check.removed, ['widget'])
})

test('interactive verification is surfaced, gets extra time, and can be canceled', async t => {
  const check = widgetFixture(t, 260)
  const canceled = assert.rejects(check.result, { name: 'AbortError' })
  await Promise.resolve()
  assert.equal(check.handlers.size, 'compact')
  t.mock.timers.tick(19_000)
  check.handlers['before-interactive-callback']()
  t.mock.timers.tick(30_000)
  assert.deepEqual(check.steps, ['loading', 'browser', 'interaction'])
  assert.deepEqual(check.removed, [])
  check.control.abort()
  await canceled
  t.mock.timers.tick(60_000)
  assert.deepEqual(check.removed, ['widget'])
})

test('canceling during script load stops this attempt before rendering a widget', async t => {
  const previousWindow = globalThis.window
  const previousDocument = globalThis.document
  globalThis.window = {}
  globalThis.document = { createElement: () => ({ remove() {} }), head: { append() {} } }
  t.after(() => {
    globalThis.window = previousWindow
    globalThis.document = previousDocument
  })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const control = new AbortController()
  const steps = []
  const checking = verifyFeedback({}, 'site-key', 'feedback_submit', control.signal, step => steps.push(step))
  const canceled = assert.rejects(checking, { name: 'AbortError' })
  control.abort()
  await canceled
  t.mock.timers.tick(10_000)
  assert.deepEqual(steps, ['loading'])
})

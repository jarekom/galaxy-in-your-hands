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
  assert.deepEqual(check.executed, [])
  assert.equal(check.handlers.execution, 'render')
  assert.equal(check.handlers.appearance, 'interaction-only')
  assert.equal(check.handlers.retry, 'auto')
  assert.equal(check.handlers.size, 'normal')
  assert.equal(check.handlers['error-callback']('300010'), undefined)
  check.handlers.callback('verified')
  check.handlers['error-callback']()
  assert.equal(await check.result, 'verified')
  assert.deepEqual(check.removed, ['widget'])
})

test('silence for 20 seconds leaves the managed check running', async t => {
  const check = widgetFixture(t)
  await Promise.resolve()
  t.mock.timers.tick(20_000)
  let settled = false
  check.result.then(() => { settled = true }, () => { settled = true })
  await Promise.resolve()
  assert.equal(settled, false)
  assert.deepEqual(check.removed, [])
  const failed = assert.rejects(check.result, error =>
    error instanceof VerificationError && /could not verify this browser/.test(error.message))
  check.handlers['error-callback']('110200')
  await failed
})

test('Turnstile’s own timeout ends the check', async t => {
  const check = widgetFixture(t)
  const failed = assert.rejects(check.result, error =>
    error instanceof VerificationError && /security check timed out/.test(error.message))
  await Promise.resolve()
  check.handlers['timeout-callback']()
  await failed
  assert.deepEqual(check.removed, ['widget'])
})

test('interactive verification is surfaced, gets extra time, and can be canceled', async t => {
  const check = widgetFixture(t, 260)
  const canceled = assert.rejects(check.result, { name: 'AbortError' })
  await Promise.resolve()
  assert.equal(check.handlers.size, 'compact')
  t.mock.timers.tick(2_000)
  check.handlers['before-interactive-callback']()
  t.mock.timers.tick(20_000)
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

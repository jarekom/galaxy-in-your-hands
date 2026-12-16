import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { onRequestGet, onRequestPost } from '../functions/api/feedback.js'
import { encodeBase64 } from '../feedback/base64.js'
import { encodeWav } from '../feedback/recording.js'
import { readAudio, reserveQuota } from '../feedback/server.js'

const origin = 'https://atlas.example'
const repo = 'example/skygrab'
const privateKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs1', format: 'pem' })
let installation = 100

function fakeEnvironment(t, initialAI) {
  const sqlite = new DatabaseSync(':memory:')
  sqlite.exec(readFileSync(new URL('../feedback/schema.sql', import.meta.url), 'utf8'))
  t.after(() => sqlite.close())
  return {
    env: {
      AI: { run: initialAI },
      TURNSTILE_SITE_KEY: 'fixture',
      TURNSTILE_SECRET_KEY: 'fixture',
      FEEDBACK_RECEIPT_SECRET: 'fixture receipt key',
      FEEDBACK_GITHUB_REPO: repo,
      GITHUB_APP_ID: '123',
      GITHUB_INSTALLATION_ID: String(++installation),
      GITHUB_APP_PRIVATE_KEY: privateKey,
      FEEDBACK_DB: {
        prepare: sql => ({
          bind: (...params) => ({
            first: async () => sqlite.prepare(sql).get(...params),
            run: async () => sqlite.prepare(sql).run(...params),
          }),
        }),
      },
    },
    sqlite,
  }
}

function call(env, action, fields) {
  return onRequestPost({
    env, waitUntil() {},
    request: new Request(origin + '/api/feedback', {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, token: action, ...fields }),
    }),
  })
}

function fakeGitHub(t, create) {
  const before = globalThis.fetch
  t.after(() => { globalThis.fetch = before })
  globalThis.fetch = async (input, options) => {
    const url = new URL(input)
    if (url.hostname === 'challenges.cloudflare.com') {
      return Response.json({ success: true, hostname: 'atlas.example', action: 'feedback_' + options.body.get('response') })
    }
    assert.equal(url.hostname, 'api.github.com')
    if (url.pathname.startsWith('/app/installations/')) {
      assert.match(options.headers.Authorization, /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/)
      return Response.json({ token: 'installation-token', expires_at: new Date(Date.now() + 3600000).toISOString() })
    }
    assert.equal(options.headers.Authorization, 'Bearer installation-token')
    if (url.pathname.endsWith('/readme')) return new Response('SkyGrab explores observed galaxies.')
    if (url.pathname.endsWith('/CHANGELOG.md')) return new Response('## Unreleased\n- Improved card scrolling.')
    if (url.pathname.endsWith('/issues/comments')) return Response.json([])
    if (url.pathname.endsWith('/issues')) {
      if (options.method === 'POST') return create(JSON.parse(options.body))
      return Response.json([{ number: 21, title: 'Scroll the destination cards', body: 'Add arrows and swipes.', state: 'closed' }])
    }
    if (url.pathname.endsWith('/labels')) return Response.json(JSON.parse(options.body).labels.map(name => ({ name })))
    throw new Error('Unexpected fixture request')
  }
}

test('WAV validation enforces the actual sample rate and duration sent to inference', () => {
  const wav = encodeWav(new Float32Array(16000))
  assert.equal(readAudio(encodeBase64(wav)).byteLength, 32044)
  new DataView(wav.buffer).setUint32(24, 8000, true)
  assert.equal(readAudio(encodeBase64(wav)), null)
  assert.equal(readAudio(encodeBase64(encodeWav(new Float32Array(16000 * 61)))), null)
})

test('feedback links and availability follow the configured repository', async t => {
  const { env } = fakeEnvironment(t)
  const configured = await onRequestGet({ env }).json()
  assert.equal(configured.manualIssueUrl, 'https://github.com/' + repo + '/issues/new')
  assert.equal(configured.canSubmit, true)
  delete env.FEEDBACK_GITHUB_REPO
  const missing = await onRequestGet({ env }).json()
  assert.equal(missing.manualIssueUrl, null)
  assert.equal(missing.canReview, false)
  assert.equal(missing.canSubmit, false)
})

test('quota admission admits at most the configured limit', async t => {
  const { env } = fakeEnvironment(t)
  const admitted = await Promise.all(Array.from({ length: 12 }, () => reserveQuota(env.FEEDBACK_DB, 'review', 5)))
  assert.equal(admitted.filter(Boolean).length, 5)
  assert.equal(await reserveQuota(env.FEEDBACK_DB, 'voice', 5), true)
})

test('a rate-limited review preserves the transcript and submits it for human triage exactly once', async t => {
  const { env } = fakeEnvironment(t, (model, _input, { gateway }) => {
    assert.equal(gateway.id, 'galaxy-feedback')
    assert.equal(gateway.skipCache, true)
    if (model.endsWith('/whisper')) return { text: 'Saturn sometimes opens to a blank screen.' }
    throw Object.assign(new Error('429 rate limited'), { status: 429 })
  })
  const issues = []
  fakeGitHub(t, fields => {
    issues.push(fields)
    return Response.json({ number: 45, labels: fields.labels })
  })
  const response = await call(env, 'review', { audio: encodeBase64(encodeWav(new Float32Array(16000))) })
  assert.equal(response.status, 429)
  assert.equal(response.headers.get('Retry-After'), '60')
  const limited = await response.json()
  assert.equal(limited.error.code, 'model_rate_limit')
  assert.equal(limited.transcript, 'Saturn sometimes opens to a blank screen.')
  const draft = { id: crypto.randomUUID(), kind: 'bug', title: 'Blank screen at Saturn', body: limited.transcript }
  const request = { confirmPublic: true, drafts: [draft] }
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const submission = await (await call(env, 'submit', request)).json()
    assert.equal(submission.results[0].url, 'https://github.com/' + repo + '/issues/45')
  }
  assert.equal(issues.length, 1)
  assert.deepEqual(issues[0].labels, ['public-feedback', 'needs-triage', 'bug', 'needs-human-review'])
  assert.match(issues[0].body, /Needs maintainer review/)
})

test('one report can split into independent drafts and only the selected confirmed drafts are sent', async t => {
  const { env } = fakeEnvironment(t, () => ({
    response: JSON.stringify({ drafts: [
      { kind: 'feature', title: 'Swipe destination cards', body: 'Please add swipe navigation to the row.',
        verdict: 'likely-closed', relation: 'duplicate', reason: 'Already covered by #21.', refs: ['#21'] },
      { kind: 'bug', title: 'Blank Saturn view', body: 'Saturn sometimes opens to a blank screen.', verdict: 'ready',
        relation: 'none', reason: 'No related report found.', refs: [] },
    ] }),
  }))
  const issues = []
  fakeGitHub(t, fields => {
    issues.push(fields)
    return Response.json({ number: 46, labels: fields.labels })
  })
  const reviewed = await (await call(env, 'review', { text: 'I want to swipe the cards, and Saturn is sometimes blank.' })).json()
  assert.deepEqual(reviewed.drafts.map(draft => draft.verdict), ['likely-closed', 'ready'])
  const [duplicate, newBug] = reviewed.drafts.map(draft => ({ ...draft, id: crypto.randomUUID() }))
  const unconfirmed = await call(env, 'submit', { confirmPublic: true, drafts: [duplicate] })
  assert.equal(unconfirmed.status, 400)
  assert.equal(issues.length, 0)
  await call(env, 'submit', { confirmPublic: true, drafts: [newBug] })
  assert.deepEqual(issues.map(issue => issue.title), ['Blank Saturn view'])
  assert.deepEqual(issues[0].labels, ['public-feedback', 'needs-triage', 'bug'])
})

test('a rejected issue in a batch does not undo a successful issue or duplicate it on retry', async t => {
  const { env } = fakeEnvironment(t)
  const calls = []
  fakeGitHub(t, fields => {
    calls.push(fields.title)
    if (fields.title === 'Another issue' && calls.length === 2) return Response.json({}, { status: 422 })
    return Response.json({ number: 49 + calls.length, labels: fields.labels })
  })
  const drafts = ['First issue', 'Another issue'].map(title =>
    ({ id: crypto.randomUUID(), kind: 'bug', title, body: 'The scene is blank after leaving the galaxy.' }))
  const body = { confirmPublic: true, drafts }
  const first = await (await call(env, 'submit', body)).json()
  assert.match(first.results[0].url, /\/50$/)
  assert.match(first.results[1].error, /could not accept/)
  const second = await (await call(env, 'submit', body)).json()
  assert.match(second.results[0].url, /\/50$/)
  assert.match(second.results[1].url, /\/52$/)
  assert.deepEqual(calls, ['First issue', 'Another issue', 'Another issue'])
})

test('review can change the selected report type and flag cited overlap for triage', async t => {
  const { env } = fakeEnvironment(t, (_model, { messages }) => {
    assert.equal(JSON.parse(messages[1].content).kind, 'bug')
    return { response: JSON.stringify({ drafts: [{
      kind: 'feature', title: 'Customize destination card size',
      body: 'Add an option to change the size of destination cards.',
      verdict: 'ready', relation: 'none', refs: ['#21'],
    }] }) }
  })
  const issues = []
  fakeGitHub(t, fields => {
    issues.push(fields)
    return Response.json({ number: 53, labels: fields.labels })
  })
  const review = await (await call(env, 'review', {
    kind: 'bug', text: 'Add an option to change the size of destination cards.',
  })).json()
  const [report] = review.drafts
  assert.equal(report.kind, 'feature')
  assert.equal(report.verdict, 'review')
  assert.match(report.references[0].url, /\/issues\/21$/)
  const response = await call(env, 'submit', {
    confirmPublic: true, drafts: [{ ...report, id: crypto.randomUUID() }],
  })
  assert.equal(response.status, 200)
  assert.deepEqual(issues[0].labels, ['public-feedback', 'needs-triage', 'feature-request'])
})

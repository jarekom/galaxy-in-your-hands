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

const cardsIssue = { number: 21, title: 'Scroll the destination cards', body: 'Add arrows and swipes.', state: 'closed' }

function fakeGitHub(t, create, routes = {}) {
  const before = globalThis.fetch
  const reads = []
  t.after(() => { globalThis.fetch = before })
  globalThis.fetch = async (input, options) => {
    const url = new URL(input)
    if (url.hostname === 'challenges.cloudflare.com') {
      if (routes[url.pathname]) return routes[url.pathname](url, options)
      return Response.json({ success: true, hostname: 'atlas.example', action: 'feedback_' + options.body.get('response') })
    }
    assert.equal(url.hostname, 'api.github.com')
    if (url.pathname.startsWith('/app/installations/')) {
      assert.match(options.headers.Authorization, /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/)
      const install = JSON.parse(options.body)
      assert.deepEqual(install.repositories, ['skygrab'])
      if (install.permissions) assert.deepEqual(install.permissions, { issues: 'read', pull_requests: 'read', contents: 'read' })
      return Response.json({ token: install.permissions ? 'review-token' : 'submit-token',
        expires_at: new Date(Date.now() + 3600000).toISOString() })
    }
    if (options.method === 'POST') assert.equal(options.headers.Authorization, 'Bearer submit-token')
    else if (options.headers.Authorization === 'Bearer review-token') reads.push(url)
    else assert.equal(options.headers.Authorization, 'Bearer submit-token')
    const route = routes[url.pathname]
    if (route) return route(url, options)
    if (url.pathname.endsWith('/readme')) return new Response('SkyGrab explores observed galaxies.')
    if (url.pathname === '/search/issues') return Response.json({ items: [], incomplete_results: false })
    if (url.pathname.endsWith('/issues')) {
      if (options.method === 'POST') return create(JSON.parse(options.body))
      return Response.json([cardsIssue])
    }
    if (url.pathname.endsWith('/labels')) return Response.json(JSON.parse(options.body).labels.map(name => ({ name })))
    throw new Error('Unexpected fixture request')
  }
  return reads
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

test('feedback opens with a five-minute pass for one review and only its assigned drafts', async t => {
  t.mock.timers.enable({ apis: ['Date'] })
  const draft = { kind: 'bug', title: 'Blank screen at Saturn', body: 'Saturn sometimes opens to a blank screen.' }
  let reviews = 0, issues = 0, validations = 0
  const { env } = fakeEnvironment(t, () => {
    reviews += 1
    return { response: { drafts: [draft] } }
  })
  fakeGitHub(t, fields => {
    issues += 1
    return Response.json({ number: 46, labels: fields.labels })
  }, {
    '/turnstile/v0/siteverify': () => {
      validations += 1
      return Response.json({ success: true, hostname: 'atlas.example', action: 'feedback_start' })
    },
  })
  const id = crypto.randomUUID()
  const authorize = draftIds => call(env, 'authorize', { draftIds })
  const response = await authorize([id])
  assert.equal(response.status, 200)
  const { feedbackPass, expiresInMs } = await response.json()
  assert.equal(expiresInMs, 5 * 60 * 1000)
  assert.equal((await authorize([crypto.randomUUID()])).status, 400)
  const review = () => call(env, 'review', { token: undefined, kind: draft.kind, text: draft.body, feedbackPass })
  const reviewsOut = await Promise.all([review(), review()])
  assert.deepEqual(reviewsOut.map(result => result.status).sort(), [200, 400])
  const submit = draftId => call(env, 'submit', {
    token: undefined, feedbackPass, confirmPublic: true, drafts: [{ ...draft, id: draftId }],
  })
  assert.equal((await submit(crypto.randomUUID())).status, 400)
  assert.equal(issues, 0)
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const sent = await (await submit(id)).json()
    assert.equal(sent.results[0].url, 'https://github.com/' + repo + '/issues/46')
  }
  assert.equal(reviews, 1)
  assert.equal(issues, 1)
  assert.equal(validations, 2)
  t.mock.timers.tick(5 * 60 * 1000)
  const expired = await submit(id)
  assert.equal(expired.status, 400)
  assert.equal((await expired.json()).error.code, 'feedback_verification_required')
})

test('one human check authorizes reviewed edits and retries only for the reserved drafts', async t => {
  t.mock.timers.enable({ apis: ['Date'] })
  const draft = { kind: 'bug', title: 'Blank screen at Saturn', body: 'Saturn sometimes opens to a blank screen.' }
  const { env } = fakeEnvironment(t, () => ({ response: { drafts: [draft] } }))
  const id = crypto.randomUUID()
  let checks = 0, issues = 0
  fakeGitHub(t, fields => {
    issues += 1
    assert.equal(fields.title, 'Saturn opens to a blank screen')
    return Response.json({ number: 45, labels: fields.labels })
  }, {
    '/turnstile/v0/siteverify': () => {
      assert.equal(++checks, 1)
      return Response.json({ success: true, hostname: 'atlas.example', action: 'feedback_review' })
    },
  })

  const review = await (await call(env, 'review', { kind: 'bug', text: draft.body, draftIds: [id] })).json()
  assert.equal(typeof review.submissionPass, 'string')
  const edited = { ...review.drafts[0], title: 'Saturn opens to a blank screen', id }
  const submit = (drafts, submissionPass = review.submissionPass) => call(env, 'submit', {
    token: undefined, confirmPublic: true, drafts, submissionPass,
  })
  assert.equal((await submit([{ ...edited, id: crypto.randomUUID() }])).status, 400)
  assert.equal((await submit([edited], review.submissionPass + 'a')).status, 400)
  assert.equal((await submit([edited], review.drafts[0].receipt)).status, 400)
  assert.equal(issues, 0)
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const submission = await (await submit([edited])).json()
    assert.equal(submission.results[0].url, 'https://github.com/' + repo + '/issues/45')
  }
  assert.equal(issues, 1)
  assert.equal(checks, 1)
  t.mock.timers.tick(15 * 60 * 1000)
  const expired = await submit([edited])
  assert.equal(expired.status, 400)
  assert.equal((await expired.json()).error.code, 'submission_verification_required')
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
  const id = crypto.randomUUID()
  const response = await call(env, 'review', {
    audio: encodeBase64(encodeWav(new Float32Array(16000))), draftIds: [id],
  })
  assert.equal(response.status, 429)
  assert.equal(response.headers.get('Retry-After'), '60')
  const limited = await response.json()
  assert.equal(limited.error.code, 'model_rate_limit')
  assert.equal(limited.transcript, 'Saturn sometimes opens to a blank screen.')
  const draft = { id, kind: 'bug', title: 'Blank screen at Saturn', body: limited.transcript }
  const request = { token: undefined, submissionPass: limited.submissionPass, confirmPublic: true, drafts: [draft] }
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const submission = await (await call(env, 'submit', request)).json()
    assert.equal(submission.results[0].url, 'https://github.com/' + repo + '/issues/45')
  }
  assert.equal(issues.length, 1)
  assert.deepEqual(issues[0].labels, ['public-feedback', 'needs-triage', 'bug', 'needs-human-review'])
  assert.match(issues[0].body, /Needs maintainer review/)
})

test('one report can split into independent drafts and only the selected confirmed drafts are sent', async t => {
  let reviewCalls = 0
  const { env } = fakeEnvironment(t, () => {
    const drafts = [
      { kind: 'feature', title: 'Swipe destination cards', body: 'Please add swipe navigation to the row.',
        verdict: 'likely-closed', relation: 'duplicate', reason: 'Already covered by #21.', refs: ['#21'] },
      { kind: 'bug', title: 'Blank Saturn view', body: 'Saturn sometimes opens to a blank screen.', verdict: 'ready',
        relation: 'none', reason: 'No related report found.', refs: [] },
      { kind: 'feature', title: 'Choose orbit colours', body: 'Let visitors choose the colours of their orbit paths.', verdict: 'ready',
        relation: 'none', refs: [] },
    ]
    return { response: {
      drafts,
      ...(++reviewCalls === 1 ? { lookups: [
        { kind: 'issue', number: 21 }, { kind: 'search', target: 'issues', query: 'Saturn blank' },
      ] } : {}),
    } }
  })
  const issues = []
  const reads = fakeGitHub(t, fields => {
    issues.push(fields)
    return Response.json({ number: 46, labels: fields.labels })
  }, { ['/repos/' + repo + '/issues/21']: () => Response.json({ ...cardsIssue, state: 'open' }) })
  const reviewed = await (await call(env, 'review', {
    text: 'I want to swipe the cards, Saturn is sometimes blank, and I want to choose the orbit colours.',
  })).json()
  assert.deepEqual(reviewed.drafts.map(draft => draft.verdict), ['likely-closed', 'ready', 'review'])
  assert.equal(reviewCalls, 2)
  assert.equal(reads.length, 4)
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

test('review can inspect an older report and deployed code with a bounded, server-only lookup', async t => {
  const report = { kind: 'bug', title: 'Galaxy switch stutters', body: 'The pan stutters going from Andromeda to the Milky Way.',
    verdict: 'likely-closed', relation: 'duplicate', refs: ['#14', 'file:navigation.js'] }
  const deployed = 'a'.repeat(40)
  const marker = 'fixture source text only seen by the reviewer'
  let modelCalls = 0
  const { env } = fakeEnvironment(t, (_model, { messages }) => {
    const input = JSON.parse(messages[1].content)
    if (++modelCalls === 1) {
      assert.equal(input.project.entries.some(entry => entry.id === '#14'), false)
      return { response: { drafts: [report], lookups: [
        { kind: 'issue', number: 14 }, { kind: 'file', path: 'navigation.js', match: 'galaxyPan' },
        { kind: 'commit', sha: deployed },
      ] } }
    }
    assert.match(input.project.evidence.entries[0].body, /uneven frames/)
    assert.match(input.project.evidence.snippets[0].text, /fixture source text/)
    return { response: { drafts: [report], toolTrace: marker, lookups: [{ kind: 'issue', number: 99 }] } }
  })
  env.FEEDBACK_DEPLOYED_COMMIT = deployed
  const reads = fakeGitHub(t, () => assert.fail('Review cannot create issues'), {
    ['/repos/' + repo + '/issues/14']: () => Response.json({
      number: 14, title: 'Smooth camera motion between galaxies', body: 'Keep camera movement continuous even on uneven frames.',
      state: 'closed', state_reason: 'completed',
    }),
    ['/repos/' + repo + '/contents/navigation.js']: url => {
      assert.equal(url.searchParams.get('ref'), deployed)
      const source = 'function galaxyPan() { /* ' + marker + ' */ }'
      return Response.json({ type: 'file', encoding: 'base64', size: source.length, content: Buffer.from(source).toString('base64') })
    },
  })
  const response = await call(env, 'review', { kind: 'bug', text: report.body })
  const payload = await response.text()
  const value = JSON.parse(payload)
  assert.equal(response.status, 200)
  assert.equal(modelCalls, 2)
  assert.equal(reads.length, 4)
  assert.equal(value.drafts[0].verdict, 'review')
  assert.match(value.drafts[0].reason, /regression/)
  assert.deepEqual(value.drafts[0].references.map(ref => ref.url), [
    'https://github.com/' + repo + '/issues/14',
    'https://github.com/' + repo + '/blob/' + deployed + '/navigation.js#L1',
  ])
  assert.deepEqual(Object.keys(value), ['drafts'])
  assert.doesNotMatch(payload, /fixture source text|toolTrace|lookups|review-token/)
  const [receipt] = value.drafts[0].receipt.split('.')
  assert.doesNotMatch(Buffer.from(receipt, 'base64url').toString(), /fixture source text|lookups|review-token/)
})

test('a failed final review preserves the provisional report and requests maintainer review', async t => {
  const draft = { kind: 'feature', title: 'Name custom routes', body: 'Allow visitors to name custom routes.', verdict: 'ready' }
  let calls = 0
  const { env, sqlite } = fakeEnvironment(t, () => {
    if (++calls === 2) throw Object.assign(new Error('429 rate limited'), { status: 429 })
    return { response: { drafts: [draft], lookups: [
      { kind: 'search', target: 'issues', query: 'repo:elsewhere/routes custom names' },
      { kind: 'file', path: '../hidden.js' },
    ] } }
  })
  const posted = []
  const reads = fakeGitHub(t, fields => {
    posted.push(fields)
    return Response.json({ number: 58, labels: fields.labels })
  }, {
    '/search/issues': url => {
      const query = url.searchParams.get('q')
      assert.equal(query.match(/repo:/g)?.length, 1)
      assert.ok(query.startsWith('repo:' + repo + ' '))
      return Response.json({ items: [], incomplete_results: false })
    },
  })
  const review = await (await call(env, 'review', { kind: 'feature', text: draft.body })).json()
  assert.equal(calls, 2)
  assert.equal(reads.length, 3)
  assert.equal(sqlite.prepare('SELECT used FROM feedback_quotas WHERE kind = ?').get('review').used, 2)
  assert.equal(review.drafts[0].verdict, 'review')
  assert.equal(review.drafts[0].title, draft.title)
  assert.equal(review.drafts[0].needsHumanReview, true)
  await call(env, 'submit', { confirmPublic: true, drafts: [{ ...review.drafts[0], id: crypto.randomUUID() }] })
  assert.equal(posted.length, 1)
  assert.ok(posted[0].labels.includes('needs-human-review'))
})

test('shipped feature advice checks the deployed revision within the same read budget', async t => {
  const draft = { kind: 'feature', title: 'Playback controls', body: 'Add playback controls to the map.',
    verdict: 'likely-closed', relation: 'shipped', refs: ['#22'] }
  const deployed = 'a'.repeat(40)
  const merge = 'b'.repeat(40)
  let calls = 0
  const { env } = fakeEnvironment(t, () => ({
    response: { drafts: [draft], ...(++calls === 1 ? { lookups: [{ kind: 'pull', number: 22 }] } : {}) },
  }))
  env.FEEDBACK_DEPLOYED_COMMIT = deployed
  const reads = fakeGitHub(t, () => assert.fail('Review cannot create issues'), {
    ['/repos/' + repo + '/pulls/22']: () => Response.json({
      number: 22, title: 'Add playback controls', body: 'Playback controls for the map.',
      state: 'closed', merged: true, merge_commit_sha: merge,
    }),
    ['/repos/' + repo + '/compare/' + merge + '...' + deployed]: () => Response.json({ merge_base_commit: { sha: merge } }),
  })
  const review = await (await call(env, 'review', { kind: 'feature', text: draft.body })).json()
  assert.equal(review.drafts[0].verdict, 'likely-closed')
  assert.equal(reads.length, 4)
  assert.equal(reads.filter(url => url.pathname.endsWith('/pulls/22')).length, 1)
})

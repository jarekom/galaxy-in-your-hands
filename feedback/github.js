import { FeedbackError } from './server.js'
import { decodeBase64, encodeBase64 } from './base64.js'

const api = 'https://api.github.com'
const encoder = new TextEncoder()
const installationTokens = new Map()
const shaPattern = /^[a-f0-9]{40}$/i
const repoPattern = /^[\w-]+\/[\w.-]+$/
const url64 = (bytes) => encodeBase64(bytes, true)

export function repository(env) {
  const value = env.FEEDBACK_GITHUB_REPO
  if (typeof value !== 'string' || !repoPattern.test(value)) throw new Error('Invalid feedback repository')
  return value
}

export function hasGitHubApp(env) {
  return Boolean(newIssueUrl(env) && env.GITHUB_APP_ID && env.GITHUB_INSTALLATION_ID && env.GITHUB_APP_PRIVATE_KEY)
}

export function newIssueUrl(env) {
  const value = env.FEEDBACK_GITHUB_REPO
  return typeof value === 'string' && repoPattern.test(value) ? 'https://github.com/' + value + '/issues/new' : null
}

export class GitHubError extends Error {
  constructor(status) {
    super('GitHub request failed')
    this.status = status
  }
}

async function requestGitHub(path, token, options = {}) {
  const response = await fetch(api + path, {
    method: options.body ? 'POST' : 'GET',
    headers: {
      Accept: options.accept || 'application/vnd.github+json',
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json',
      'User-Agent': 'SkyGrab-Feedback',
      'X-GitHub-Api-Version': '2022-11-28',
    },
    body: options.body && JSON.stringify(options.body),
    signal: AbortSignal.timeout(8000),
  })
  if (!response.ok) throw new GitHubError(response.status)
  return response
}

function derLength(size) {
  if (size < 128) return [size]
  return size < 256 ? [0x81, size] : [0x82, size >> 8, size & 255]
}

function privateKeyBytes(pem) {
  const key = decodeBase64(pem.replace(/-----[^\n-]+-----/g, '').replace(/\s/g, ''))
  if (!pem.includes('BEGIN RSA PRIVATE KEY')) return key
  // GitHub commonly downloads PKCS#1. Web Crypto imports the same RSA key wrapped in PKCS#8.
  const rsaAlgorithm = [0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 1, 1, 1, 5, 0]
  const contents = [2, 1, 0, ...rsaAlgorithm, 4, ...derLength(key.length), ...key]
  return Uint8Array.from([0x30, ...derLength(contents.length), ...contents])
}

async function mintInstallationToken(env, repo) {
  const now = Math.floor(Date.now() / 1000)
  const jwt = url64(encoder.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))) + '.' +
    url64(encoder.encode(JSON.stringify({ iss: String(env.GITHUB_APP_ID), iat: now - 45, exp: now + 480 })))
  const key = await crypto.subtle.importKey('pkcs8', privateKeyBytes(env.GITHUB_APP_PRIVATE_KEY),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign'])
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, encoder.encode(jwt))
  const response = await requestGitHub('/app/installations/' + encodeURIComponent(env.GITHUB_INSTALLATION_ID) + '/access_tokens',
    jwt + '.' + url64(new Uint8Array(signature)), { body: { repositories: [repo.split('/')[1]] } })
  const result = await response.json()
  if (typeof result.token !== 'string' || !Number.isFinite(Date.parse(result.expires_at))) throw new Error('GitHub token unavailable')
  return { token: result.token, expires: Date.parse(result.expires_at) }
}

export async function githubToken(env) {
  if (!hasGitHubApp(env)) throw new FeedbackError('github_unavailable', 'GitHub submissions are temporarily unavailable. Copy your draft and try again later.')
  const repo = repository(env)
  const scope = [repo, env.GITHUB_APP_ID, env.GITHUB_INSTALLATION_ID].join(':')
  const previous = installationTokens.get(scope)
  if (previous?.expires > Date.now() + 60_000) return previous.token
  const next = await mintInstallationToken(env, repo)
  installationTokens.set(scope, next)
  return next.token
}

export function issueUrl(env, number) {
  return 'https://github.com/' + repository(env) + '/issues/' + number
}

function repoApi(env, path, token, options) {
  return requestGitHub('/repos/' + repository(env) + path, token, options)
}

async function getPages(env, path, token, maxPages) {
  const items = []
  for (let page = 1; page <= maxPages; page += 1) {
    const response = await repoApi(env, path + '&per_page=100&page=' + page, token)
    const data = await response.json()
    if (!Array.isArray(data)) throw new Error('Invalid GitHub listing')
    items.push(...data)
    if (!/rel="next"/.test(response.headers.get('Link') || '')) return { items, complete: true }
  }
  return { items, complete: false }
}

export async function projectContext(env, origin, defer) {
  const repo = repository(env)
  const cacheKey = new Request(origin + '/api/feedback?context=' + encodeURIComponent(repo))
  const cache = globalThis.caches?.default
  const cached = await cache?.match(cacheKey)
  if (cached) return cached.json()
  const token = await githubToken(env)
  const accept = 'application/vnd.github.raw+json'
  const [issues, comments, readme, changes] = await Promise.all([
    getPages(env, '/issues?state=all&sort=updated', token, 2),
    getPages(env, '/issues/comments?sort=updated&direction=desc', token, 1).catch(() => ({ items: [], complete: false })),
    repoApi(env, '/readme', token, { accept }).then(response => response.text()),
    repoApi(env, '/contents/CHANGELOG.md', token, { accept }).then(response => response.text()).catch(() => ''),
  ])
  const entries = issues.items.filter(item => Number.isSafeInteger(item.number) && typeof item.title === 'string')
    .map(item => ({
      id: '#' + item.number,
      title: item.title.slice(0, 120),
      state: item.pull_request?.merged_at ? 'merged' : item.state_reason || item.state,
      pull: Boolean(item.pull_request),
      body: (item.body || '').slice(0, issues.items.length < 30 ? 360 : 80),
    }))
  const publicComments = comments.items
    .filter(item => !item.performed_via_github_app && ['OWNER', 'MEMBER', 'COLLABORATOR'].includes(item.author_association))
    .slice(0, 10).map(item => ({ issue: '#' + item.issue_url?.split('/').pop(), body: (item.body || '').slice(0, 140) }))
  const project = {
    entries,
    publicComments,
    readme: readme.split(/\n(?=## )/)[0].slice(0, 900),
    changes: changes.split(/\r?\n/).filter(line => /^(## |\s*- )/.test(line)).join('\n').slice(0, 1200),
    complete: issues.complete && comments.complete && Boolean(changes),
  }
  if (cache) defer(cache.put(cacheKey, Response.json(project, { headers: { 'Cache-Control': 'public, max-age=300' } })).catch(() => {}))
  return project
}

export async function isPullDeployed(env, number) {
  const deployed = env.FEEDBACK_DEPLOYED_COMMIT
  if (!shaPattern.test(deployed || '')) return false
  try {
    const token = await githubToken(env)
    const pull = await (await repoApi(env, '/pulls/' + number, token)).json()
    if (!pull.merged || !shaPattern.test(pull.merge_commit_sha || '')) return false
    if (deployed === pull.merge_commit_sha) return true
    const comparison = await (await repoApi(env, '/compare/' + pull.merge_commit_sha + '...' + deployed, token)).json()
    return comparison.merge_base_commit?.sha === pull.merge_commit_sha
  } catch {
    return false
  }
}

export async function createIssue(env, token, fields) {
  const result = await (await repoApi(env, '/issues', token, { body: fields })).json()
  if (!Number.isSafeInteger(result.number) || result.number < 1) throw new Error('Unknown issue number')
  return { number: result.number, labels: (result.labels || []).map(label => label.name || label) }
}

export async function addIssueLabels(env, token, number, labels) {
  const response = await repoApi(env, '/issues/' + number + '/labels', token, { body: { labels } })
  const applied = (await response.json()).map(label => label.name)
  return labels.every(label => applied.includes(label))
}

export async function findSubmission(env, token, marker) {
  const { items } = await getPages(env, '/issues?state=all&sort=created&direction=desc', token, 1)
  return items.find(item => !item.pull_request && item.body?.includes(marker))?.number
}

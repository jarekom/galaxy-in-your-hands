import { decodeBase64 } from './base64.js'
import { contextEntry } from './github.js'

const shaPattern = /^[a-f0-9]{40}$/i
const sourcePattern = /\.(?:[cm]?[jt]sx?|css|html|json|md)$/i
const validPath = path => typeof path === 'string' && path.length <= 180 && sourcePattern.test(path) &&
  path.split('/').every(part => /^[a-z0-9][a-z0-9_.-]*$/i.test(part))
const validNumber = number => Number.isSafeInteger(number) && number > 0
const validText = (value, limit) => typeof value === 'string' && value.length > 0 && value.length <= limit
const text = (value, limit) => typeof value === 'string' ? value.slice(0, limit) : ''
const words = value => value.toLowerCase().match(/[\p{L}\p{N}_-]+/gu) || []

async function json(response) {
  return (await response)?.json().catch(() => null)
}

export function searchedDraft(searches, draft) {
  const draftWords = new Set(words(draft.title + ' ' + draft.body))
  return searches.some(terms => terms.every(term => draftWords.has(term)))
}

export async function lookupEvidence(github, plan, deployed) {
  const evidence = { entries: [], snippets: [], searches: [], incomplete: plan.length > 2 }
  const revision = shaPattern.test(deployed || '') ? deployed : null
  const root = 'https://github.com/' + github.repo

  async function readFile(path, match) {
    if (!validPath(path)) return false
    const encoded = path.split('/').map(encodeURIComponent).join('/')
    const file = await json(github.fromRepo('/contents/' + encoded + (revision ? '?ref=' + revision : '')))
    if (file?.type !== 'file' || !Number.isSafeInteger(file.size) || file.size > 150_000 ||
      file.encoding !== 'base64' || !validText(file.content, 210_000)) return false
    let source
    try {
      source = new TextDecoder('utf-8', { fatal: true }).decode(decodeBase64(file.content.replace(/\s/g, '')))
    } catch {
      return false
    }
    const hit = validText(match, 100) ? source.toLowerCase().indexOf(match.toLowerCase()) : -1
    const start = Math.max(0, hit - 600)
    const line = source.slice(0, start).split('\n').length
    evidence.snippets.push({
      id: 'file:' + path, title: path, text: source.slice(start, start + 2200),
      version: revision ? 'deployed commit' : 'default branch',
      url: root + '/blob/' + (revision || 'HEAD') + '/' + encoded + '#L' + line,
    })
    return true
  }

  async function readReport(kind, number) {
    if (!validNumber(number)) return false
    const endpoint = kind === 'pull' ? '/pulls/' : '/issues/'
    const record = contextEntry(await json(github.fromRepo(endpoint + number)), 1200)
    if (!record) return false
    evidence.entries.push({ ...record, detailed: true })
    return true
  }

  async function readChange(kind, value) {
    const pull = kind === 'pull-patch'
    if (pull ? !validNumber(value) : typeof value !== 'string' || !shaPattern.test(value)) return false
    const record = await json(github.fromRepo(pull ? '/pulls/' + value + '/files?per_page=4' : '/commits/' + value))
    const files = pull ? record : record?.files
    if (!Array.isArray(files)) return false
    const patch = files.slice(0, 4).map(file =>
      [text(file.filename, 180), text(file.patch, 640)].filter(Boolean).join('\n')).join('\n\n')
    evidence.snippets.push({
      id: pull ? 'patch:#' + value : 'commit:' + value,
      title: pull ? 'Changes in #' + value : 'Commit ' + value.slice(0, 8),
      text: [pull ? '' : text(record.commit?.message, 450), patch].filter(Boolean).join('\n\n'),
      url: root + (pull ? '/pull/' + value + '/files' : '/commit/' + value),
    })
    return true
  }

  async function search(lookup) {
    const { target, query } = lookup
    if (!['issues', 'code', 'commits'].includes(target) || !validText(query, 100)) return false
    const keywords = [...new Set(words(query))].slice(0, 5)
    if (!keywords.length) return false
    const q = ['repo:' + github.repo, ...keywords.map(word => '"' + word + '"')].join(' ')
    const result = await json(github.read('/search/' + target + '?per_page=4&q=' + encodeURIComponent(q)))
    if (!Array.isArray(result?.items)) return false
    const hits = result.items.slice(0, 4)
    if (target === 'issues') {
      if (result.incomplete_results === false) evidence.searches.push(keywords)
      evidence.entries.push(...hits.map(item => contextEntry(item, 480)).filter(Boolean))
      if (lookup.expand === true && hits.length) {
        const first = hits[0]
        if (!await readReport(first.pull_request ? 'pull' : 'issue', first.number)) return false
      }
    } else if (target === 'code') {
      const hit = hits.find(item => validPath(item.path))
      if (hit && !await readFile(hit.path, keywords[0])) return false
    } else {
      const hit = hits.find(item => typeof item.sha === 'string' && shaPattern.test(item.sha))
      if (hit && !await readChange('commit', hit.sha)) return false
    }
    return result.incomplete_results === false
  }

  for (const lookup of plan.slice(0, 2)) {
    let found = false
    if (lookup?.kind === 'search') found = await search(lookup)
    if (lookup?.kind === 'issue' || lookup?.kind === 'pull') found = await readReport(lookup.kind, lookup.number)
    if (lookup?.kind === 'file') found = await readFile(lookup.path, lookup.match)
    if (lookup?.kind === 'pull-patch') found = await readChange(lookup.kind, lookup.number)
    if (lookup?.kind === 'commit') found = await readChange(lookup.kind, lookup.sha)
    if (!found) evidence.incomplete = true
  }
  return evidence
}

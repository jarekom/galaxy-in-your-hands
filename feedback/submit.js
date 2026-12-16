import { maxFeedbackDrafts } from '../feedback-limits.js'
import { addIssueLabels, createIssue, findSubmission, GitHubError, githubToken, issueUrl, repository } from './github.js'
import { digestDraft, FeedbackError, normalizeDraft, readReview, reserveQuota, uuidPattern } from './server.js'

function issueFields(draft, review, id) {
  // The report is public prose. Keep visitor text from issuing mentions, hidden comments or image embeds.
  const title = draft.title.replace(/@/g, '@\u200b')
  const text = draft.body.replace(/[&<>]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[char])
    .replace(/@/g, '@\u200b').replace(/!\[/g, '\\![')
  const status = review?.needsHumanReview
    ? 'Needs maintainer review. The related-work check did not finish.'
    : review
    ? 'AI feedback check: ' + { ready: 'no known match', review: 'review suggested', 'likely-closed': 'possible closure flagged' }[review.verdict]
    : 'Needs maintainer review. The AI check was skipped, unavailable, or the draft changed after review.'
  const links = (review?.references || []).map(link => '- ' + link.url)
  return {
    title,
    body: [text, '---', 'Submitted from SkyGrab public feedback.\n' + status,
      links.join('\n'), '<!-- genesis-feedback:' + id + ' -->'].filter(Boolean).join('\n\n'),
    labels: ['public-feedback', 'needs-triage', draft.kind === 'bug' ? 'bug' : 'feature-request',
      ...(!review || review.needsHumanReview ? ['needs-human-review'] : [])],
  }
}

const busyMessage = 'GitHub could be processing this report. Retry this same draft in a moment to check for its issue.'

async function recordIssue(db, id, number) {
  await db.prepare('UPDATE feedback_submissions SET issue_number = ? WHERE id = ?').bind(number, id).run()
}

async function submitDraft(env, token, item) {
  const { id, draft, review } = item
  const db = env.FEEDBACK_DB
  const key = repository(env) + ':' + id
  const digest = await digestDraft(draft)
  const fields = issueFields(draft, review, id)
  const claimed = await db.prepare(`
    INSERT INTO feedback_submissions (id, digest) VALUES (?, ?)
    ON CONFLICT (id) DO NOTHING RETURNING id
  `).bind(key, digest).first()
  if (!claimed) {
    const previous = await db.prepare('SELECT digest, issue_number FROM feedback_submissions WHERE id = ?').bind(key).first()
    if (previous?.digest !== digest) throw new FeedbackError('draft_changed', 'This submission changed while GitHub was processing it. Check the original draft first.', 409)
    let number = previous.issue_number
    if (!number) {
      number = await findSubmission(env, token, '<!-- genesis-feedback:' + id + ' -->').catch(() => null)
      if (!number) throw new FeedbackError('submission_pending', busyMessage, 409)
      await recordIssue(db, key, number).catch(() => {})
    }
    const applied = await addIssueLabels(env, token, number, fields.labels).catch(() => false)
    return { id, url: issueUrl(env, number), labelsPending: !applied }
  }
  let attempted = false
  try {
    if (!await reserveQuota(db, 'submission', 50)) {
      throw new FeedbackError('submission_limit', 'Feedback submissions have reached their daily limit. Copy your draft and try again tomorrow.', 429)
    }
    attempted = true
    const issue = await createIssue(env, token, fields)
    await recordIssue(db, key, issue.number).catch(() => {})
    const applied = fields.labels.every(label => issue.labels.includes(label)) ||
      await addIssueLabels(env, token, issue.number, fields.labels).catch(() => false)
    return { id, url: issueUrl(env, issue.number), labelsPending: !applied }
  } catch (error) {
    const rejected = error instanceof GitHubError && error.status >= 400 && error.status < 500 && error.status !== 408
    if (!attempted || rejected) {
      await db.prepare('DELETE FROM feedback_submissions WHERE id = ? AND issue_number IS NULL').bind(key).run()
      if (error instanceof FeedbackError) throw error
      throw new FeedbackError('github_unavailable', 'GitHub could not accept this draft. Your text is still here. Try again later or copy it.')
    }
    throw new FeedbackError('submission_pending', busyMessage, 409)
  }
}

export async function submitFeedback(body, env) {
  if (!env.FEEDBACK_DB) throw new FeedbackError('submission_unavailable', 'Submissions are temporarily unavailable. Copy your draft and try again later.')
  if (body.confirmPublic !== true || !Array.isArray(body.drafts) ||
      !body.drafts.length || body.drafts.length > maxFeedbackDrafts) {
    throw new FeedbackError('invalid_submission', 'Select at least one draft and confirm that it will be public.', 400)
  }
  const items = []
  const ids = new Set()
  for (const value of body.drafts) {
    const draft = normalizeDraft(value)
    if (!draft || typeof value.id !== 'string' || !uuidPattern.test(value.id) || ids.has(value.id)) {
      throw new FeedbackError('invalid_draft', 'Give each selected draft a title and a short description.', 400)
    }
    ids.add(value.id)
    const review = await readReview(env.FEEDBACK_RECEIPT_SECRET, draft, value.receipt)
    if (review?.verdict === 'likely-closed' && value.acknowledged !== true) {
      throw new FeedbackError('confirmation_required', 'Confirm that you want to submit the draft flagged as likely to be closed.', 400)
    }
    items.push({ id: value.id, draft, review })
  }
  let token
  try {
    token = await githubToken(env)
  } catch {
    throw new FeedbackError('github_unavailable', 'GitHub submissions are temporarily unavailable. Try again later or copy your draft.')
  }
  const results = []
  for (const item of items) {
    try {
      results.push(await submitDraft(env, token, item))
    } catch (error) {
      results.push({
        id: item.id,
        error: error instanceof FeedbackError ? error.message : 'This draft could not be sent. Try again or copy your draft.',
        pending: error?.code === 'submission_pending' || error?.code === 'draft_changed',
      })
    }
  }
  return { results }
}

import { hasGitHubApp, newIssueUrl } from '../../feedback/github.js'
import { prepareFeedback } from '../../feedback/review.js'
import { FeedbackError, errorResponse, json, readRequest, verifyVisitor } from '../../feedback/server.js'
import { submitFeedback } from '../../feedback/submit.js'

export function onRequestGet({ env }) {
  const siteKey = env.TURNSTILE_SITE_KEY || ''
  const enabled = Boolean(siteKey && env.TURNSTILE_SECRET_KEY && env.FEEDBACK_DB)
  return json({
    siteKey,
    manualIssueUrl: newIssueUrl(env),
    canReview: Boolean(enabled && env.AI && env.FEEDBACK_RECEIPT_SECRET && hasGitHubApp(env)),
    canSubmit: enabled && hasGitHubApp(env),
  })
}

export async function onRequestPost({ request, env, waitUntil }) {
  const state = {}
  try {
    const body = await readRequest(request)
    if (body.action === 'review') {
      await verifyVisitor(request, env, body.token, 'feedback_review')
      return json(await prepareFeedback(body, env, new URL(request.url).origin, waitUntil, state))
    }
    if (body.action === 'submit') {
      await verifyVisitor(request, env, body.token, 'feedback_submit')
      return json(await submitFeedback(body, env))
    }
    throw new FeedbackError('invalid_request', 'Choose a feedback action and try again.', 400)
  } catch (error) {
    return errorResponse(error, state)
  }
}

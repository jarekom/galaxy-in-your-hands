import { hasGitHubApp, newIssueUrl } from '../../feedback/github.js'
import { prepareFeedback } from '../../feedback/review.js'
import {
  allowsSubmission, authorizeFeedback, FeedbackError, errorResponse, json, readRequest, requireFeedbackPass,
  signSubmissionPass, verifyVisitor,
} from '../../feedback/server.js'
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
    const origin = new URL(request.url).origin
    if (body.action === 'authorize') return json(await authorizeFeedback(request, env, body, waitUntil))
    if (body.action === 'review') {
      if (body.feedbackPass !== undefined) {
        await requireFeedbackPass(env, origin, body)
      } else {
        await verifyVisitor(request, env, body.token, 'feedback_review')
        const pass = await signSubmissionPass(env.FEEDBACK_RECEIPT_SECRET, origin, body.draftIds)
        if (pass) state.submissionPass = pass
      }
      return json(await prepareFeedback(body, env, origin, waitUntil, state))
    }
    if (body.action === 'submit') {
      if (body.feedbackPass !== undefined) {
        await requireFeedbackPass(env, origin, body)
      } else if (body.submissionPass === undefined) {
        await verifyVisitor(request, env, body.token, 'feedback_submit')
      } else if (!env.TURNSTILE_SITE_KEY || !env.TURNSTILE_SECRET_KEY ||
          !await allowsSubmission(env.FEEDBACK_RECEIPT_SECRET, origin, body.submissionPass, body.drafts)) {
        throw new FeedbackError('submission_verification_required', 'Verify you’re a human again to send this feedback.', 400)
      }
      return json(await submitFeedback(body, env))
    }
    throw new FeedbackError('invalid_request', 'Choose a feedback action and try again.', 400)
  } catch (error) {
    return errorResponse(error, state)
  }
}

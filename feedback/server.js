import {
  feedbackKinds, maxAudioBytes, maxFeedbackDrafts, maxFeedbackLength, maxFeedbackTitle, recordingSampleRate,
} from '../feedback-limits.js'
import { decodeBase64, encodeBase64 } from './base64.js'

const encoder = new TextEncoder()
const feedbackVerificationMs = 5 * 60 * 1000
export const maxRequestBytes = Math.ceil(maxAudioBytes / 3) * 4 + 16000
export const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

export class FeedbackError extends Error {
  constructor(code, message, status = 503, retryAfter) {
    super(message)
    this.code = code
    this.status = status
    this.retryAfter = retryAfter
  }
}

export function json(value, status = 200, retryAfter) {
  const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
  if (retryAfter) headers['Retry-After'] = String(retryAfter)
  return Response.json(value, { status, headers })
}

export function errorResponse(error, extra) {
  const failure = error instanceof FeedbackError ? error
    : new FeedbackError('unavailable', 'Feedback is temporarily unavailable. Keep your draft and try again.')
  return json({ ...extra, error: { code: failure.code, message: failure.message, retryAfter: failure.retryAfter } },
    failure.status, failure.retryAfter)
}

export async function readRequest(request) {
  if (request.headers.get('origin') !== new URL(request.url).origin ||
      !/^application\/json(?:;|$)/i.test(request.headers.get('content-type') || '')) {
    throw new FeedbackError('invalid_request', 'Open the feedback form in SkyGrab and try again.', 400)
  }
  const tooLarge = () => new FeedbackError('too_large', 'This report is too large. Shorten the recording or type your feedback.', 413)
  if (Number(request.headers.get('content-length')) > maxRequestBytes) throw tooLarge()
  const reader = request.body?.getReader()
  const decoder = new TextDecoder()
  let contents = '', size = 0
  if (reader) {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > maxRequestBytes) {
        await reader.cancel()
        throw tooLarge()
      }
      contents += decoder.decode(value, { stream: true })
    }
    contents += decoder.decode()
  }
  try {
    const value = JSON.parse(contents)
    if (value && typeof value === 'object' && !Array.isArray(value)) return value
  } catch {}
  throw new FeedbackError('invalid_request', 'The report could not be read. Try again from the feedback form.', 400)
}

export async function verifyVisitor(request, env, token, action) {
  if (!env.TURNSTILE_SECRET_KEY || !env.TURNSTILE_SITE_KEY) {
    throw new FeedbackError('verification_unavailable', 'Verification is temporarily unavailable. Your draft can be copied or kept here.')
  }
  if (typeof token !== 'string' || !token || token.length > 2048) {
    throw new FeedbackError('verification_required', 'Complete the verification and try again.', 400)
  }
  try {
    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: new URLSearchParams({ secret: env.TURNSTILE_SECRET_KEY, response: token }),
      signal: AbortSignal.timeout(8000),
    })
    if (response.ok) {
      const result = await response.json()
      if (result.success && result.hostname === new URL(request.url).hostname && result.action === action) return
      if (!result['error-codes']?.includes('internal-error')) {
        throw new FeedbackError('verification_required', 'Verification expired or failed. Try again to get a fresh check.', 400)
      }
    }
  } catch (error) {
    if (error instanceof FeedbackError) throw error
  }
  throw new FeedbackError('verification_unavailable', 'Verification is temporarily unavailable. Try again or copy your draft.')
}

export async function reserveQuota(db, kind, limit) {
  const day = new Date().toISOString().slice(0, 10)
  const reservation = await db.prepare(`
    INSERT INTO feedback_quotas (day, kind, used) VALUES (?, ?, 1)
    ON CONFLICT (day, kind) DO UPDATE SET used = used + 1 WHERE used < ?
    RETURNING used
  `).bind(day, kind, limit).first()
  return Boolean(reservation)
}

export function readAudio(value) {
  if (typeof value !== 'string' || value.length > Math.ceil(maxAudioBytes / 3) * 4) return null
  try {
    const bytes = decodeBase64(value)
    if (bytes.length <= 44 || bytes.length > maxAudioBytes || bytes.length % 2) return null
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const tag = (offset) => String.fromCharCode(...bytes.subarray(offset, offset + 4))
    if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE' || tag(12) !== 'fmt ' || tag(36) !== 'data' ||
        view.getUint32(4, true) !== bytes.length - 8 || view.getUint32(16, true) !== 16 ||
        view.getUint16(20, true) !== 1 || view.getUint16(22, true) !== 1 ||
        view.getUint32(24, true) !== recordingSampleRate || view.getUint32(28, true) !== recordingSampleRate * 2 ||
        view.getUint16(32, true) !== 2 || view.getUint16(34, true) !== 16 ||
        view.getUint32(40, true) !== bytes.length - 44) return null
    return bytes
  } catch {
    return null
  }
}

export function normalizeDraft(value) {
  const kind = value?.kind
  const title = typeof value?.title === 'string' ? value.title.replace(/\s+/gu, ' ').trim() : ''
  const body = typeof value?.body === 'string' ? value.body.replace(/\r\n?/g, '\n').trim() : ''
  if (!feedbackKinds.includes(kind) || !title || title.length > maxFeedbackTitle ||
      body.length < 8 || body.length > maxFeedbackLength) return null
  return { kind, title, body }
}

const bytesToUrl = (bytes) => encodeBase64(bytes, true)
export async function digestDraft(draft) {
  return bytesToUrl(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(JSON.stringify(draft)))))
}

const receiptKey = (secret) => crypto.subtle.importKey('raw', encoder.encode(secret),
  { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])

async function signPayload(secret, value, purpose = '') {
  const payload = bytesToUrl(encoder.encode(JSON.stringify(value)))
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', await receiptKey(secret), encoder.encode(purpose + payload)))
  return payload + '.' + bytesToUrl(signature)
}

async function readPayload(secret, receipt, purpose = '') {
  if (!secret || typeof receipt !== 'string' || receipt.length > 3500) return null
  const [payload, signature, extra] = receipt.split('.')
  if (!payload || !signature || extra !== undefined) return null
  try {
    const valid = await crypto.subtle.verify('HMAC', await receiptKey(secret),
      decodeBase64(signature, true), encoder.encode(purpose + payload))
    if (!valid) return null
    const value = JSON.parse(new TextDecoder().decode(decodeBase64(payload, true)))
    if (value.expires > Date.now()) return value
  } catch {}
  return null
}

export async function signReview(secret, draft, advice) {
  return signPayload(secret, { digest: await digestDraft(draft), ...advice, expires: Date.now() + 60 * 60 * 1000 })
}

export async function readReview(secret, draft, receipt) {
  const review = await readPayload(secret, receipt)
  return review && review.digest === await digestDraft(draft) ? review : null
}

export async function signSubmissionPass(secret, origin, ids) {
  if (!secret || !validDraftIds(ids)) return
  return signPayload(secret, { origin, ids, expires: Date.now() + feedbackVerificationMs }, 'submit:')
}

export async function allowsSubmission(secret, origin, pass, drafts) {
  const grant = await readPayload(secret, pass, 'submit:')
  // Submission already records these IDs in D1, so retries cannot publish a second issue for an ID.
  return grant?.origin === origin && Array.isArray(drafts) && drafts.every(draft => grant.ids.includes(draft?.id))
}

function validDraftIds(ids) {
  return Array.isArray(ids) && ids.length > 0 && ids.length <= maxFeedbackDrafts &&
    new Set(ids).size === ids.length && ids.every(id => typeof id === 'string' && uuidPattern.test(id))
}

const verificationKey = env => env.FEEDBACK_RECEIPT_SECRET || env.TURNSTILE_SECRET_KEY

export async function authorizeFeedback(request, env, { token, draftIds }, waitUntil) {
  if (!validDraftIds(draftIds)) throw new FeedbackError('invalid_draft', 'Open feedback again to start a new report.', 400)
  if (!env.FEEDBACK_DB) throw new FeedbackError('verification_unavailable', 'SkyGrab couldn’t confirm your verification.')
  await verifyVisitor(request, env, token, 'feedback_start')
  const id = bytesToUrl(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(token))))
  const now = Date.now()
  const expires = now + feedbackVerificationMs
  const registered = await env.FEEDBACK_DB.prepare(`
    INSERT INTO feedback_verifications (id, expires_at) VALUES (?, ?)
    ON CONFLICT (id) DO NOTHING RETURNING id
  `).bind(id, expires).first()
  if (!registered) throw new FeedbackError('verification_required', 'That verification was already used. Please try again.', 400)
  waitUntil?.(env.FEEDBACK_DB.prepare('DELETE FROM feedback_verifications WHERE expires_at <= ?').bind(now).run().catch(() => {}))
  const feedbackPass = await signPayload(verificationKey(env), {
    id, origin: new URL(request.url).origin, ids: draftIds, expires,
  }, 'feedback:')
  return { feedbackPass, expiresInMs: expires - Date.now() }
}

export async function requireFeedbackPass(env, origin, body) {
  const grant = await readPayload(verificationKey(env), body.feedbackPass, 'feedback:')
  const required = () => new FeedbackError('feedback_verification_required', 'Verify you’re a human again to continue.', 400)
  if (!env.FEEDBACK_DB || !env.TURNSTILE_SITE_KEY || !env.TURNSTILE_SECRET_KEY || grant?.origin !== origin) throw required()
  if (body.action === 'submit') {
    if (!Array.isArray(body.drafts) || !body.drafts.every(draft => grant.ids.includes(draft?.id))) throw required()
    return
  }
  const claimed = await env.FEEDBACK_DB.prepare(`
    UPDATE feedback_verifications SET review_used = 1
    WHERE id = ? AND expires_at > ? AND review_used = 0 RETURNING id
  `).bind(grant.id, Date.now()).first()
  if (!claimed) throw required()
}

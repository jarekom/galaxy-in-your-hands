import { maxFeedbackDrafts, maxFeedbackLength, maxFeedbackTitle, maxRecordingSeconds } from '../feedback-limits.js'
import { encodeRecording, recordFeedback } from './recording.js'
import { loadTurnstile, VerificationError, verifyFeedback } from './verification.js'

const route = '/api/feedback'
const captions = { ready: 'Ready to submit', review: 'Review suggested', 'likely-closed': 'Likely to be closed' }
const reportTypes = { bug: 'Bug', feature: 'Feature request' }
const manualReason = 'A maintainer will review this report.'
const verificationMessages = {
  loading: 'Verifying you’re a human…',
  browser: 'Verifying you’re a human…',
  interaction: 'Please verify you’re a human below.',
}

function node(tag, text, className) {
  const element = document.createElement(tag)
  if (text) element.textContent = text
  if (className) element.className = className
  return element
}

function actionButton(text, click) {
  const button = node('button', text)
  button.type = 'button'
  button.onclick = click
  return button
}

function field(text, control) {
  const label = node('label', text)
  label.append(control)
  return label
}

function externalLink(text, url) {
  const link = node('a', text)
  link.href = url
  link.target = '_blank'
  link.rel = 'noopener noreferrer'
  return link
}

function setupFeedback() {
  const get = suffix => document.getElementById('feedback-' + suffix)
  const opener = document.getElementById('open-feedback')
  const dialog = document.getElementById('feedback')
  const gate = get('gate')
  const gateStatus = get('gate-status')
  const gateWidget = get('gate-widget')
  const gateProgress = get('gate-progress')
  const gateRetry = get('gate-retry')
  const gateManual = get('gate-manual')
  const status = get('status')
  const input = get('text')
  const inputPanel = get('input')
  const kind = get('kind')
  const record = get('record')
  const timer = get('timer')
  const retryVoice = get('retry-voice')
  const review = get('review')
  const manual = get('manual')
  const panel = get('review-panel')
  const cards = get('drafts')
  const submit = get('submit')
  const copy = get('copy')
  const publicNote = get('public')
  const receipts = get('receipts')
  const success = get('success')
  const another = get('another')
  const progress = get('progress')
  const cancelCheck = get('cancel-check')
  const retryCheck = get('retry-check')
  const verification = get('verification')
  const supportsVoice = Boolean(navigator.mediaDevices?.getUserMedia && window.MediaRecorder &&
    window.AudioContext && window.OfflineAudioContext)
  let config, busy = '', capture, operation, recording, clip, gateControl
  let reviewFailed = false, submitFailed = false, verificationBlocked = false
  let progressSignal, progressTimer, retryVerification
  let configRequest, configRequestedAt, grant
  let drafts = []
  const reserveDraftIds = () => Array.from({ length: maxFeedbackDrafts }, () => crypto.randomUUID())
  let draftIds = reserveDraftIds()

  function announce(message, tone) {
    status.hidden = !message
    status.textContent = message
    status.dataset.tone = tone || ''
    if (message && tone === 'error') status.scrollIntoView({ block: 'nearest' })
  }

  const reportKind = () => kind.querySelector(':checked').value
  const remaining = () => drafts.filter(draft => !draft.sent)
  const canSubmit = () => config?.canSubmit && !verificationBlocked
  const canReview = () => config?.canReview && !verificationBlocked

  function showError(error, retry) {
    if (error instanceof VerificationError) {
      verificationBlocked = Boolean(config?.manualIssueUrl)
      retryVerification = retry
      const reports = remaining()
      const next = !verificationBlocked || reports.some(draft => draft.pending)
        ? ' Your feedback is still here.'
        : reports.length > 1 ? ' Try again or copy your reports.' : ' Try again or open GitHub to send your feedback.'
      announce(error.message + next, 'error')
    } else announce(error.message, 'error')
  }

  function stopProgress(signal) {
    if (signal && progressSignal !== signal) return
    clearInterval(progressTimer)
    progressSignal = undefined
    progress.hidden = true
    cancelCheck.hidden = true
  }

  function startProgress(signal) {
    stopProgress()
    progressSignal = signal
    progress.hidden = false
    const started = performance.now()
    const tick = () => { get('elapsed').textContent = Math.floor((performance.now() - started) / 1000) + ' s elapsed' }
    tick()
    progressTimer = setInterval(tick, 1000)
  }

  function deliveryLabel() {
    if (canSubmit()) return 'Send feedback'
    return config?.manualIssueUrl ? 'Open GitHub to send' : 'Copy feedback'
  }

  function updateControls() {
    const waiting = Boolean(busy)
    const reports = remaining()
    const caution = Boolean(canSubmit() && reports.some(draft => draft.verdict === 'likely-closed'))
    const canRecord = Boolean(supportsVoice && canReview())
    input.disabled = waiting
    kind.disabled = waiting
    get('prompt').textContent = reportKind() === 'bug' ? 'What went wrong?' : 'What would you like SkyGrab to do?'
    manual.hidden = !reviewFailed || !canSubmit()
    manual.disabled = waiting
    review.textContent = busy === 'review' ? 'Checking feedback…'
      : busy === 'submit' ? 'Sending…' : canReview() ? 'Check feedback' : deliveryLabel()
    review.disabled = waiting
    review.hidden = Boolean(clip && canReview() && !input.value.trim() && !waiting)
    record.hidden = !canRecord
    record.disabled = waiting && busy !== 'recording'
    record.classList.toggle('active', busy === 'recording')
    record.querySelector('span').textContent = busy === 'recording' ? 'Stop recording' : 'Record voice'
    get('voice-help').hidden = !canRecord
    timer.hidden = busy !== 'recording'
    retryVoice.hidden = !clip || !canRecord
    retryVoice.disabled = waiting
    submit.textContent = busy === 'submit' ? 'Sending…' : caution ? 'Send anyway'
      : reports.length > 1 ? (canSubmit() ? 'Send ' + reports.length + ' reports' : 'Copy feedback')
      : deliveryLabel()
    submit.toggleAttribute('data-caution', caution)
    submit.disabled = waiting || !reports.length
    submit.hidden = !canSubmit() && reports.some(draft => draft.pending)
    copy.hidden = !submitFailed || (!canSubmit() && !config?.manualIssueUrl && !submit.hidden)
    copy.disabled = waiting
    retryCheck.hidden = waiting || !retryVerification
    publicNote.textContent = caution
      ? 'GitHub reports are public. Sending anyway confirms you understand a flagged report may be closed.'
      : 'Submitted reports are public on GitHub.'
    get('close').disabled = busy === 'submit'
  }

  async function readConfig() {
    const response = await fetch(route, { signal: AbortSignal.timeout(8000), cache: 'no-store' })
    if (!response.ok) throw new Error()
    const settings = await response.json()
    if (typeof settings.canReview !== 'boolean' || typeof settings.canSubmit !== 'boolean') throw new Error()
    return settings
  }

  function connect() {
    if (configRequest && performance.now() - configRequestedAt < 30_000) return configRequest
    configRequestedAt = performance.now()
    const request = readConfig().then(settings => {
      if (settings.siteKey && (settings.canReview || settings.canSubmit)) {
        void loadTurnstile().catch(() => {})
        prime(settings)
      }
      return settings
    }).catch(() => {
      if (configRequest === request) configRequest = undefined
    })
    configRequest = request
    return request
  }

  const turnstileHost = get('turnstile')
  let warm, warmStep = 'loading'
  function prime(settings) {
    if (warm || !turnstileHost || !settings?.siteKey || !(settings.canReview || settings.canSubmit)) return
    const started = performance.now()
    const promise = verifyFeedback(turnstileHost, settings.siteKey, 'feedback_start', new AbortController().signal, step => {
      warmStep = step
      turnstileHost.classList.toggle('interactive', step === 'interaction')
    })
    warm = { promise, started }
    promise.catch(() => { if (warm?.promise === promise) warm = undefined })
  }

  async function humanToken(container, signal, showStep) {
    const current = warm
    if (current && performance.now() - current.started < 240_000) {
      warm = undefined
      showStep(warmStep)
      try {
        const token = await current.promise
        signal.throwIfAborted()
        turnstileHost?.classList.remove('interactive')
        if (performance.now() - current.started < 240_000) return token
      } catch (error) {
        turnstileHost?.classList.remove('interactive')
        if (signal.aborted || error?.name === 'AbortError') throw error
      }
    }
    return verifyFeedback(container, config.siteKey, 'feedback_start', signal, showStep)
  }

  async function authorize(container, signal, showStep) {
    const token = await humanToken(container, signal, showStep)
    signal.throwIfAborted()
    let result
    try {
      const response = await fetch(route, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'authorize', token, draftIds }),
        signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
      })
      if (response.ok) result = await response.json()
    } catch {
      signal.throwIfAborted()
    }
    signal.throwIfAborted()
    if (typeof result?.feedbackPass !== 'string' || !(result.expiresInMs > 0)) {
      throw new VerificationError('SkyGrab couldn’t confirm your verification.')
    }
    grant = { pass: result.feedbackPass, expiresAt: performance.now() + result.expiresInMs }
  }

  const passIsFresh = (buffer = 0) => grant?.expiresAt > performance.now() + buffer

  async function verifyInForm(signal) {
    cancelCheck.hidden = false
    try {
      await authorize(verification, signal, step => {
        announce(verificationMessages[step])
        if (step === 'interaction') requestAnimationFrame(() => {
          if (progressSignal === signal && !cancelCheck.hidden) verification.scrollIntoView({ block: 'nearest' })
        })
      })
    } finally {
      cancelCheck.hidden = true
    }
  }

  async function send(action, data, signal) {
    retryVerification = undefined
    startProgress(signal)
    async function post() {
      announce(action === 'submit' ? 'Submitting your feedback…'
        : data.audio ? 'Transcribing and reviewing your recording…' : 'Checking for related reports…')
      let response
      try {
        response = await fetch(route, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...data, feedbackPass: grant.pass, action }),
          signal: AbortSignal.any([signal, AbortSignal.timeout(50_000)]),
        })
      } catch (error) {
        if (signal.aborted) throw error
        const connectionError = new Error(action === 'submit'
          ? 'We could not confirm whether GitHub received your feedback. Use Send again to check.'
          : 'The automated check took too long. Try again or send without AI.')
        connectionError.uncertain = action === 'submit'
        throw connectionError
      }
      const dataOut = await response.json().catch(() => ({}))
      return { response, dataOut }
    }
    try {
      if (!passIsFresh()) await verifyInForm(signal)
      let result = await post()
      if (result.dataOut.error?.code === 'feedback_verification_required') {
        grant = undefined
        await verifyInForm(signal)
        result = await post()
      }
      const { response, dataOut } = result
      if (response.ok) return dataOut
      const code = dataOut.error?.code
      const failure = code === 'verification_unavailable' || code === 'verification_required'
        ? new VerificationError(code === 'verification_required'
          ? 'Cloudflare couldn’t verify you’re a human.' : 'SkyGrab couldn’t confirm your verification.')
        : new Error(dataOut.error?.message || (response.status === 429
          ? 'Feedback is receiving too many requests. Try again in about a minute.'
          : 'Feedback is temporarily unavailable. Keep your draft and try again.'))
      failure.transcript = dataOut.transcript
      failure.uncertain = action === 'submit' && !dataOut.error && response.status >= 500
      throw failure
    } finally {
      stopProgress(signal)
    }
  }

  function inPanel() {
    inputPanel.hidden = true
    panel.hidden = false
    renderDrafts()
    get('draft-heading').focus()
  }

  function showSuccess() {
    inputPanel.hidden = true
    panel.hidden = true
    success.hidden = false
    dialog.classList.add('feedback-complete')
    dialog.setAttribute('aria-labelledby', 'feedback-success-title')
    get('title').hidden = true
    success.querySelector('p').textContent = receipts.childElementCount === 1
      ? 'Your report is on GitHub.' : 'Your reports are on GitHub.'
    success.insertBefore(receipts, another)
    announce()
    get('success-title').focus()
  }

  function startAnother() {
    drafts = []
    clip = undefined
    grant = undefined
    draftIds = reserveDraftIds()
    reviewFailed = submitFailed = false
    input.value = ''
    kind.querySelector('input[value=bug]').checked = true
    receipts.replaceChildren()
    receipts.hidden = true
    dialog.append(receipts)
    success.hidden = true
    get('title').hidden = false
    dialog.classList.remove('feedback-complete')
    dialog.setAttribute('aria-labelledby', 'feedback-title')
    inputPanel.hidden = false
    renderDrafts()
    if (dialog.open) input.focus()
  }

  function newDraft(value, id = crypto.randomUUID()) {
    return { ...value, id }
  }

  function manualDraft(body = '') {
    const firstLine = body.trim().split(/\n|(?<=[.!?])\s/u, 1)[0]
    return newDraft({ kind: reportKind(), title: firstLine.slice(0, maxFeedbackTitle), body }, draftIds[0])
  }

  async function copyReports(reports) {
    const text = reports.map(draft => [draft.title, draft.body].join('\n\n')).join('\n\n')
    try {
      await navigator.clipboard.writeText(text)
      announce('Feedback copied.')
    } catch {
      announce('Clipboard access failed. Select and copy your report text.', 'error')
    }
  }

  function openGitHub(draft) {
    const url = new URL(config.manualIssueUrl)
    url.searchParams.set('title', draft.title)
    url.searchParams.set('body', draft.body + '\n\n---\nSubmitted from SkyGrab public feedback. Needs maintainer review.')
    window.open(url.href, '_blank', 'noopener,noreferrer')
    announce('Check your report in GitHub and submit it there.')
  }

  function renderDraft(draft, removable) {
    const card = node('article', '', 'feedback-draft')
    const heading = node('div', '', 'feedback-card-heading')
    const type = node('h4')
    heading.append(type)
    const correction = node('p', '', 'feedback-note feedback-kind-correction')
    if (draft.originalKind && draft.kind !== draft.originalKind) {
      const original = draft.originalKind
      const keepType = actionButton('Keep as a ' + reportTypes[original].toLowerCase(), () => {
        edit('kind', original)
        title.focus()
      })
      keepType.disabled = busy === 'submit' || Boolean(draft.pending)
      correction.append(document.createTextNode('Changed from ' + reportTypes[original].toLowerCase() + '.'), keepType)
    }
    if (removable && !draft.pending) {
      const remove = actionButton('Remove', () => {
        drafts = drafts.filter(item => item !== draft)
        renderDrafts()
        get('draft-heading').focus()
      })
      remove.disabled = busy === 'submit'
      remove.setAttribute('aria-label', 'Remove ' + draft.title)
      heading.append(remove)
    }
    const verdict = node('p', '', 'feedback-verdict')
    const reason = node('p')
    const links = node('ul', '', 'feedback-links')
    const result = node('p')
    result.hidden = !draft.error
    if (draft.error) result.textContent = draft.error

    const title = node('input')
    title.value = draft.title
    title.maxLength = maxFeedbackTitle
    const description = node('textarea')
    description.value = draft.body
    description.maxLength = maxFeedbackLength
    description.rows = 4
    for (const control of [title, description]) control.disabled = busy === 'submit' || Boolean(draft.pending)

    function showAdvice() {
      verdict.dataset.verdict = draft.verdict || 'review'
      verdict.textContent = captions[draft.verdict] || ''
      verdict.hidden = !draft.verdict
      reason.textContent = draft.reason || manualReason
      links.replaceChildren(...(draft.references || []).map(ref => {
        const li = node('li')
        li.append(externalLink(ref.title, ref.url))
        return li
      }))
      links.hidden = !links.childElementCount
    }

    function showType() {
      type.textContent = reportTypes[draft.kind]
      correction.hidden = !correction.childElementCount || draft.kind === draft.originalKind
    }

    function edit(name, value) {
      if (draft[name] === value) return
      draft[name] = value
      showType()
      draft.error = undefined
      result.hidden = true
      if (draft.receipt) {
        Object.assign(draft, { receipt: undefined, verdict: undefined, references: [], reason: manualReason })
        showAdvice()
      }
      updateControls()
    }

    title.oninput = () => edit('title', title.value)
    description.oninput = () => edit('body', description.value)
    showType()
    showAdvice()
    card.append(heading, correction, verdict, reason, links, field('Title', title), field('Description', description), result)
    return card
  }

  function renderDrafts() {
    const reports = remaining()
    get('draft-heading').textContent = reports.length > 1 ? 'Review your reports' : 'Review your report'
    cards.replaceChildren(...reports.map(draft => renderDraft(draft, reports.length > 1)))
    updateControls()
  }

  async function runReview(audio) {
    operation = new AbortController()
    const signal = operation.signal
    busy = 'review'
    updateControls()
    const original = input.value.trim()
    const originalKind = reportKind()
    const keepTranscript = transcript => {
      if (transcript) input.value = [original, transcript].filter(Boolean).join('\n\n').slice(0, maxFeedbackLength)
    }
    try {
      const output = await send('review', { kind: originalKind, text: original, audio }, signal)
      signal.throwIfAborted()
      keepTranscript(output.transcript)
      if (!Array.isArray(output.drafts) || !output.drafts.length) throw new Error('The automated check returned no reports. Try again or send without AI.')
      drafts = output.drafts.map((draft, index) => newDraft({ ...draft, originalKind }, draftIds[index]))
      clip = undefined
      reviewFailed = submitFailed = false
      announce(drafts.length > 1 ? 'This feedback describes separate reports. Remove any you don’t want to send.' : '')
      inPanel()
    } catch (error) {
      if (!signal.aborted) {
        keepTranscript(error.transcript)
        if (error.transcript) clip = undefined
        reviewFailed = true
        showError(error, () => runReview(audio))
      }
    } finally {
      if (operation?.signal === signal) {
        busy = ''
        operation = undefined
        updateControls()
        if (dialog.open && panel.hidden) input.focus()
      }
    }
  }

  async function renewBeforeRecording() {
    operation = new AbortController()
    const signal = operation.signal
    busy = 'verification'
    startProgress(signal)
    updateControls()
    try {
      await verifyInForm(signal)
      announce('Verified. Select Record voice to start.')
    } catch (error) {
      if (!signal.aborted) showError(error, renewBeforeRecording)
    } finally {
      stopProgress(signal)
      if (operation?.signal === signal) {
        operation = undefined
        busy = ''
        updateControls()
        if (dialog.open && !record.hidden && !record.disabled) record.focus()
      }
    }
  }

  record.onclick = async () => {
    if (recording) return recording.stop()
    if (busy) return
    if (!passIsFresh((maxRecordingSeconds + 10) * 1000)) return renewBeforeRecording()
    capture = new AbortController()
    const signal = capture.signal
    busy = 'microphone'
    clip = undefined
    let clock
    try {
      const microphone = recordFeedback(signal)
      updateControls()
      announce('Waiting for microphone permission…')
      recording = await microphone
      busy = 'recording'
      const started = performance.now()
      const tick = () => { timer.textContent = Math.max(0, maxRecordingSeconds - Math.floor((performance.now() - started) / 1000)) + ' s left' }
      tick()
      clock = setInterval(tick, 1000)
      announce('Recording. Select Stop recording when you’re done.')
      updateControls()
      const blob = await recording.result
      clearInterval(clock)
      recording = undefined
      signal.throwIfAborted()
      busy = 'encoding'
      announce('Preparing your recording…')
      updateControls()
      const encoded = await encodeRecording(blob)
      signal.throwIfAborted()
      clip = encoded
      await runReview(clip)
    } catch (error) {
      if (!signal.aborted) {
        announce(error.name === 'NotAllowedError'
          ? 'Microphone access was denied. Allow access and try again, or type your feedback.'
          : 'The microphone or recording could not be read. Record again or type your feedback.', 'error')
        input.focus()
      }
    } finally {
      clearInterval(clock)
      if (capture?.signal === signal) {
        recording = undefined
        capture = undefined
        busy = ''
        updateControls()
      }
    }
  }

  function hasReport() {
    if (input.value.trim().length >= 8) return true
    announce('Add a few words about what happened or what you’d like to change.', 'error')
    input.focus()
    return false
  }

  function directReport() {
    if (!hasReport()) return
    const draft = manualDraft(input.value.trim())
    if (!canSubmit()) {
      if (config?.manualIssueUrl) openGitHub(draft)
      else void copyReports([draft])
      return
    }
    drafts = [draft]
    void sendReports(drafts)
  }

  review.onclick = () => {
    if (!canReview()) return directReport()
    if (hasReport()) void runReview()
  }
  retryVoice.onclick = () => runReview(clip)
  input.oninput = updateControls
  kind.onchange = updateControls
  manual.onclick = directReport
  copy.onclick = () => copyReports(remaining())
  another.onclick = () => {
    dialog.close()
    opener.click()
  }
  cancelCheck.onclick = () => {
    if (!operation || cancelCheck.hidden || operation.signal !== progressSignal) return
    operation.abort()
    announce('Check canceled. Your feedback is still here.')
  }
  retryCheck.onclick = () => {
    const retry = retryVerification
    retryVerification = undefined
    verificationBlocked = false
    updateControls()
    retry?.()
  }

  submit.onclick = () => sendReports(remaining())
  async function sendReports(items) {
    if (!items.length) return
    if (items.some(draft => !draft.title.trim() || draft.body.trim().length < 8)) {
      return announce('Give each report a title and a few words of description.', 'error')
    }
    if (!canSubmit()) {
      if (config?.manualIssueUrl && items.length === 1) openGitHub(items[0])
      else await copyReports(items)
      return
    }
    operation = new AbortController()
    const signal = operation.signal
    busy = 'submit'
    renderDrafts()
    try {
      const output = await send('submit', { confirmPublic: true, drafts: items.map(({ id, kind, title, body, receipt, verdict }) =>
        ({ id, kind, title, body, receipt, acknowledged: verdict === 'likely-closed' })) }, signal)
      if (!Array.isArray(output.results) || output.results.length !== items.length) {
        const error = new Error('We could not confirm all reports. Use Send again to check.')
        error.uncertain = true
        throw error
      }
      let added = 0
      for (const result of output.results) {
        const draft = items.find(item => item.id === result.id)
        if (!draft) continue
        draft.error = result.error
        draft.pending = result.pending
        if (!result.url) continue
        draft.sent = true
        const entry = node('li')
        entry.append(externalLink(draft.title, result.url))
        if (result.labelsPending) entry.append(document.createTextNode(' · Sent. GitHub labels could not be confirmed.'))
        receipts.append(entry)
        receipts.hidden = false
        added += 1
      }
      submitFailed = remaining().length > 0
      if (submitFailed) {
        announce((added ? added + ' sent. ' : '') + 'Some feedback could not be sent. Check the message on each report.', 'error')
        inPanel()
      } else showSuccess()
    } catch (error) {
      if (signal.aborted) return
      if (error.uncertain) items.forEach(draft => { if (!draft.sent) draft.pending = true })
      submitFailed = true
      showError(error, () => sendReports(remaining()))
      inPanel()
    } finally {
      busy = ''
      operation = undefined
      renderDrafts()
      if (panel.hidden && success.hidden) input.focus()
      else if (signal.aborted && dialog.open && !panel.hidden) submit.focus()
    }
  }

  opener.addEventListener('pointerenter', connect)
  opener.addEventListener('focus', connect)
  function openForm(manualOnly = false) {
    verificationBlocked = manualOnly
    gateControl?.abort()
    gateControl = undefined
    if (gate.open) gate.close()
    dialog.showModal()
    if (!canSubmit()) {
      announce(config?.manualIssueUrl
        ? 'Write your feedback here, then choose Open GitHub to send.'
        : 'You can write and copy your feedback.', 'error')
    } else if (!config.canReview) {
      announce('Your feedback will go straight to a maintainer.')
    } else announce()
    updateControls()
  }
  async function verifyBeforeOpening() {
    if (gateControl) return
    gateControl = new AbortController()
    const signal = gateControl.signal
    gateStatus.dataset.tone = ''
    gateStatus.textContent = 'Verifying you’re a human…'
    gateProgress.hidden = false
    gateRetry.hidden = gateManual.hidden = true
    try {
      const settings = await connect()
      signal.throwIfAborted()
      config = settings
      if (!config?.canSubmit) return openForm(true)
      gateManual.textContent = config.manualIssueUrl ? 'Write feedback for GitHub' : 'Write feedback to copy'
      gateManual.hidden = false
      await authorize(gateWidget, signal, step => { gateStatus.textContent = verificationMessages[step] })
      signal.throwIfAborted()
      openForm()
    } catch (error) {
      if (!signal.aborted) {
        gateStatus.dataset.tone = 'error'
        gateStatus.textContent = error instanceof VerificationError ? error.message : 'SkyGrab couldn’t confirm your verification.'
        gateRetry.hidden = false
        gateRetry.focus()
      }
    } finally {
      if (gateControl?.signal === signal) {
        gateControl = undefined
        gateProgress.hidden = true
      }
    }
  }
  opener.onclick = () => {
    if (dialog.open || gate.open) return
    if (!success.hidden) startAnother()
    if (passIsFresh()) return openForm()
    gate.showModal()
    void verifyBeforeOpening()
  }
  gateRetry.onclick = verifyBeforeOpening
  gateManual.onclick = () => openForm(true)
  get('gate-close').onclick = () => gate.close()
  gate.addEventListener('close', () => {
    if (!gate.open) {
      gateControl?.abort()
      gateControl = undefined
    }
  })
  get('close').onclick = () => dialog.close()
  dialog.addEventListener('cancel', event => { if (busy === 'submit') event.preventDefault() })
  dialog.addEventListener('close', () => {
    capture?.abort()
    operation?.abort()
    if (retryVerification || progressSignal) announce()
    retryVerification = undefined
    stopProgress()
    capture = operation = recording = undefined
    busy = ''
    clip = undefined
    updateControls()
  })
  updateControls()
  opener.disabled = false
  void connect()
}

setupFeedback()

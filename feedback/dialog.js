import { maxFeedbackDrafts, maxFeedbackLength, maxFeedbackTitle, maxRecordingSeconds } from '../feedback-limits.js'
import { encodeRecording, recordFeedback } from './recording.js'

const route = '/api/feedback'
const captions = { ready: 'Ready to submit', review: 'Review suggested', 'likely-closed': 'Likely to be closed' }
const manualReason = 'This draft will go to a maintainer for review.'
let turnstileLoader

function loadTurnstile() {
  if (!turnstileLoader) {
    turnstileLoader = new Promise((resolve, reject) => {
      const script = document.createElement('script')
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
      script.async = true
      const failed = () => {
        clearTimeout(timer)
        script.remove()
        turnstileLoader = undefined
        reject(new Error('Verification could not load. Check your connection or blockers, then try again.'))
      }
      const timer = setTimeout(failed, 10_000)
      script.onerror = failed
      script.onload = () => window.turnstile?.ready(() => {
        clearTimeout(timer)
        resolve(window.turnstile)
      })
      document.head.append(script)
    })
  }
  return turnstileLoader
}

async function verify(container, sitekey, action, signal) {
  const turnstile = await loadTurnstile()
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    let widget
    const finish = (error, token) => {
      signal.removeEventListener('abort', cancel)
      clearTimeout(timer)
      resolveOrReject(error, token)
      // A callback can run while the provider is setting up the widget.
      queueMicrotask(() => { if (widget !== undefined) turnstile.remove(widget) })
    }
    const resolveOrReject = (error, token) => error ? reject(error) : resolve(token)
    const cancel = () => finish(signal.reason)
    const failed = () => finish(new Error('Verification could not finish. Try again or copy your draft.'))
    const timer = setTimeout(failed, 90_000)
    signal.addEventListener('abort', cancel, { once: true })
    try {
      widget = turnstile.render(container, {
        sitekey, action, execution: 'execute', appearance: 'interaction-only', retry: 'never',
        callback: token => finish(null, token),
        'error-callback': failed, 'expired-callback': failed, 'timeout-callback': failed,
      })
      turnstile.execute(container)
    } catch {
      failed()
    }
  })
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

export function setupFeedback() {
  const get = suffix => document.getElementById('feedback-' + suffix)
  const opener = document.getElementById('open-feedback')
  const dialog = document.getElementById('feedback')
  const status = get('status')
  const input = get('text')
  const kind = get('kind')
  const record = get('record')
  const timer = get('timer')
  const retryVoice = get('retry-voice')
  const review = get('review')
  const manual = get('manual')
  const panel = get('review-panel')
  const cards = get('drafts')
  const submit = get('submit')
  const publicCheck = get('public')
  const receipts = get('receipts')
  const supportsVoice = Boolean(navigator.mediaDevices?.getUserMedia && window.MediaRecorder &&
    window.AudioContext && window.OfflineAudioContext)
  let config, busy = '', capture, operation, recording, clip, session = 0
  let drafts = []
  let draftSource

  function announce(message, tone) {
    status.hidden = !message
    status.textContent = message
    status.dataset.tone = tone || ''
    if (message && tone === 'error') status.scrollIntoView({ block: 'nearest' })
  }

  function currentSource() {
    return kind.value + '\n' + input.value
  }

  function selected() {
    return drafts.filter(draft => draft.selected && !draft.sent)
  }

  function updateControls() {
    const waiting = Boolean(busy)
    const idleDrafts = drafts.filter(draft => !draft.sent && !draft.pending)
    const marked = selected()
    const count = marked.length
    input.disabled = waiting
    kind.disabled = waiting
    manual.disabled = waiting
    review.disabled = waiting || !config?.canReview || input.value.trim().length < 8
    record.disabled = (waiting && busy !== 'recording') || !supportsVoice || !config?.canReview
    record.classList.toggle('active', busy === 'recording')
    record.querySelector('span').textContent = busy === 'recording' ? 'Stop recording' : 'Record voice'
    timer.hidden = busy !== 'recording'
    retryVoice.hidden = !clip
    retryVoice.disabled = waiting || !config?.canReview
    submit.textContent = busy === 'submit' ? 'Submitting…' : count ? 'Submit ' + count + (count === 1 ? ' issue' : ' issues') : 'Submit feedback'
    submit.disabled = waiting || !config?.canSubmit || !count
    publicCheck.disabled = waiting
    get('add').disabled = waiting || idleDrafts.length + drafts.filter(draft => draft.pending).length >= maxFeedbackDrafts
    get('combine').hidden = idleDrafts.length < 2
    get('combine').disabled = waiting || marked.length < 2 || marked.some(draft => draft.pending)
    get('back').disabled = waiting || drafts.some(draft => draft.pending)
    get('close').disabled = busy === 'submit'
  }

  async function readConfig() {
    const response = await fetch(route, { signal: AbortSignal.timeout(8000), cache: 'no-store' })
    if (!response.ok) throw new Error()
    const settings = await response.json()
    if (typeof settings.canReview !== 'boolean' || typeof settings.canSubmit !== 'boolean') throw new Error()
    return settings
  }

  async function send(action, data, signal) {
    announce('Checking verification…')
    const token = await verify(get('verification'), config.siteKey, 'feedback_' + action, signal)
    announce(action === 'submit' ? 'Sending your selected drafts to GitHub…'
      : data.audio ? 'Transcribing and reviewing your recording…' : 'Checking related GitHub issues…')
    let response
    try {
      response = await fetch(route, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...data, token, action }),
        signal: AbortSignal.any([signal, AbortSignal.timeout(50_000)]),
      })
    } catch (error) {
      if (signal.aborted) throw error
      const connectionError = new Error(action === 'submit'
        ? 'We could not confirm whether GitHub received your drafts. Retry the same drafts or copy your text.'
        : 'AI feedback could not connect or took too long. Try again or continue without AI.')
      connectionError.uncertain = action === 'submit'
      throw connectionError
    }
    const dataOut = await response.json().catch(() => ({}))
    if (response.ok) return dataOut
    const failure = new Error(dataOut.error?.message || (response.status === 429
      ? 'Feedback is receiving too many requests. Try again in about a minute or continue without AI.'
      : 'Feedback is temporarily unavailable. Keep your draft and try again.'))
    failure.transcript = dataOut.transcript
    failure.uncertain = action === 'submit' && !dataOut.error && response.status >= 500
    throw failure
  }

  function inPanel() {
    get('input').hidden = true
    panel.hidden = false
    renderDrafts()
    get('draft-heading').focus()
  }

  function newDraft(value) {
    return { id: crypto.randomUUID(), selected: true, acknowledged: false, ...value }
  }

  function manualDraft(body = '') {
    const firstLine = body.trim().split(/\n|(?<=[.!?])\s/u, 1)[0]
    return newDraft({ kind: kind.value, title: firstLine.slice(0, maxFeedbackTitle), body })
  }

  function copyDraft(draft) {
    const text = draft.title + '\n\n' + draft.body
    navigator.clipboard?.writeText(text).then(() => announce('Draft copied.'), () => {
      announce('Clipboard access failed. You can select and copy the title and description manually.', 'error')
    }) ?? announce('Select and copy the title and description manually.', 'error')
  }

  function renderDraft(draft, index) {
    const card = node('article', '', 'feedback-draft')
    const included = node('input')
    included.type = 'checkbox'
    included.checked = draft.selected
    included.disabled = busy === 'submit'
    const includeLabel = field('Include draft ' + (index + 1), included)
    includeLabel.className = 'feedback-check'
    included.onchange = () => {
      draft.selected = included.checked
      updateControls()
    }
    const verdict = node('p', '', 'feedback-verdict')
    const reason = node('p')
    const links = node('ul', '', 'feedback-links')
    const confirm = node('input')
    confirm.type = 'checkbox'
    confirm.checked = draft.acknowledged
    confirm.onchange = () => { draft.acknowledged = confirm.checked }
    const confirmation = field('I understand this may be closed and want to submit it for triage.', confirm)
    confirmation.className = 'feedback-check'
    const result = node('p')
    if (draft.error) result.textContent = draft.error

    const title = node('input')
    title.value = draft.title
    title.maxLength = maxFeedbackTitle
    const description = node('textarea')
    description.value = draft.body
    description.maxLength = maxFeedbackLength
    description.rows = 4
    const type = kind.cloneNode(true)
    type.removeAttribute('id')
    type.value = draft.kind
    for (const control of [title, description, type, confirm]) control.disabled = busy === 'submit' || Boolean(draft.pending)

    function showAdvice() {
      verdict.dataset.verdict = draft.verdict || 'review'
      verdict.textContent = captions[draft.verdict] || 'Needs maintainer review'
      reason.textContent = draft.reason || manualReason
      confirmation.hidden = draft.verdict !== 'likely-closed'
      links.replaceChildren(...(draft.references || []).map(ref => {
        const li = node('li')
        li.append(externalLink(ref.title, ref.url))
        return li
      }))
      links.hidden = !links.childElementCount
    }

    function edit(name, value) {
      if (draft[name] === value) return
      draft[name] = value
      draft.error = undefined
      result.textContent = ''
      if (draft.receipt) {
        Object.assign(draft, { receipt: undefined, verdict: undefined, references: [], reason: manualReason, acknowledged: false })
        confirm.checked = false
        showAdvice()
      }
    }

    title.oninput = () => edit('title', title.value)
    description.oninput = () => edit('body', description.value)
    type.onchange = () => edit('kind', type.value)
    showAdvice()
    card.append(includeLabel, verdict, reason, links, field('Report type', type), field('Title', title),
      field('Description', description), confirmation, result, actionButton('Copy draft', () => copyDraft(draft)))
    return card
  }

  function renderDrafts() {
    cards.replaceChildren(...drafts.filter(draft => !draft.sent).map(renderDraft))
    updateControls()
  }

  async function runReview(audio) {
    operation = new AbortController()
    const signal = operation.signal
    busy = 'review'
    updateControls()
    const original = input.value.trim()
    const keepTranscript = transcript => {
      if (transcript) input.value = [original, transcript].filter(Boolean).join('\n\n').slice(0, maxFeedbackLength)
    }
    try {
      const output = await send('review', { kind: kind.value, text: original, audio }, signal)
      signal.throwIfAborted()
      keepTranscript(output.transcript)
      if (!Array.isArray(output.drafts) || !output.drafts.length) throw new Error('AI review returned no drafts. Continue without AI or try again.')
      drafts = output.drafts.map(newDraft)
      draftSource = currentSource()
      clip = undefined
      publicCheck.checked = false
      get('submission-help').hidden = Boolean(config?.canSubmit)
      announce(drafts.length === 1 ? 'Review the draft before submitting.' : 'Review and choose which drafts to submit.')
      inPanel()
    } catch (error) {
      if (!signal.aborted) {
        keepTranscript(error.transcript)
        if (error.transcript) clip = undefined
        announce(error.message, 'error')
        input.focus()
      }
    } finally {
      if (operation?.signal === signal) {
        busy = ''
        operation = undefined
        updateControls()
      }
    }
  }

  record.onclick = async () => {
    if (recording) return recording.stop()
    if (busy) return
    capture = new AbortController()
    const signal = capture.signal
    busy = 'microphone'
    clip = undefined
    updateControls()
    announce('Waiting for microphone permission…')
    let clock
    try {
      recording = await recordFeedback(signal)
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

  review.onclick = () => runReview()
  retryVoice.onclick = () => runReview(clip)
  input.oninput = updateControls
  manual.onclick = () => {
    if (draftSource !== currentSource() || !drafts.some(draft => !draft.sent)) drafts = [manualDraft(input.value)]
    draftSource = currentSource()
    publicCheck.checked = false
    get('submission-help').hidden = Boolean(config?.canSubmit)
    announce('Check your draft before sending it for maintainer review.')
    inPanel()
  }
  get('add').onclick = () => {
    drafts.push(manualDraft())
    renderDrafts()
    cards.lastElementChild?.querySelector('input:not([type=checkbox])')?.focus()
  }
  get('combine').onclick = () => {
    const items = selected()
    const body = items.map(draft => [draft.title, draft.body].filter(Boolean).join('\n')).join('\n\n')
    if (body.length > maxFeedbackLength) return announce('The combined draft is too long. Shorten the selected drafts first.', 'error')
    drafts = [newDraft({ kind: items[0].kind, title: items[0].title, body }), ...drafts.filter(draft => !items.includes(draft))]
    renderDrafts()
    announce('The selected drafts were combined for maintainer review.')
  }
  get('back').onclick = () => {
    get('input').hidden = false
    panel.hidden = true
    announce()
    input.focus()
  }

  submit.onclick = async () => {
    const items = selected()
    if (!items.length) return
    if (items.some(draft => !draft.title.trim() || draft.body.trim().length < 8)) {
      return announce('Give each selected issue a title and at least a few words of description.', 'error')
    }
    if (items.some(draft => draft.verdict === 'likely-closed' && !draft.acknowledged && !draft.pending)) {
      return announce('Confirm any selected draft flagged as likely to be closed, or deselect it.', 'error')
    }
    if (!publicCheck.checked) {
      announce('Confirm that the selected drafts will be public on GitHub.', 'error')
      return publicCheck.focus()
    }
    operation = new AbortController()
    busy = 'submit'
    renderDrafts()
    try {
      const output = await send('submit', { confirmPublic: true, drafts: items.map(({ id, kind, title, body, receipt, acknowledged }) =>
        ({ id, kind, title, body, receipt, acknowledged })) }, operation.signal)
      if (!Array.isArray(output.results) || output.results.length !== items.length) {
        const error = new Error('We could not confirm all selected issues. Retry the same drafts to check.')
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
      const remaining = items.length - added
      get('submission-help').hidden = !remaining
      announce(remaining
        ? (added ? added + ' sent. ' : '') + 'Check the remaining drafts for what to do next.'
        : added === 1 ? 'Your issue was sent.' : 'Your ' + added + ' issues were sent.', remaining ? 'error' : '')
      if (!drafts.some(draft => !draft.sent)) {
        input.value = ''
        publicCheck.checked = false
        panel.hidden = true
        get('input').hidden = false
      }
    } catch (error) {
      if (error.uncertain) items.forEach(draft => { if (!draft.sent) draft.pending = true })
      get('submission-help').hidden = false
      announce(error.message, 'error')
    } finally {
      busy = ''
      operation = undefined
      renderDrafts()
    }
  }

  opener.onclick = async () => {
    dialog.showModal()
    const opening = ++session
    if (config?.canSubmit && config.canReview) return updateControls()
    try {
      const settings = await readConfig()
      if (opening !== session) return
      config = settings
    } catch {
      if (opening !== session) return
      config = undefined
    }
    if (!config?.canSubmit) announce('In-app submission is unavailable. You can write and copy a draft.', 'error')
    else if (!config.canReview) announce('AI review is unavailable. You can write and submit a draft for maintainer review.')
    else if (!supportsVoice) announce('This browser cannot record here. Type your feedback to continue.')
    const manualLink = get('manual-link')
    if (config?.manualIssueUrl) manualLink.href = config.manualIssueUrl
    else manualLink.removeAttribute('href')
    manualLink.hidden = !config?.manualIssueUrl
    get('submission-help').hidden = Boolean(config?.canSubmit)
    updateControls()
  }
  get('close').onclick = () => dialog.close()
  dialog.addEventListener('cancel', event => { if (busy === 'submit') event.preventDefault() })
  dialog.addEventListener('close', () => {
    session += 1
    capture?.abort()
    operation?.abort()
    capture = operation = recording = undefined
    busy = ''
    clip = undefined
    updateControls()
  })
  updateControls()
}

export class VerificationError extends Error {}

let loader

function loadTurnstile() {
  if (window.turnstile?.render) return Promise.resolve(window.turnstile)
  loader ??= new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=skygrabTurnstileLoaded'
    script.async = true
    const failed = () => {
      clearTimeout(timer)
      script.remove()
      delete window.skygrabTurnstileLoaded
      loader = undefined
      reject(new VerificationError('Cloudflare verification could not load.'))
    }
    const timer = setTimeout(failed, 10_000)
    script.onerror = failed
    window.skygrabTurnstileLoaded = () => {
      clearTimeout(timer)
      delete window.skygrabTurnstileLoaded
      resolve(window.turnstile)
    }
    document.head.append(script)
  })
  return loader
}

export async function verifyFeedback(container, sitekey, action, signal, showStep) {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    let turnstile, widget, timer
    let settled = false, interactive = false
    function finish(error, token) {
      if (settled) return
      settled = true
      signal.removeEventListener('abort', cancel)
      clearTimeout(timer)
      // A provider callback can run before render returns the widget ID.
      queueMicrotask(() => { if (widget !== undefined) turnstile.remove(widget) })
      if (error) reject(error)
      else resolve(token)
    }
    const cancel = () => finish(signal.reason)
    const fail = message => finish(new VerificationError(message))
    const timeout = (ms, message) => {
      clearTimeout(timer)
      timer = setTimeout(() => fail(message), ms)
    }
    signal.addEventListener('abort', cancel, { once: true })
    showStep('loading')
    loadTurnstile().then(api => {
      if (settled) return
      turnstile = api
      showStep('browser')
      timeout(20_000, 'The automatic browser check took too long.')
      widget = turnstile.render(container, {
        sitekey, action, execution: 'execute', appearance: 'interaction-only', retry: 'never',
        size: container.clientWidth < 300 ? 'compact' : 'normal',
        callback: token => finish(null, token),
        'before-interactive-callback': () => {
          if (settled) return
          if (!interactive) timeout(60_000, 'The security check timed out.')
          interactive = true
          showStep('interaction')
        },
        'after-interactive-callback': () => { if (!settled) showStep('browser') },
        'error-callback': () => fail('Cloudflare could not verify this browser.'),
        'expired-callback': () => fail('The browser check expired.'),
        'timeout-callback': () => fail('The security check timed out.'),
        'unsupported-callback': () => fail('This browser could not run the security check.'),
      })
      if (!settled) turnstile.execute(widget)
    }).catch(error => finish(error instanceof VerificationError ? error : new VerificationError('Cloudflare could not start the security check.')))
  })
}

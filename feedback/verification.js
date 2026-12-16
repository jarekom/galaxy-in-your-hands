export class VerificationError extends Error {}

let loader

export function loadTurnstile() {
  if (window.turnstile?.render) return Promise.resolve(window.turnstile)
  loader ??= new Promise((resolve, reject) => {
    const failed = () => {
      clearTimeout(timer)
      loader = undefined
      reject(new VerificationError('Cloudflare verification could not load.'))
    }
    const ready = () => {
      clearTimeout(timer)
      if (window.turnstile?.render) resolve(window.turnstile)
      else failed()
    }
    const previous = window.skygrabTurnstileLoaded
    window.skygrabTurnstileLoaded = () => {
      window.skygrabTurnstileReady = true
      previous?.()
      ready()
    }
    const timer = setTimeout(failed, 8_000)
    if (window.skygrabTurnstileReady && window.turnstile?.render) ready()
    else if (!document.querySelector?.('script[src*="challenges.cloudflare.com/turnstile"]')) {
      const script = document.createElement('script')
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=skygrabTurnstileLoaded'
      script.async = true
      script.onerror = failed
      document.head.append(script)
    }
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
    loadTurnstile().then(async api => {
      if (settled) return
      turnstile = api
      if (!container.clientWidth && typeof requestAnimationFrame === 'function') {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      }
      if (settled) return
      showStep('browser')
      timeout(3_000, 'Human verification took too long.')
      let errored = false
      widget = turnstile.render(container, {
        sitekey, action, execution: 'render', appearance: 'interaction-only', retry: 'auto',
        size: container.clientWidth < 300 ? 'compact' : 'flexible',
        callback: token => finish(null, token),
        'before-interactive-callback': () => {
          if (settled) return
          if (!interactive) timeout(30_000, 'The security check timed out.')
          interactive = true
          showStep('interaction')
        },
        'after-interactive-callback': () => { if (!settled) showStep('browser') },
        'error-callback': () => {
          if (settled) return
          if (errored) return fail('Cloudflare could not verify this browser.')
          errored = true
          return true
        },
        'expired-callback': () => fail('The browser check expired.'),
        'timeout-callback': () => fail('The security check timed out.'),
        'unsupported-callback': () => fail('This browser could not run the security check.'),
      })
    }).catch(error => finish(error instanceof VerificationError ? error : new VerificationError('Cloudflare could not start the security check.')))
  })
}

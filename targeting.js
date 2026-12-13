// Coordinates are in CSS pixels. Reject a single large discontinuity before
// increasing the filter cutoff for sustained, intentional movement.
export function filterTip(last, x, y, now) {
  if (!last || now - last.time > 200) return { x, y, time: now }
  const dt = Math.max(1, now - last.time)
  const distance = Math.hypot(x - last.x, y - last.y)
  if (distance > Math.max(65, dt * 1.6) && !last.jump) return { ...last, jump: true }
  const gain = 1 - Math.exp(-dt / (distance > 32 ? 24 : 72))
  return { x: last.x + gain * (x - last.x), y: last.y + gain * (y - last.y), time: now }
}

export function createDwell() {
  let target, elapsed = 0, previous, firedAt, paused = false
  function clear() {
    target = previous = undefined
    elapsed = 0
    paused = false
  }
  function sample(control, x, y, now) {
    if (firedAt && control !== firedAt.control && Math.hypot(x - firedAt.x, y - firedAt.y) > 20)
      firedAt = null
    if (!control || control !== target || now - previous > 200) clear()
    if (!control) return 0
    if (firedAt) return -1
    target = control
    if (!paused) elapsed += now - (previous ?? now)
    paused = false
    previous = now
    if (elapsed < 800) return elapsed / 800
    firedAt = { control, x, y }
    clear()
    return 1
  }
  return { clear, sample, pause() { paused = true } }
}

// Use the topmost hit so a modal, disabled control or overlapping element
// cannot activate a button underneath it.
export function handControls(cursor) {
  const dwell = createDwell()
  let active
  function clear() {
    active?.classList.remove('hand-hover')
    active = null
    cursor.hidden = true
    dwell.clear()
  }
  function point(x, y, now) {
    const modal = document.querySelector('dialog[open]')
    const layer = modal ?? document.body
    if (cursor.parentElement !== layer) {
      clear()
      layer.append(cursor)
    }
    const hit = document.elementFromPoint(x, y)
    const button = hit?.closest('button:enabled, [role=option]')
    let control = button && layer.contains(button) && button.getAttribute('aria-disabled') !== 'true' ? button : null
    // Allow a small excursion beyond a button edge, never into another control.
    if (!control && !button && active && layer.contains(active) && !active.disabled) {
      const box = active.getBoundingClientRect()
      if (box.width && x > box.left - 7 && x < box.right + 7 && y > box.top - 7 && y < box.bottom + 7)
        control = active
    }
    if (active !== control) clear()
    active = control
    const progress = dwell.sample(control, x, y, now)
    cursor.hidden = false
    cursor.style.left = x + 'px'
    cursor.style.top = y + 'px'
    cursor.style.setProperty('--sweep', Math.max(0, progress) * 360 + 'deg')
    cursor.classList.toggle('over', !!control)
    cursor.textContent = progress > 0 ? Math.floor(progress * 100) + '%' : ''
    if (control) {
      control.classList.add('hand-hover')
      if (progress === 1) {
        clear()
        control.click()
      }
    }
    return !!(control || modal || hit?.closest('#worlds, #tutorial, #player, .actions, .info'))
  }
  return { point, clear, pause: dwell.pause }
}

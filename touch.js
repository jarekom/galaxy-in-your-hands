// Sample both fingers together once per frame. Browsers deliver a separate
// pointermove for each finger, even during a pure two-finger translation.
export function touchControls({ rotate, pinch, tap }) {
  const fingers = new Map()
  let last, start, moved, multiple
  function sample() {
    const [a, b] = fingers.values()
    if (!b) return a
    return {
      x: (a.x + b.x) / 2,
      y: (a.y + b.y) / 2,
      span: Math.max(16, Math.hypot(a.x - b.x, a.y - b.y)),
    }
  }
  function down(id, x, y) {
    if (!fingers.size) {
      start = { x, y }
      moved = multiple = false
    } else multiple = true
    fingers.set(id, { x, y })
    last = sample()
  }
  function move(id, x, y) {
    if (!fingers.has(id)) return
    fingers.set(id, { x, y })
    if (Math.hypot(x - start.x, y - start.y) > 8) moved = true
  }
  function flush() {
    if (!fingers.size || fingers.size > 2) return
    const next = sample()
    const dx = next.x - last.x, dy = next.y - last.y
    if (fingers.size === 2) {
      if (dx || dy || next.span !== last.span) pinch(next.span / last.span, last, next)
    } else if ((dx || dy) && (moved || multiple)) rotate(dx, dy)
    last = next
  }
  function up(id, x, y, cancelled = false) {
    if (!fingers.has(id)) return
    if (!cancelled) {
      move(id, x, y)
      flush()
    }
    fingers.delete(id)
    last = sample()
    if (!cancelled && !multiple && !moved) tap(x, y)
  }
  return {
    down, move, up, flush,
    clear() { fingers.clear() },
    get active() { return fingers.size > 0 },
  }
}

// Keep the point under the old midpoint under the new one, using the
// distances actually allowed by the zoom limits. Coordinates are fractions.
export function pinchOffset(from, to, before, after, aspect) {
  return {
    x: .536 * aspect * ((from.x - .5) * before - (to.x - .5) * after),
    y: .536 * ((.5 - from.y) * before - (.5 - to.y) * after),
  }
}

import { MathUtils } from 'three'

// A camera can cross five orders of magnitude before any planets resolve.
// Give the visible system its own stretch of time. Match the logarithmic
// zoom velocity on either side of the transition to the wider star field.
export function zoomLeg(near, far, boundary) {
  const split = MathUtils.clamp(boundary, near, far)
  const local = Math.log(split / near)
  const field = Math.log(far / split)
  const a = Math.min(2.1, 0.92 * Math.sqrt(local))
  const b = Math.min(1.45, 0.5 * Math.sqrt(field))
  const speed = a && b ? 1.6 * Math.min(local / a, field / b) : 0
  return {
    duration: a + b,
    at(seconds) {
      if (seconds <= 0) return near
      if (seconds >= a + b) return far
      if (seconds < a) {
        const t = seconds / a
        return near * Math.exp(t * t * (local * (3 - 2 * t) - a * speed * (1 - t)))
      }
      const t = (a + b - seconds) / b
      return far * Math.exp(-t * t * (field * (3 - 2 * t) - b * speed * (1 - t)))
    },
  }
}

// Zoom is relative to each view. Convert through a single camera distance
// so crossing a boundary consumes only the user's remaining zoom stroke.
export function zoomLevels(base, unit, aspect, planet) {
  const size = unit / Math.min(1, aspect)
  const system = 1.66 * size
  const framing = planet?.rings ? 2 : planet?.moon ? 1.25 : 1
  const world = planet ? 1.48 * planet.radius * framing * size : 0
  return { world, system, planetEntry: 1.14 * size, planetExit: 1.25 * size, mapEntry: 10 * size, mapLimit: base / (10 * size) }
}

export function pullBack(levels, base, distance, maxFocus = 2.6) {
  if (levels.world && distance < levels.planetExit)
    return { view: 'planet', scale: Math.min(maxFocus, levels.world / distance) }
  if (distance < levels.mapEntry)
    return { view: 'system', scale: Math.min(maxFocus, levels.system / distance) }
  return { view: 'map', scale: Math.max(0.5, base / distance) }
}

// Keep the camera at the star's real depth through local zoom levels.
// At overview scale return to the centre of the galaxy.
export function overviewWeight(scale) {
  return MathUtils.smoothstep(Math.log2(scale), 0, 2)
}

// The three closest catalogue neighbours in model space. Avoid sorting
// every star in the galaxy when opening the local view.
export function neighbours(galaxy, star) {
  const nearest = []
  for (const other of galaxy.stars) {
    if (other === star || other === galaxy.core || other.index === undefined) continue
    const d = star.point.distanceToSquared(other.point)
    if (d === 0 || (nearest.length === 3 && d >= nearest[2].d)) continue
    nearest.push({ star: other, d })
    nearest.sort((a, b) => a.d - b.d)
    if (nearest.length > 3) nearest.pop()
  }
  return nearest
}

// Each input changes effective distance once. Separate inward and outward
// thresholds prevent tracking noise from bouncing between coordinate frames.
export function zoomStep(levels, base, distance, ratio, view, anchored, maxFocus = 2.6) {
  const goal = distance / ratio
  if (ratio <= 1) {
    // An aimed planet is only a candidate. Reversing before entry must
    // never select it. Keep a small overlap at the outer boundary too.
    if (view === 'map') return { view, scale: Math.max(0.5, base / goal) }
    if (view === 'system' && goal < levels.mapEntry * 1.04)
      return { view, scale: levels.system / goal }
    return pullBack(levels, base, goal, maxFocus)
  }
  if (view === 'map' && (!anchored || goal >= levels.mapEntry))
    return { view, scale: Math.min(base / goal, levels.mapLimit) }
  if (levels.world && (view === 'planet' || goal < levels.planetEntry))
    return { view: 'planet', scale: Math.min(maxFocus, levels.world / goal) }
  return { view: 'system', scale: Math.min(maxFocus, levels.system / goal) }
}

export function magnification(base, distance) {
  const value = base / distance
  if (value >= 1e6) return (value / 1e6).toFixed(2) + 'M×'
  if (value >= 1e3) return (value / 1e3).toFixed(1) + 'k×'
  return value.toFixed(1) + '×'
}

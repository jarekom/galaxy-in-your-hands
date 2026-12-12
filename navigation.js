import { MathUtils } from 'three'

// Zoom is relative to each view. Convert through a single camera distance
// so crossing a boundary consumes only the user's remaining zoom stroke.
export function zoomLevels(base, unit, aspect, planet) {
  const size = unit / Math.min(1, aspect)
  const system = 1.66 * size
  const world = planet ? 1.48 * planet.radius * (planet.rings ? 2 : 1) * size : 0
  return { world, system, planetExit: 1.25 * size, mapEntry: 10 * size, mapLimit: base / (10 * size) }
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

import { Euler, MathUtils, Quaternion } from 'three'

const deg = Math.PI / 180
export const m31 = { inclination: 77 * deg, pa: 38 * deg, kpcPerUnit: 0.46, distance: 780 }
export const milkyWay = { barAngle: 28 * deg, barRadius: 5, kpcPerUnit: 0.25 }

// North up, east left. Local +x is the NE major axis, +y the near (NW) side.
// The Milky Way is a face-on reconstruction with the Sun below the centre.
export function homeOrientation(milky) {
  return new Quaternion().setFromEuler(
    milky
      ? new Euler(0, 0, Math.PI / 2)
      : new Euler(Math.PI - m31.inclination, 0, Math.PI / 2 + m31.pa, 'ZXY'),
  )
}

// Illustrative pattern speeds. Andromeda's steep tilt foreshortens the
// visible motion. Ease back in after aiming, without catching up lost time.
export function overviewSpin(milky, idleSeconds, zoom = 1) {
  // Follow the local field at high magnification. Taper the remaining
  // angular motion without losing it over many orders of magnitude.
  const pace = 1 / (1 + .18 * Math.log2(Math.max(1, zoom)))
  return -(milky ? 0.6 : 0.9) * deg * pace * MathUtils.smoothstep(idleSeconds, 0.45, 1.35)
}

// Match the observer distance used to deproject the M31 catalogue at home.
// Ease back to a wide lens for travel inside either disk.
export function lens(distance, base) {
  const telephoto = Math.max(1, m31.distance / m31.kpcPerUnit / base)
  return MathUtils.lerp(1, telephoto, MathUtils.smoothstep(distance, 12, base))
}

// Effects use illustrative system units, never the scale of the galaxy.
// Keep them out of the map even at maximum manual magnification.
export function closeUpScale(selected, distance, aspect, unit) {
  if (!selected) return 0
  return 1 - MathUtils.smoothstep(distance * Math.min(1, aspect) / unit, 4.5, 10)
}

// Reid et al. 2019, Table 2. Fitted azimuth range, kink azimuth, radius
// (kpc), pitch before and after the kink, and arm width (kpc).
export const arms = {
  norma: [5, 54, 18, 4.46, -1, 19.5, 0.14],
  scutum: [0, 104, 23, 4.91, 14.1, 12.1, 0.23],
  sagittarius: [2, 97, 24, 6.04, 17.1, 1, 0.27],
  local: [-8, 34, 9, 8.26, 11.4, 11.4, 0.31],
  perseus: [-23, 115, 40, 8.87, 10.3, 8.7, 0.35],
  outer: [-16, 71, 18, 12.24, 3, 9.4, 0.65],
}

export function armRadius(arm, beta) {
  const [, , kink, radius, before, after] = arm
  return radius * Math.exp(-(beta - kink) * deg * Math.tan((beta < kink ? before : after) * deg))
}

// Sample the same ridges for the dust texture and young stellar populations.
// Brightness, widths of the M31 rings and continuations beyond fits are artistic.
export function structure(milky) {
  const unit = (milky ? milkyWay : m31).kpcPerUnit
  const tracks = []
  function sample(x, y, width, intensity) {
    tracks.push({ x: x / unit, y: y / unit, width: width / unit, intensity })
  }
  if (milky) {
    for (const arm of Object.values(arms)) {
      const [start, end, , , , , width] = arm
      const extend = arm === arms.local ? 12 : 152
      for (let beta = start - extend; beta <= end + extend; beta += 0.4) {
        // The far side is uncertain. Beyond the measurements, taper
        // along a representative pitch instead of extending short kinks.
        const edge = MathUtils.clamp(beta, start, end)
        const r = armRadius(arm, edge) * Math.exp(-(beta - edge) * deg * Math.tan(11 * deg))
        const outside = Math.abs(edge - beta)
        const fade = (1 - MathUtils.smoothstep(outside, 0, extend)) * (1 - MathUtils.smoothstep(r, 13, 17))
        sample(-r * Math.cos(beta * deg), r * Math.sin(beta * deg), width, fade)
      }
    }
  } else {
    // Kirk et al. 2015 (HELGA VI), sections 5.1–5.3. The two weaker
    // spiral arcs use the common pitch with an illustrative phase.
    for (let a = 0; a < Math.PI * 2; a += 0.006) {
      for (const [r, offset, strength] of [[10.52, -1.5, 1], [15.5, -0.3, 0.55]]) {
        sample(r * Math.cos(a) + offset, r * Math.sin(a) - 0.3, 0.72, strength)
      }
      const r = 7.5 * Math.exp((a - 2) * Math.tan(8.9 * deg))
      for (const sign of [-1, 1]) sample(sign * r * Math.cos(a), sign * r * Math.sin(a), 0.6, 0.32)
    }
  }
  return tracks.filter(({ x, y, intensity }) => intensity > 0 && Math.hypot(x, y) < 68)
}

export function densityMap(tracks, size) {
  const data = new Uint8Array(size * size)
  for (const point of tracks) {
    const x = (point.x / 160 + 0.5) * size - 0.5
    const y = (point.y / 160 + 0.5) * size - 0.5
    const sigma = (point.width * size) / 160
    const range = Math.ceil(3 * sigma)
    for (let j = Math.max(0, Math.ceil(y - range)); j <= Math.min(size - 1, y + range); j++) {
      for (let i = Math.max(0, Math.ceil(x - range)); i <= Math.min(size - 1, x + range); i++) {
        const d2 = (i - x) ** 2 + (j - y) ** 2
        const peak = 255 * point.intensity * Math.exp(-0.5 * d2 / (sigma * sigma))
        data[j * size + i] = Math.max(data[j * size + i], peak)
      }
    }
  }
  return data
}

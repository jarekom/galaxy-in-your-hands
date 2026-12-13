// Small mirrored gesture demonstrations. Geometry is in a 224 × 112 view box.
const tau = 2 * Math.PI
const cyan = '#8bf1ff'
const line = '#d8f4ff'
const mix = (a, b, t) => a + (b - a) * t
function ease(t, start, end) {
  const u = Math.min(1, Math.max(0, (t - start) / (end - start)))
  return u * u * (3 - 2 * u)
}

function arrow(c, x1, y1, x2, y2, opacity = 1, bend = 0) {
  const length = Math.hypot(x2 - x1, y2 - y1)
  c.save()
  c.globalAlpha *= opacity
  c.translate(x1, y1)
  c.rotate(Math.atan2(y2 - y1, x2 - x1))
  c.strokeStyle = cyan
  c.lineWidth = 2
  c.shadowColor = '#36cffe'
  c.shadowBlur = 6
  c.beginPath()
  c.moveTo(0, 0)
  c.quadraticCurveTo(length / 2, bend, length, 0)
  c.translate(length, 0)
  c.rotate(Math.atan2(-bend * 2, length))
  c.moveTo(-6, -5)
  c.lineTo(0, 0)
  c.lineTo(-6, 5)
  c.stroke()
  c.restore()
}

function sparkle(c, x, y, amount, shade = cyan) {
  if (amount < 0.01) return
  c.save()
  c.translate(x, y)
  c.scale(amount, amount)
  const halo = c.createRadialGradient(0, 0, 0, 0, 0, 26)
  halo.addColorStop(0, shade)
  halo.addColorStop(1, shade + '00')
  c.fillStyle = halo
  c.fillRect(-26, -26, 52, 52)
  c.fillStyle = '#fff'
  c.fill(new Path2D('M0 -14Q1 -1 11 0Q1 1 0 14Q-1 1 -11 0Q-1 -1 0 -14'))
  c.restore()
}

// Curl the fingers in two stages. First shorten the silhouettes, then bring
// the fingertips down over the palm. The index and thumb articulate separately.
function hand(c, x, y, side, size, angle = 0, fist = 0, point = 0, pinch = 0, alpha = 1, peace = false) {
  c.save()
  c.translate(x, y)
  c.rotate(angle)
  c.scale(side * size, size)
  c.globalAlpha *= alpha
  const fold = Math.max(fist, point)
  const reach = ease(fold, 0, 0.68)
  const close = ease(fist, 0, 0.68)
  const match = (a, b) => mix(a, b, pinch)
  const fill = c.createLinearGradient(0, -42, 0, 38)
  fill.addColorStop(0, '#315d83')
  fill.addColorStop(0.6, '#1c3551')
  fill.addColorStop(1, '#102339')
  c.fillStyle = fill
  c.strokeStyle = line
  c.lineWidth = 1.65 / size
  c.beginPath()
  c.moveTo(-13, 35)
  c.bezierCurveTo(-13, 23, -23, 20, -23, 1)
  // Little, ring and middle fingers
  for (const [left, tip, splay, base] of [
    [-23, -31, -5, -6],
    [-12, -43, -3, -10],
    [-1, -49, 0, -12],
  ]) {
    const middle = peace && left === -1
    const top = middle ? tip : mix(tip, -17, reach)
    const shift = middle ? -8 : splay * (1 - reach)
    c.lineTo(left + shift, top + 5)
    c.bezierCurveTo(left + shift, top - 2, left + shift + 9, top - 2, left + shift + 9, top + 5)
    c.lineTo(left + 10, mix(base, -10, reach))
    c.quadraticCurveTo(left + 10.5, mix(base + 2, -8, reach), left + 11, mix(base, -10, reach))
  }
  // Extended index curves inwards to meet the thumb when pinching.
  const top = mix(match(-44, -34), -17, close)
  c.bezierCurveTo(10, -17, match(14, 10), top + 6, match(14, 19), top + 1)
  c.bezierCurveTo(match(14, 26), top - 6, match(24, 37), top + 1, match(23, 34), top + 10)
  c.bezierCurveTo(match(22, 30), top + 15, match(20, 25), match(-13, -34), 20, -8)
  c.lineTo(20, 3)
  // Thumb
  const tx = mix(match(39, 34), 21, fist)
  const ty = mix(match(-13, -22), 1, fist)
  c.bezierCurveTo(23, 0, tx - 8, ty + 2, tx - 4, ty)
  c.bezierCurveTo(tx + 3, ty - 3, tx + 5, ty + 3, tx + 1, ty + 8)
  c.bezierCurveTo(tx - 8, ty + 22, 13, 22, 13, 35)
  c.quadraticCurveTo(0, 39, -13, 35)
  c.closePath()
  c.shadowColor = '#529ddd80'
  c.shadowBlur = 7
  c.fill()
  c.stroke()
  c.shadowBlur = 0
  c.lineWidth = 1.1 / size
  c.strokeStyle = '#98cef8b0'
  c.stroke(new Path2D('M-10 29 Q0 31 10 29 M-17 9 Q-6 4 3 9 M19 4 Q8 8 7 19'))
  for (let i = 0; i < 4; ++i) {
    const curled = ease(i === 3 ? fist : fold, 0.55, 1)
    if (curled === 0 || (peace && i === 2)) continue
    const left = -23 + 11 * i
    const end = -10 + (14 - Math.abs(i - 1.5) * 2.4) * curled
    c.strokeStyle = line
    c.lineWidth = 1.35 / size
    c.beginPath()
    c.moveTo(left, -10)
    c.lineTo(left, end - 3)
    c.quadraticCurveTo(left + 5, end + 5, left + 10, end - 3)
    c.lineTo(left + 10, -10)
    c.stroke()
  }
  if (fist > 0.5) {
    c.globalAlpha *= ease(fist, 0.5, 0.97)
    c.strokeStyle = line
    c.lineWidth = 1.5 / size
    const thumb = new Path2D('M21 9 Q26 -3 14 -5 L-4 -6 Q-12 -5 -7 2 Q-4 5 7 6 Q15 8 13 14')
    c.fill(thumb)
    c.stroke(thumb)
  }
  if (pinch > 0.8) sparkle(c, 34, -22, ease(pinch, 0.8, 1) * 0.63)
  c.restore()
}

export function drawGesture(canvas, action, seconds) {
  const c = canvas.getContext('2d')
  c.save()
  c.setTransform(canvas.width / 224, 0, 0, canvas.height / 112, 0, 0)
  c.clearRect(0, 0, 224, 112)
  c.lineJoin = c.lineCap = 'round'
  const t = (seconds % 3.2) / 3.2
  const wave = -Math.cos(t * tau)
  const dir = t < 0.5 ? 1 : -1
  const pulse = 0.6 + 0.4 * Math.abs(Math.sin(t * tau))
  switch (action) {
    case 'rotate':
      arrow(c, 59, 55, 25, 55, dir < 0 ? pulse : 0.3)
      arrow(c, 165, 55, 199, 55, dir > 0 ? pulse : 0.3)
      hand(c, 106 + 30 * wave, 63, 1, 1, wave * 0.13)
      break
    case 'swipe': {
      const fly = (u) => 38 + 105 * ease(u, 0.19, 0.39)
      const fade = 1 - ease(t, 0.65, 0.82) + ease(t, 0.86, 1)
      arrow(c, 115, 53, 181 + 21 * ease(t, 0.34, 0.63), 53, fade)
      for (let i = 3; i >= 0; --i) {
        const u = t - i * 0.036
        hand(
          c,
          t > 0.84 ? 38 : fly(u),
          62,
          1,
          0.95,
          t > 0.84 ? 0 : ease(u, 0.19, 0.43) * 0.24,
          0,
          0,
          0,
          i ? 0.18 * ease(t, 0.18, 0.29) * (1 - ease(t, 0.42, 0.59)) : fade,
        )
      }
      break
    }
    case 'zoom':
    case 'return': {
      const back = action === 'return'
      const grip = ease(t, 0.03, 0.16) - ease(t, 0.61, 0.73)
      const stroke = ease(t, 0.19, 0.58) - ease(t, 0.77, 0.99)
      const gap = 35 + 44 * (back ? 1 - stroke : stroke)
      for (const s of [1, -1]) {
        hand(c, 112 - s * gap, 65, s, 0.79, 0, 0, 0, grip, 0.5 + 0.5 * grip)
        arrow(c, 112 + s * (back ? 31 : 5), 17, 112 + s * (back ? 5 : 31), 17, grip)
      }
      break
    }
    case 'grab': {
      const grip = ease(t, 0.05, 0.22) - ease(t, 0.69, 0.8)
      const slide = ease(t, 0.25, 0.66)
      const x = 54 + 82 * (slide - ease(t, 0.82, 0.99))
      const y = 65 - 10 * (slide - ease(t, 0.82, 0.99))
      arrow(c, 116, 42, 194, 32, grip * (1 - slide * 0.7))
      hand(c, x, y, 1, 0.95, 0, 0, 0, grip)
      break
    }
    case 'roll': {
      const tilt = wave * 0.36
      for (const s of [1, -1]) hand(c, 112 - s * 56 * Math.cos(tilt), 62 - s * 54 * Math.sin(tilt), s, 0.77, 0, 0, 1)
      arrow(c, 112 - 24 * dir, 30, 112 + 24 * dir, 30, pulse, -24 * dir)
      arrow(c, 112 + 24 * dir, 86, 112 - 24 * dir, 86, pulse, -24 * dir)
      break
    }
    case 'focus': {
      const pinch = ease(t, 0.37, 0.61) - ease(t, 0.83, 1)
      const approach = ease(t, 0.02, 0.31) - ease(t, 0.82, 1)
      sparkle(c, 128, 22, 0.9 - pinch * 0.4)
      hand(c, 83 + 25 * approach - 12 * pinch, 69, 1, 1.025, 0, 0, 1, pinch)
      if (pinch < 0.95) arrow(c, 152, 59, 144, 36, 1 - pinch)
      break
    }
    case 'collapse': {
      const close = ease(t, .10, .19) - ease(t, .27, .36) + ease(t, .46, .55) - ease(t, .74, .85)
      hand(c, 112, 64 - 16 * close, 1, 1.03, 0, close)
      for (const s of [1, -1]) {
        arrow(c, 112 + 77 * s, 56, 112 + 34 * s, 56, close)
      }
      break
    }
    case 'nova':
    case 'birth': {
      const v = t > 0.16 && t < 0.86
      const pair = action === 'birth'
      for (const s of pair ? [1, -1] : [1])
        hand(c, 112 - (pair ? 54 : 13) * s, 65, s, 0.96, 0, 0, v ? 1 : 0, 0, 1, v)
      sparkle(c, pair ? 112 : 162, 44, 1.45 * ease(t, 0.46, 0.65) * (1 - ease(t, 0.76, 0.86)), pair ? '#7bffdf' : '#ffbd87')
      break
    }
  }
  c.restore()
}

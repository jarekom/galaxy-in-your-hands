// Short-lived mirrored handles on the star field. Only the palm centres
// and the pointing tip are drawn. No camera images leave the detector.
export function createTrails(canvas) {
  const ctx = canvas.getContext('2d')
  const tracks = [[], []]
  function clear() {
    canvas.hidden = true
    tracks.forEach((track) => (track.length = 0))
  }
  function resize() {
    canvas.width = innerWidth
    canvas.height = innerHeight
    clear()
  }
  function sample(points, time) {
    const palms = points
      .map((p) => {
        const x = (p[0].x + p[5].x + p[9].x + p[17].x) * 0.25
        const y = (p[0].y + p[5].y + p[9].y + p[17].y) * 0.25
        const pointing = p[8].y < p[6].y && p[12].y > p[10].y && p[16].y > p[14].y
        return {
          x: (1 - (pointing ? p[8].x : x)) * innerWidth,
          y: (pointing ? p[8].y : y) * innerHeight,
          time,
        }
      })
      .sort((a, b) => a.x - b.x)
    palms.forEach((p, i) => {
      const track = tracks[i],
        last = track.at(-1)
      if (last && Math.hypot(p.x - last.x, p.y - last.y) > innerWidth * 0.24) track.length = 0
      track.push(p)
    })
  }
  function render(time, hide) {
    for (const track of tracks) while (track.length && time - track[0].time > 0.26) track.shift()
    const active = tracks.filter((t) => t.length)
    canvas.hidden = hide || !active.length
    if (canvas.hidden) return
    ctx.clearRect(0, 0, innerWidth, innerHeight)
    ctx.lineCap = 'round'
    ctx.strokeStyle = '#91e4ff'
    ctx.fillStyle = '#f4ffff'
    ctx.shadowColor = '#39bbff'
    ctx.shadowBlur = 8
    for (const track of active) {
      for (let i = 1; i < track.length; i++) {
        const a = track[i - 1],
          b = track[i]
        ctx.globalAlpha = (1 - (time - a.time) / 0.26) * 0.68
        ctx.lineWidth = ctx.globalAlpha * 4
        ctx.beginPath()
        ctx.moveTo(a.x, a.y)
        ctx.lineTo(b.x, b.y)
        ctx.stroke()
      }
      const p = track.at(-1)
      ctx.globalAlpha = Math.min(1, (0.26 - time + p.time) * 6)
      ctx.lineWidth = 1.5
      ctx.beginPath()
      ctx.arc(p.x, p.y, 10, 0, Math.PI * 2)
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(p.x, p.y, 3.5, 0, Math.PI * 2)
      ctx.fill()
    }
  }
  return { clear, resize, sample, render }
}

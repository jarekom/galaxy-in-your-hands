import { filterTip } from './targeting.js'

// The video stays local. Mirror coordinates so motion follows the user's hands.
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n))
const unit = (n) => clamp(n, 0, 1)

function describe(points, aspect) {
  const distance = (i, j) => Math.hypot((points[i].x - points[j].x) * aspect, points[i].y - points[j].y)
  const size = Math.max(0.025, distance(0, 9), distance(5, 17))
  const extended = [8, 12, 16, 20].map(
    (i) => distance(0, i) > distance(0, i - 2) * 1.09 && distance(i, i - 3) > size * 0.48,
  )
  const count = extended.filter(Boolean).length
  const curled = [8, 12, 16, 20].filter(
    (i) => distance(0, i) < distance(0, i - 2) || distance(i, i - 3) < size * 0.4,
  ).length
  // Depth is noisier than image coordinates. Use it to reject apparent
  // contact from overlapping fingers, with some tolerance for occlusion.
  const pinch = Math.hypot(distance(4, 8), 0.55 * aspect * ((points[4].z ?? 0) - (points[8].z ?? 0))) / size
  const reach = distance(0, 8) / size
  const raised = extended.slice(1).filter(Boolean).length
  const clear = pinch > 0.52
  // A gathered pinch can foreshorten the index finger. Unlike a fist,
  // the remaining fingertips converge around the thumb too.
  const gathered = [12, 16, 20].every(i => distance(i, 4) < 0.47 * size)
  return {
    x: 1 - (points[0].x + points[5].x + points[9].x + points[17].x) / 4,
    y: (points[0].y + points[5].y + points[9].y + points[17].y) / 4,
    tip: { x: unit(1 - points[8].x), y: unit(points[8].y) },
    size,
    grip: (held) => pinch < (held ? 0.46 : 0.29) && (reach > (held ? 0.9 : 1.04) || raised >= 2 || (gathered && reach > 0.72)),
    confirm: pinch < 0.4 && reach > 0.68,
    grab: raised >= 2,
    open: clear && count === 4,
    reopen: clear && count >= 3,
    point: clear && extended[0] && count === 1,
    peace: clear && extended[0] && extended[1] && count === 2 && distance(8, 12) > size * 0.32,
    fist: count === 0 && curled >= 3 && reach < 0.93,
  }
}

const repeatWindow = 3000

export function gestures(emit, blocked = () => '', ui = {}) {
  let mode, since, anchor, cursor, target, lastStatus
  let previous = -Infinity, lastSwipe = -Infinity, pairUntil = 0
  let locked = false, fired = false, sweep = []
  let lastSeen = -Infinity, confirmation, previousPose, releasePose
  let eventStar, firstFist

  return (landmarks, aspect, now) => {
    const count = landmarks.length
    function status(text) {
      if (lastStatus === text + count) return
      lastStatus = text + count
      emit({ type: 'status', text, count })
    }
    function repeatHint() {
      const seconds = Math.ceil((firstFist.expires - now) / 1000)
      return status((firstFist.opened ? 'Close again' : 'Stopped · Open then close') + ' for black hole · ' + seconds + ' s')
    }
    function enter(next) {
      if (mode !== next) {
        mode = next
        since = now
        anchor = cursor = null
        sweep = []
      }
      return now - since
    }
    function hold(type, label, extra = {}) {
      enter(type)
      const x = extra.x ?? a.x, y = extra.y ?? a.y
      const span = b ? Math.hypot((a.x - b.x) * aspect, a.y - b.y) : 0
      if (!anchor || Math.hypot((x - anchor.x) * aspect, y - anchor.y, (span-anchor.span)/2) > a.size * 0.55) {
        anchor = { x, y, span }
        since = now
      }
      const elapsed = now - since
      if (!fired && elapsed >= 950) {
        fired = true
        emit({ type, ...extra })
      }
      status(fired ? label + ' · 100% · Open hand' : label + ' · ' + Math.floor(elapsed / 100) * 10 + '%')
    }
    // Never integrate motion across a lost frame. A settled selection can
    // survive a brief loss of landmarks as the fingertips come together.
    const busy = blocked()
    const lost = now - previous > 200 || !count
    if (!count && !busy && now - lastSeen <= 200) ui.pause?.()
    else if (lost || busy || count !== 1) ui.clear?.()
    if (confirmation && (firstFist || mode === 'stop' || mode === 'nova' || mode === 'point') && (lost || count !== 1))
      ui.cancel?.()
    const request = ui.request?.()
    const star = ui.eventStar?.()
    if (lost || busy || count !== 1 || (firstFist && now > firstFist.expires)) firstFist = null
    if (request !== confirmation || eventStar !== star) {
      firstFist = null
      eventStar = star
      releasePose = previousPose
      confirmation = request
      enter('idle')
      target = null
      fired = false
    }
    if (busy || now - previous > 200 || !count) {
      enter('idle')
      if (busy || now - lastSeen > 200) target = null
    }
    if (busy) return status(busy)
    previous = now
    if (!count) {
      if (now - since > 450) locked = fired = false
      return status('Show your hands')
    }
    if (now - lastSeen > 200) target = null
    lastSeen = now
    const [a, b] = landmarks.map((p) => describe(p, aspect))
    previousPose = b ? null : a.fist ? 'collapse' : a.peace ? 'nova' : null
    if (previousPose !== releasePose) releasePose = null
    if (!a.point) ui.clear?.()
    if (b) {
      pairUntil = now + 320
      locked = true
      target = null
      const span = Math.hypot((a.x - b.x) * aspect, a.y - b.y)
      const separated = span > (a.size + b.size) * 0.64
      if (separated && a.grip(mode === 'zoom') && b.grip(mode === 'zoom')) {
        if (enter('zoom') < 100) return status('Hold both pinches')
        // Keep the pivot fixed for the stroke. Release either pinch to
        // discard the baseline and reposition without reversing the zoom.
        anchor ??= { span, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
        const delta = Math.log(span / anchor.span)
        if (Math.abs(delta) > 0.42) {
          anchor.span = span
          return status('Zoom ready')
        }
        if (Math.abs(delta) > 0.025) {
          const step = delta - Math.sign(delta) * 0.012
          anchor.span *= Math.exp(step)
          emit({ type: 'zoom', ratio: Math.exp(step), x: anchor.x, y: anchor.y })
          return status(step > 0 ? 'Zoom in' : 'Zoom out')
        }
        return status('Zoom ready')
      }
      if (separated && a.point && b.point) {
        if (enter('roll') < 180) return status('Hold both pointers')
        const angle = Math.atan2(a.y - b.y, (a.x - b.x) * aspect)
        anchor ??= { angle }
        const delta = angle - anchor.angle
        const roll = delta - Math.round(delta / Math.PI) * Math.PI
        if (Math.abs(roll) > 0.045) {
          anchor.angle = angle
          if (Math.abs(roll) < 0.48) emit({ type: 'roll', angle: roll })
        }
        return status('Roll')
      }
      if (separated && a.peace && b.peace)
        return hold('birth', 'Create star', { x: (a.tip.x + b.tip.x) / 2, y: (a.tip.y + b.tip.y) / 2 })
      if (a.open && b.open) fired = false
      enter('pause')
      return status('Paused · pinch both to zoom')
    }
    // A missing second hand must not turn the other pinch into a grab,
    // or a partially tracked gesture into a stellar event.
    if (now < pairUntil || (locked && !a.open)) {
      enter('pause')
      return status('Paused · open palm to resume')
    }
    // Reopening belongs to the repeat gesture. Keep it out of the palm
    // steering and swipe history, even when the fingers unfold unevenly.
    if (firstFist) {
      const drift = Math.hypot((a.x - firstFist.x) * aspect, a.y - firstFist.y)
      if (drift > firstFist.size * 0.85) {
        firstFist = null
        if (a.fist) releasePose = 'collapse'
        else enter('idle')
      } else if (a.reopen) {
        if (enter('reopen') >= 100) firstFist.opened = true
        return repeatHint()
      } else if (a.point || (a.grip(mode === 'grab') && (a.grab || mode === 'grab'))) {
        if (enter(a.point ? 'point' : 'grab') < 150) return repeatHint()
        firstFist = null
      } else if (!a.fist && !a.peace) {
        enter('pause')
        return repeatHint()
      }
    }
    if (a.fist || a.peace) {
      target = null
      const action = a.fist ? 'collapse' : 'nova'
      if (releasePose === action) return status('Open palm to resume')
      const allowed = confirmation ? confirmation.mode === action : !!star
      if (a.peace) {
        if (firstFist && enter('nova') < 150) return repeatHint()
        firstFist = null
        if (allowed) return hold('nova', star ? 'Supernova · ' + star.name : 'Supernova')
        enter('pause')
        return status(confirmation ? 'Fist → open palm → fist' : 'Zoom in on an eligible star')
      }
      if (mode !== 'stop') ui.stop?.()
      const elapsed = enter('stop')
      if (!allowed || fired || elapsed < 100) return status('Stopped')
      if (firstFist?.opened) {
        firstFist = null
        fired = true
        emit({ type: 'collapse' })
        return status('Black hole · Open hand')
      }
      if (!firstFist && elapsed < repeatWindow)
        firstFist = { x: a.x, y: a.y, size: a.size, expires: since + repeatWindow }
      return firstFist ? repeatHint() : status('Stopped')
    }
    if (a.open) {
      locked = false
      target = null
    }
    if (target && now - target.time > 900) target = null
    if ((target && a.confirm) || a.grip(mode === 'select' || mode === 'grab')) {
      if (target || mode === 'select') {
        if (enter('select') >= 100 && target) {
          emit({ type: 'select', x: target.x, y: target.y, star: target.star })
          target = null
          locked = true
        }
        return status(locked ? 'Selected' : 'Hold pinch to focus')
      }
      if (a.grab || mode === 'grab') {
        if (enter('grab') < 150) return status('Hold pinch')
        anchor ??= { x: a.x, y: a.y }
        const dx = (a.x - anchor.x) * 0.88, dy = (a.y - anchor.y) * 0.88
        if (Math.hypot(dx, dy) > 0.006) {
          anchor.x += dx
          anchor.y += dy
          emit({ type: 'grab', dx, dy })
        }
        return status('Pan')
      }
      enter('pause')
      return status('Paused')
    }
    if (target && !a.point) return status('Locked · pinch to focus')
    if (a.point) {
      enter('point')
      const height = globalThis.innerHeight || 800
      const width = globalThis.innerWidth || height * aspect
      cursor = filterTip(cursor, a.tip.x * width, a.tip.y * height, now)
      const pos = { x: cursor.x / width, y: cursor.y / height }
      if (ui.point?.(cursor.x, cursor.y, now)) {
        target = anchor = null
        return status('Point and hold to activate')
      }
      // Freeze the actual star, not just a pixel. Bending the index finger
      // to meet the thumb otherwise drags the hover to a different star.
      if (target) {
        const drift = Math.hypot(cursor.x - target.x * width, cursor.y - target.y * height)
        if (drift < 42) {
          target.time = now
          target.departed = null
        } else target.departed ??= now
        if (target.departed == null || now - target.departed < 180) {
          const kept = emit({ type: 'point', x: target.x, y: target.y, settled: true, star: target.star })
          if (kept !== null) return status('Locked · pinch to focus')
        }
        target = null
        anchor = null
      }
      if (!anchor || Math.hypot(cursor.x - anchor.x, cursor.y - anchor.y) > 22) {
        anchor = { ...cursor }
        since = now
      }
      const settled = now - since >= 180
      const star = emit({ type: 'point', ...pos, settled })
      if (settled && star !== null) {
        target = { ...pos, time: now, star }
        return status('Locked · pinch to focus')
      }
      return status(star === null ? 'Point at an object' : 'Point')
    }
    if (a.open) {
      if (enter('palm') < 150) return status('Open palm')
      fired = false
      const { x, y } = a
      if (!anchor || Math.hypot(x - anchor.x, y - anchor.y) > 0.34) {
        anchor = { x, y }
        sweep = []
      }
      sweep = sweep.filter((p) => now - p.time <= 205)
      sweep.push({ x, y, time: now })
      const start = sweep[0], duration = (now - start.time) / 1000
      const sx = x - start.x, sy = y - start.y
      const travel = Math.hypot(sx, sy)
      if (now - lastSwipe > 540 && duration >= 0.075 && travel > 0.16 && travel / duration > 1.15) {
        lastSwipe = now
        sweep = []
        anchor = { x, y }
        emit({ type: 'swipe', vx: sx / duration, vy: sy / duration })
        return status('Spin')
      }
      if (now - lastSwipe < 300) {
        anchor = { x, y }
        return
      }
      const dx = (x - anchor.x) * 0.8, dy = (y - anchor.y) * 0.8
      if (Math.hypot(dx, dy) > 0.006) {
        anchor.x += dx
        anchor.y += dy
        emit({ type: 'rotate', dx, dy })
      }
      return status('Rotate')
    }
    enter('pause')
    status('Paused')
  }
}

export function createHands(emit, blocked, ui) {
  let session = 0,
    video,
    stream,
    model,
    worker,
    frame
  function stop() {
    session++
    cancelAnimationFrame(frame)
    stream?.getTracks().forEach((track) => track.stop())
    if (video) video.srcObject = null
    model?.close()
    worker?.terminate()
    stream = video = model = worker = null
  }
  async function start() {
    stop()
    const id = session
    const status = (text) => emit({ type: 'status', text, count: 0 })
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera requires localhost or HTTPS')
      status('Allow camera access')
      const capture = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 640 },
          height: { ideal: 480 },
          frameRate: { ideal: 30 },
        },
        audio: false,
      })
      if (session !== id) return capture.getTracks().forEach((track) => track.stop())
      stream = capture
      video = document.createElement('video')
      video.muted = video.playsInline = true
      video.srcObject = capture
      await video.play()
      if (session !== id) return
      status('Loading hand tracking')
      const options = {
        baseOptions: { modelAssetPath: '/hands/hand_landmarker.task' },
        runningMode: 'VIDEO',
        numHands: 2,
        minHandDetectionConfidence: 0.52,
        minHandPresenceConfidence: 0.48,
        minTrackingConfidence: 0.5,
      }
      const process = gestures(emit, blocked, ui)
      let previous = -1000,
        lastFrame = -1,
        busy = true
      function receive(points, now) {
        if (session !== id) return
        busy = false
        if (document.hidden || !document.hasFocus()) return process([], 1, now)
        emit({ type: 'landmarks', points })
        process(points, video.videoWidth / video.videoHeight, now)
      }
      async function fallback(error) {
        if (session !== id) return
        busy = true
        if (error) console.warn('Hand tracking worker unavailable', error)
        worker?.terminate()
        worker = null
        try {
          const { FilesetResolver, HandLandmarker } = await import('@mediapipe/tasks-vision')
          const files = await FilesetResolver.forVisionTasks('/hands')
          if (session !== id) return
          const detector = await HandLandmarker.createFromOptions(files, options)
          if (session !== id) return detector.close()
          model = detector
          busy = false
          status('Show your hands')
        } catch (error) {
          if (session === id) interrupted(error)
        }
      }
      function interrupted(error) {
        console.error(error)
        stop()
        emit({ type: 'error', text: 'Tracking interrupted' })
      }
      function startWorker() {
        const task = new Worker(new URL('./hand-worker.js', import.meta.url), { type: 'module' })
        worker = task
        task.onmessage = ({ data }) => {
          if (worker !== task) return
          if (data.error) return fallback(data.error)
          if (data.ready) {
            busy = false
            return status('Show your hands')
          }
          receive(data.landmarks, data.time)
        }
        task.onerror = (error) => {
          if (worker === task) fallback(error.message)
        }
        task.postMessage({ options })
      }
      // One frame in flight, including the asynchronous bitmap conversion.
      // Drop intervening frames so gesture latency cannot grow under load.
      async function tick(now) {
        if (session !== id) return
        frame = requestAnimationFrame(tick)
        if (!capture.active) {
          stop()
          return emit({ type: 'error', text: 'Camera disconnected' })
        }
        if (busy || document.hidden || now - previous < (worker ? 40 : 90)) return
        if (video.readyState < 2 || video.currentTime === lastFrame) return
        previous = now
        lastFrame = video.currentTime
        const task = worker
        busy = true
        try {
          if (!task) return receive(model.detectForVideo(video, now).landmarks, now)
          const image = await createImageBitmap(video)
          if (worker !== task) return image.close()
          task.postMessage({ image, time: now }, [image])
        } catch (error) {
          if (session !== id) return
          if (task && task === worker) fallback(error)
          else if (!task) interrupted(error)
        }
      }
      try {
        if (globalThis.Worker && globalThis.OffscreenCanvas && globalThis.createImageBitmap) startWorker()
        else fallback()
      } catch (error) {
        fallback(error)
      }
      frame = requestAnimationFrame(tick)
    } catch (error) {
      if (session !== id) return
      stop()
      throw error
    }
  }
  return { start, stop }
}

// Mirrored outline shows framing without displaying anyone in the room.
export function drawHands(canvas, hands) {
  const ctx = canvas.getContext('2d')
  const { width, height } = canvas
  ctx.clearRect(0, 0, width, height)
  ctx.lineCap = 'round'
  ctx.lineWidth = 2.6
  for (const hand of hands) {
    const p = hand.map((j) => [(1 - j.x) * width, j.y * height])
    ctx.strokeStyle = '#a5dbffcc'
    ctx.beginPath()
    for (const path of [
      [0, 1, 2, 3, 4],
      [0, 5, 6, 7, 8],
      [9, 10, 11, 12],
      [13, 14, 15, 16],
      [17, 18, 19, 20],
      [5, 9, 13, 17, 0],
    ]) {
      ctx.moveTo(...p[path[0]])
      for (const i of path.slice(1)) ctx.lineTo(...p[i])
    }
    ctx.stroke()
    p.forEach(([x, y], i) => {
      ctx.beginPath()
      const tip = i > 0 && i % 4 === 0
      ctx.arc(x, y, tip ? 4.5 : 2.5, 0, Math.PI * 2)
      ctx.fillStyle = tip ? '#fff' : '#92d6ff'
      ctx.fill()
    })
  }
}

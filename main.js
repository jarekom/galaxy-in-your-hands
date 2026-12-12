import * as T from 'three'
import { buildCatalogue, MW } from './catalog.js'
import { createSearch } from './destinations.js'
import { closeUpScale, homeOrientation, lens } from './morphology.js'
import { neighbours, overviewWeight, pullBack, zoomLevels } from './navigation.js'
import { createGalaxy } from './galaxy.js'
import { createAudio } from './audio.js'
import { createHands, drawHands } from './hands.js'
import { createPlanets } from './planets.js'
import { createStar } from './star.js'
import { createTutorial } from './tutorial.js'
import { createTrails } from './trails.js'

const $ = (id) => document.getElementById(id)
async function load(name) {
  const response = await fetch('/' + name + '.json')
  if (!response.ok) throw new Error('Cannot load ' + name)
  return response.json()
}
Promise.all(['andromeda', 'hyg', 'hosts', 'variables'].map(load))
  .then(start)
  .catch((error) => {
    console.error(error)
    $('notice').textContent = 'Unable to open the star atlas. Reload to retry.'
    $('notice').style.opacity = 1
  })

function start(data) {
  const canvas = $('space')
  const renderer = new T.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' })
  renderer.setClearColor(0x02040c)
  const camera = new T.PerspectiveCamera(30, 1, 0.015, 10000)
  const scene = new T.Scene()
  const uniforms = { resolution: { value: 1 }, fade: { value: 1 }, time: { value: 0 }, detail: { value: 0 } }
  const galaxies = buildCatalogue(...data).map((catalogue) => createGalaxy(renderer, catalogue, uniforms))
  const [andromeda, milkyWay] = galaxies
  let galaxy = andromeda
  let { root, stars, core: nucleus } = galaxy
  const catalogueCounts = new Map(galaxies.map((g) => [g, g.stars.length - 1]))
  const sky = andromeda.sky
  milkyWay.root.position.x = 210
  milkyWay.root.visible = false
  let destination, flight, systemShown, worldShown
  const search = createSearch(galaxies, travel)
  const audio = createAudio()
  const tutorial = createTutorial()
  const trails = createTrails($('trails'))
  const planets = createPlanets()
  scene.add(root, milkyWay.root, sky, planets.object)
  const clamp = T.MathUtils.clamp
  const rotation = homeOrientation(false)
  for (const g of galaxies) {
    g.home = homeOrientation(g === milkyWay)
    g.root.quaternion.copy(g.home)
  }
  const pan = new T.Vector3(),
    center = new T.Vector3(),
    position = new T.Vector3()
  const orbit = new T.Vector2(),
    view = new T.Vector2()
  const axis = new T.Vector3(0, 0, 1)
  const momentum = new T.Vector2()
  let handActiveUntil = 0,
    spinUntil = 0
  const returnPan = new T.Vector3()
  const leaving = new T.Vector3()
  let returnScale = 1,
    returnProgress = 1,
    suppressHandsUntil = 0,
    neighbourhood
  let distance,
    base,
    scale = 1,
    focused,
    time = 0,
    last = 0,
    drag,
    hover,
    pinned = false,
    hold = 0,
    wheelPivot,
    depthOffset = 0,
    pending
  let toastTimer
  function message(text) {
    $('notice').textContent = text
    $('notice').style.opacity = 1
    clearTimeout(toastTimer)
    toastTimer = setTimeout(() => ($('notice').style.opacity = 0), 2600)
  }
  function resize() {
    trails.resize()
    camera.aspect = innerWidth / innerHeight
    base = Math.max(217, 245 / camera.aspect)
    distance ??= base
    camera.updateProjectionMatrix()
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5, Math.sqrt(2400000 / (innerWidth * innerHeight))))
    renderer.setSize(innerWidth, innerHeight, false)
  }
  resize()
  window.addEventListener('resize', resize)

  const active = new Set()
  for (const g of galaxies) {
    g.core.fx = createStar()
    scene.add(g.core.fx.object)
    active.add(g.core)
  }
  function projected(star) {
    return position.copy(star.point).applyQuaternion(root.quaternion).add(root.position).project(camera)
  }
  const fresh = (s) => s.mode === 'star'
  function closest(x = 0.5, y = 0.5, accept = () => true, preferred) {
    let best,
      score = Infinity
    for (const star of stars) {
      if (!accept(star)) continue
      const p = projected(star)
      if (p.z < 0 || p.z >= 1 || Math.abs(p.x) > 1 || Math.abs(p.y) > 1) continue
      const d = Math.hypot((0.5 + 0.5 * p.x - x) * innerWidth, (0.5 - 0.5 * p.y - y) * innerHeight)
      if (star === nucleus && d < 15) return star
      const weight = star === preferred && d < 12 ? -1 : star.marker && d < 22 ? d * 0.2 : d
      if (weight < score) {
        best = star
        score = weight
      }
    }
    return score > 44 ? undefined : best
  }
  function point(x, y, hand, settled = false, star) {
    if (focused || flight) return null
    if (!hand && pinned && time < hold) return
    const next = star ?? closest(x, y, undefined, hand && time < hold ? hover : null)
    if (next && hover !== next && time > hold) audio.play('hover')
    if (next !== wheelPivot) wheelPivot = null
    hover = next
    pinned = settled && !!next
    hold = time + (pinned ? 1 : hand ? 0.42 : 1.2)
    return next ?? null
  }
  function selectedStar(accept = fresh) {
    if (time < hold && hover && accept(hover)) return hover
    return closest(0.5, 0.5, accept) ?? stars.find(accept)
  }
  function exploreSystem() {
    const hosts = milkyWay.stars.filter((s) => s.planets?.length)
    const index = hosts.indexOf(focused)
    travel({ galaxy: milkyWay, star: hosts[(index + 1) % hosts.length] })
  }
  // Only marked events and the nucleus need permanent effect objects.
  let preview
  function releasePreview() {
    if (!focused || focused.marker || focused === nucleus) return
    preview = focused.fx
    preview.object.visible = false
    active.delete(focused)
    focused.fx = null
  }
  function focus(star) {
    if (!star || flight) return
    destination = null
    momentum.set(0, 0)
    if (!focused) {
      returnPan.copy(pan)
      returnScale = scale
    }
    releasePreview()
    if (!star.fx) {
      star.fx = preview ?? createStar()
      preview = null
      scene.add(star.fx.object)
      active.add(star)
    }
    focused = star
    orbit.set(0, 0)
    view.copy(orbit)
    returnProgress = 1
    pending = null
    pan.set(0, 0, 0)
    scale = 1
    hover = null
    suppressHandsUntil = time + 0.95
    audio.play('focus')
  }
  function reset(restore = false) {
    if (flight) {
      flight = null
      $('flight').hidden = true
      for (const g of galaxies) g.root.visible = g === galaxy
      returnProgress = 0
      leaving.copy(center)
      restore = false
    }
    if (restore && destination) {
      destination = null
      pan.set(0, 0, 0)
      scale = 1
      return audio.play('reset')
    }
    destination = null
    momentum.set(0, 0)
    if (focused) {
      leaving.copy(center)
      returnProgress = 0
      suppressHandsUntil = time + 0.7
    }
    releasePreview()
    focused = pending = hover = null
    if (!restore) {
      wheelPivot = null
      depthOffset = 0
      neighbourhood = null
    }
    if (restore) {
      pan.copy(returnPan)
      scale = returnScale
    } else {
      pan.set(0, 0, 0)
      rotation.copy(galaxy.home)
      scale = 1
    }
    audio.play('reset')
  }
  function markStar(star) {
    star.marker?.remove()
    const button = document.createElement('button')
    button.className = 'marker ' + star.mode
    button.append($(star.mode).querySelector('svg').cloneNode(true))
    button.title =
      { nova: 'Supernova remnant', collapse: 'Black hole', birth: 'New star' }[star.mode] + ' · ' + star.name
    button.setAttribute('aria-label', button.title)
    button.onclick = () => focus(star)
    $('remnants').append(button)
    star.marker = button
  }
  let births = 0
  function birth(x = 0.64, y = 0.42) {
    if (flight || pending || focused?.mode === 'birth') return
    const anchor = closest(x, y)
    const phase = ++births * 2.4
    const point = (anchor?.point.clone() ?? new T.Vector3()).add(
      new T.Vector3(3 * Math.cos(phase), 3 * Math.sin(phase), 1.5).multiplyScalar(galaxy.unit),
    )
    const star = {
      point,
      mode: 'birth',
      galaxy: galaxy.name,
      source: 'Simulation',
      name: 'Genesis ' + String(births).padStart(2, '0'),
      kind: 'Young massive star',
      temperature: 31200,
      mass: 28,
      outcome: 'collapse',
      color: new T.Color('#89caff'),
      start: time + 1,
    }
    stars.push(star)
    search.refresh()
    focus(star)
    markStar(star)
    suppressHandsUntil = time + 4.5
  }
  function trigger(mode) {
    if (flight) return
    const eligible = (s) => fresh(s) && s.outcome === mode
    const eventName = mode === 'nova' ? 'Supernova' : 'Black hole'
    if (
      pending ||
      focused?.mode === 'birth' ||
      (focused?.mode === 'collapse' && time - focused.start < 7) ||
      (focused?.mode === 'nova' && time - focused.start < 5)
    )
      return
    if (!focused || !eligible(focused)) {
      const next = selectedStar(eligible)
      if (!next) return message('No matching stars remain · Reload to start again')
      message(eventName + ' simulation · Moving to ' + next.name + ' · ' + next.kind)
      focus(next)
      pending = { mode, at: time + (galaxy === milkyWay ? 2.1 : 1.45) }
    } else {
      message(eventName + ' simulation · ' + focused.name)
      pending = { mode, at: time + (distance > 2 * galaxy.unit ? 0.95 : 0) }
    }
    scale = 1
    pan.set(0, 0, 0)
    suppressHandsUntil = pending.at + (mode === 'nova' ? 1.9 : 4.4)
  }
  // Move along the projected disk. At grazing angles taper the correction
  // so crossing the edge-on view cannot send the camera to infinity.
  const normal = new T.Vector3()
  function diskDepth() {
    normal.copy(axis).applyQuaternion(root.quaternion)
    const slope = normal.z / Math.max(0.045, normal.z * normal.z)
    return clamp(-(pan.x * normal.x + pan.y * normal.y) * slope, -65, 65)
  }
  function levels() {
    return zoomLevels(base, galaxy.unit, camera.aspect, destination)
  }
  function focusDistance() {
    const { world, system } = levels()
    return world || system
  }
  function leaveCloseUp() {
    // Switch back to ordinary map controls in place. Preserve the full
    // rotated 3D position, including stars above or below the disk.
    neighbourhood = focused
    pan.add(position.copy(focused.point).applyQuaternion(root.quaternion))
    depthOffset = pan.z - diskDepth()
    releasePreview()
    focused = destination = hover = wheelPivot = null
    pinned = false
    momentum.set(0, 0)
    returnProgress = 1
  }
  function zoom(ratio, hand = false, x = 0.5, y = 0.5) {
    if (flight || pending) return
    const before = scale
    const limits = levels()
    if (focused) {
      const goal = (limits.world || limits.system) / (scale * ratio)
      const next = pullBack(limits, base, goal, focused.mode === 'nova' ? 7 : 2.6)
      scale = next.scale
      pan.multiplyScalar(Math.min(1, 1 / ratio))
      if (destination && next.view !== 'planet') {
        // Preserve this planet's orbital phase as the other orbits appear.
        view.x = orbit.x = -1.09 - destination.phase - time * (destination.days ? 12 / destination.days : 0)
        destination = null
      }
      if (next.view === 'map') leaveCloseUp()
      if (Math.abs(1 - ratio) > 0.035) audio.play(ratio > 1 ? 'zoomIn' : 'zoomOut')
      return
    }
    if (neighbourhood && ratio > 1 && before * ratio > limits.mapLimit) {
      const next = limits.system * before * ratio / base
      focus(neighbourhood)
      scale = Math.min(next, 2.6)
      suppressHandsUntil = time
      return
    }
    scale = clamp(before * ratio, 0.5, limits.mapLimit)
    if (neighbourhood) {
      // Reverse through the same field until the user pans elsewhere.
      const weight = overviewWeight(scale) / Math.max(Number.EPSILON, overviewWeight(before))
      pan.multiplyScalar(weight)
      depthOffset *= weight
      if (scale <= 1) neighbourhood = null
    } else if (wheelPivot && !hand && scale >= 1) {
      // Follow the actual depth of stars far above or below the disk.
      const p = position.copy(wheelPivot.point).applyQuaternion(root.quaternion)
      const z = diskDepth() + depthOffset
      const depth = (d, z) => d + (z - p.z) / lens(d, base)
      const start = depth(base / before, z)
      const fraction = scale > before ? 1 - before / scale : 0
      const nextZ = T.MathUtils.lerp(z, p.z, fraction)
      if (start > 0) {
        const shift = 1 - depth(base / scale, nextZ) / start
        pan.x = clamp(T.MathUtils.lerp(pan.x, p.x, shift), -70, 70)
        pan.y = clamp(T.MathUtils.lerp(pan.y, p.y, shift), -70, 70)
      }
      depthOffset = nextZ - diskDepth()
      hover = wheelPivot
      hold = time + 1.2
    } else {
      wheelPivot = null
      const sx = (x - 0.5) * 0.536 * camera.aspect,
        sy = (0.5 - y) * 0.536
      normal.copy(axis).applyQuaternion(root.quaternion)
      // Intersect the pointer ray with the tilted disk at both focal lengths.
      const at = (d) => {
        const denom = normal.z - (normal.x * sx + normal.y * sy) / lens(d, base)
        return d * (Math.abs(denom) < 0.15 || Math.abs(normal.z) < 0.22 ? 1 : clamp(normal.z / denom, 0.5, 1.55))
      }
      const offset = at(base / before) - at(base / scale)
      pan.x = clamp(pan.x + sx * offset, -65, 65)
      pan.y = clamp(pan.y + sy * offset, -65, 65)
    }
    if (!neighbourhood && scale < before && scale < 4)
      depthOffset *= overviewWeight(scale) / Math.max(0.001, overviewWeight(before))
    if (Math.abs(1 - ratio) > 0.035) audio.play(ratio > 1 ? 'zoomIn' : 'zoomOut')
  }
  function move(dx, dy) {
    if (flight) return
    if (!focused) neighbourhood = wheelPivot = null
    const unit = ((focused ? focusDistance() : base) / scale) * 0.536
    const limit = focused ? unit * 0.28 : 80
    pan.x = clamp(pan.x - dx * unit * camera.aspect, -limit, limit)
    pan.y = clamp(pan.y + dy * unit, -limit, limit)
  }
  function rotate(dx, dy, roll = 0) {
    if (flight) return
    if (focused) {
      orbit.x += dx * 4 + roll
      orbit.y = clamp(orbit.y + dy * 4, -1.2, 1.2)
      return
    }
    wheelPivot = null
    rotation.premultiply(new T.Quaternion().setFromEuler(new T.Euler(dy * 4, dx * 4, -roll))).normalize()
  }
  function swipe(vx, vy) {
    const speed = Math.hypot(vx, vy)
    if (!speed) return
    momentum.set(vx, vy).multiplyScalar((Math.min(1.85, speed) * 0.74) / speed)
    spinUntil = time + 0.34
    audio.play('swipe')
  }
  canvas.oncontextmenu = (e) => e.preventDefault()
  canvas.onpointerdown = (e) => {
    if (flight) return
    momentum.set(0, 0)
    canvas.setPointerCapture(e.pointerId)
    drag = { x: e.clientX, y: e.clientY, button: e.button, travel: 0, t: e.timeStamp, vx: 0, vy: 0 }
    hover = null
  }
  canvas.onpointermove = (e) => {
    if (!drag) return point(e.clientX / innerWidth, e.clientY / innerHeight, false)
    const dx = e.clientX - drag.x,
      dy = e.clientY - drag.y
    drag.travel += Math.hypot(dx, dy)
    drag.x = e.clientX
    drag.y = e.clientY
    if (drag.button === 2 || e.shiftKey) move(dx / innerWidth, dy / innerHeight)
    else {
      const dt = Math.max(0.008, (e.timeStamp - drag.t) / 1000)
      drag.vx = 0.55 * drag.vx + (0.45 * dx) / innerWidth / dt
      drag.vy = 0.55 * drag.vy + (0.45 * dy) / innerHeight / dt
      drag.t = e.timeStamp
      rotate(dx / innerWidth, dy / innerHeight)
    }
  }
  canvas.onpointerup = (e) => {
    if (drag?.travel < 5 && !drag.button && !focused) {
      const picked = closest(e.clientX / innerWidth, e.clientY / innerHeight)
      if (picked) focus(picked)
      else message('No catalogue star here · Press / to search')
    }
    if (drag && drag.travel > 76 && e.timeStamp - drag.t < 75 && Math.hypot(drag.vx, drag.vy) > 0.92)
      swipe(drag.vx * 0.66, drag.vy * 0.66)
    drag = null
  }
  canvas.onpointercancel = () => (drag = null)
  canvas.onwheel = (e) => {
    e.preventDefault()
    if (!focused && !flight && galaxy === milkyWay && !wheelPivot && e.deltaY < 0 &&
        (!neighbourhood || (hover && hover !== neighbourhood && time < hold))) {
      const x = e.clientX / innerWidth, y = e.clientY / innerHeight
      const picked = closest(x, y)
      if (picked) {
        const p = projected(picked)
        if (Math.hypot((0.5 + p.x / 2 - x) * innerWidth, (0.5 - p.y / 2 - y) * innerHeight) <= 12) {
          neighbourhood = null
          wheelPivot = picked
        }
      }
    }
    zoom(
      Math.exp(-clamp(e.deltaY, -120, 120) * 0.0025),
      false,
      e.clientX / innerWidth,
      e.clientY / innerHeight,
    )
  }

  function handsBlocked() {
    if ($('atlas').open || $('guide').open) return 'Controls paused'
    if (flight) return 'Travelling'
    if (pending) return pending.mode === 'nova' ? 'Supernova queued' : 'Black hole queued'
    if (focused?.mode === 'birth') return 'Star forming'
    if (focused?.mode === 'collapse' && time - focused.start < 7) return 'Black hole forming'
    if (focused?.mode === 'nova' && time - focused.start < 5) return 'Supernova in progress'
    return ''
  }
  const hands = createHands((e) => {
    if (e.type === 'status') {
      $('status').textContent = e.text
      $('skeleton').hidden = e.text === 'Loading hand tracking' || e.text === 'Allow camera access'
    }
    if (e.type === 'landmarks') {
      if (e.points.length) handActiveUntil = time + 0.32
      trails.sample(e.points, time)
      return drawHands($('skeleton'), e.points)
    }
    if (e.type === 'error') stopCamera(e.text)
    if (handsBlocked()) return null
    if (e.type === 'collapse' || e.type === 'nova') return trigger(e.type)
    if (time < suppressHandsUntil) return null
    if (e.type === 'birth' && focused) return message('Return to the galaxy to create a star')
    tutorial.observe(e)
    if (e.type === 'swipe') swipe(e.vx, e.vy)
    if (['grab', 'point', 'zoom', 'roll', 'rotate'].includes(e.type)) momentum.set(0, 0)
    if (e.type === 'rotate') rotate(e.dx * 1.13, e.dy * 0.95)
    if (e.type === 'roll') rotate(0, 0, e.angle)
    if (e.type === 'grab') move(e.dx, e.dy)
    if (e.type === 'zoom') zoom(e.ratio ** 1.25, true, e.x, e.y)
    if (e.type === 'point') return point(e.x, e.y, true, e.settled, e.star)
    if (e.type === 'select' && !focused && e.star?.galaxy === galaxy.name) focus(e.star)
    if (e.type === 'birth') birth(e.x, e.y)
  }, handsBlocked)
  function stopCamera(error) {
    hands.stop()
    trails.clear()
    drawHands($('skeleton'), [])
    $('tracking').hidden = true
    $('camera').classList.remove('active')
    $('camera').querySelector('span').textContent = 'Enable camera'
    if (error) message(error)
  }
  $('camera').onclick = async () => {
    if (!$('tracking').hidden) return stopCamera()
    if ($('tutorial').hidden && !document.body.classList.contains('clean')) tutorial.toggle(true)
    $('tracking').hidden = false
    $('camera').classList.add('active')
    $('camera').querySelector('span').textContent = 'Camera on'
    try {
      await hands.start()
    } catch (error) {
      console.warn(error)
      stopCamera('Camera unavailable · Check camera permission or use the controls')
    }
  }
  $('sound').onclick = async () => {
    const on = await audio.toggle()
    $('sound').classList.toggle('active', on)
    $('waves').setAttribute('d', on ? 'M16 8q4 4 0 8m3-11q7 7 0 14' : 'M16 10l5 5m0-5-5 5')
  }
  $('full').onclick = () =>
    document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()
  $('help').onclick = () => $('guide').showModal()
  $('close').onclick = () => $('guide').close()
  $('focus').onclick = () => {
    if (flight) return
    if (focused) return reset(true)
    if (time < hold && hover) return focus(hover)
    if (neighbourhood) return focus(neighbourhood)
    if (galaxy === milkyWay) return travel({ galaxy, star: stars[0] })
    focus(selectedStar())
  }
  $('switch').onclick = () => travel({ galaxy: galaxy === milkyWay ? andromeda : milkyWay })
  $('sun-pin').onclick = () => travel({ galaxy: milkyWay, star: milkyWay.stars[0] })
  $('reset').onclick = () => reset()
  $('system').onclick = exploreSystem
  $('plus').onclick = () => zoom(1.32)
  $('minus').onclick = () => zoom(1 / 1.32)
  $('birth').onclick = () => birth()
  $('nova').onclick = () => trigger('nova')
  $('collapse').onclick = () => trigger('collapse')
  const keys = {
    g: 'system',
    t: 'tips',
    r: 'reset',
    n: 'birth',
    s: 'nova',
    b: 'collapse',
    ' ': 'focus',
    m: 'sound',
    c: 'camera',
    f: 'full',
    h: 'help',
    '?': 'help',
    '=': 'plus',
    '+': 'plus',
    '-': 'minus',
  }
  window.addEventListener('keydown', (e) => {
    if ($('atlas').open || e.defaultPrevented) return
    if ((e.key === '/' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) && !$('guide').open) {
      e.preventDefault()
      search.open()
      return
    }
    if (e.ctrlKey || e.altKey || e.metaKey) return
    if (flight && e.key === 'Escape') return reset()
    const k = e.key.toLowerCase()
    if ($('guide').open) {
      if (k === 'h') $('guide').close()
      return
    }
    if (k === 'p' && !e.repeat) {
      document.body.classList.toggle('clean')
      return
    }
    if (k === 'escape') document.body.classList.remove('clean')
    if (k === 'q' || k === 'e') return rotate(0, 0, k === 'q' ? -0.07 : 0.07)
    if (keys[k]) {
      e.preventDefault()
      if (!e.repeat || ['+', '=', '-'].includes(k)) $(keys[k]).click()
    }
  })
  function label(id, text) {
    if ($(id).textContent !== text) $(id).textContent = text
  }
  function labelTarget(star) {
    const hint =
      star === nucleus
        ? 'Supermassive black hole'
        : star.mode !== 'star'
          ? ''
          : star.planets?.length
            ? star.planets.length + ' planets'
            : star.outcome
              ? star.kind + ' · ' + (star.outcome === 'nova' ? 'Supernova' : 'Black hole')
              : star.kind
    $('target').classList.toggle('locked', pinned)
    $('target').querySelector('span').textContent =
      star.name + (pinned ? ' · Pinch to focus' : hint ? ' · ' + hint : '')
  }
  function stage() {
    if (!focused && scale >= 4) return 'STAR FIELD'
    if (!focused) return galaxy === milkyWay ? 'BARRED SPIRAL GALAXY' : 'SPIRAL GALAXY'
    if (destination) return destination.map ? 'SOLAR SYSTEM · PLANET' : 'EXOPLANET'
    if (focused === milkyWay.stars[0]) return 'SOLAR SYSTEM · G2 V'
    const age = time - focused.start
    if (pending) return pending.mode === 'nova' ? 'SUPERNOVA QUEUED' : 'BLACK HOLE QUEUED'
    if (focused === nucleus) return 'SUPERMASSIVE BLACK HOLE'
    if (focused.mode === 'collapse') {
      if (age < 1.9) return 'UNSTABLE CORE'
      if (age < 3.9) return 'GRAVITATIONAL COLLAPSE'
      if (age < 6.8) return 'ACCRETION DISK FORMING'
      return 'BLACK HOLE'
    }
    if (focused.mode === 'nova') {
      if (age < 0.9) return 'CORE COLLAPSE'
      if (age < 4.5) return 'SUPERNOVA'
      return 'PULSAR WIND NEBULA'
    }
    if (focused.mode === 'birth') return age < 3.3 ? 'STAR FORMATION' : 'IGNITION'
    return focused.kind.toUpperCase()
  }
  const aim = new T.Vector3()
  const location = new T.Vector3()
  function trackTarget() {
    if (!focused) return aim.copy(root.position)
    focused.fx.object.position.copy(focused.point).applyQuaternion(root.quaternion).add(root.position)
    planets.update(focused, time, view, galaxy.unit, destination)
    if (destination) {
      const { planetExit } = levels()
      const blend = T.MathUtils.smoothstep(distance / planetExit, 0.42, 1)
      return planets.position(destination.index, aim).lerp(focused.fx.object.position, blend)
    }
    return aim.copy(focused.fx.object.position)
  }
  function travel({ galaxy: to, star, planet }) {
    const priorField = !flight && !focused && to === galaxy && scale >= 4 && star
      ? { pan: pan.clone(), scale, depthOffset, neighbourhood }
      : null
    momentum.set(0, 0)
    neighbourhood = wheelPivot = hover = drag = pending = null
    depthOffset = 0
    returnProgress = 1
    const crossing = to !== galaxy
    const target = new T.Vector3()
    if (star) target.copy(star.point).applyQuaternion(to.root.quaternion)
    target.add(to.root.position)
    const width = center.distanceTo(target)
    // For close neighbours a local pullback gives the pan visible travel.
    const cruise = crossing
      ? Math.max(base * 1.42, distance * 1.08)
      : !star
        ? Math.max(base * 1.25, distance)
        : Math.max(
            distance * 1.18,
            Math.min(base * 1.1, (width * 3.1) / camera.aspect),
            star === focused ? galaxy.unit * 6 : galaxy.unit * 14,
          )
    flight = {
      priorField,
      to,
      star,
      planet,
      target,
      from: center.clone(),
      start: time,
      distance,
      cruise,
      crossing,
      duration: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0.18 : crossing ? 4.8 : 3.8,
    }
    $('flight').hidden = false
    $('flight').querySelector('span').textContent = 'Flying to ' + (planet?.name ?? star?.name ?? to.name)
    $('flight').querySelector('progress').value = 0
    to.root.visible = true
    rotation.copy(root.quaternion)
    audio.play('zoomOut')
  }
  function arrive(f) {
    // Release the old preview before changing which core is permanent.
    releasePreview()
    focused = destination = null
    galaxy = f.to
    ;({ root, stars, core: nucleus } = galaxy)
    rotation.copy(root.quaternion)
    pan.set(0, 0, 0)
    scale = 1
    orbit.set(0, 0)
    view.set(0, 0)
    $('switch').querySelector('span').textContent = galaxy.name
    $('switch').title = galaxy === milkyWay ? 'Fly to Andromeda' : 'Fly to the Milky Way'
    if (f.star) {
      flight = null
      if (f.priorField) {
        pan.copy(f.priorField.pan)
        scale = f.priorField.scale
        depthOffset = f.priorField.depthOffset
        neighbourhood = f.priorField.neighbourhood
      }
      focus(f.star)
      destination = f.planet
      flight = f
    }
    f.arrived = true
  }
  function fly() {
    const f = flight
    const p = Math.min(1, (time - f.start) / f.duration)
    $('flight').querySelector('progress').value = p
    const out = T.MathUtils.smoothstep(p, 0, 0.29)
    const slide = T.MathUtils.smoothstep(p, 0.24, 0.62)
    const dive = T.MathUtils.smoothstep(p, 0.58, 1)
    if (p >= 0.54 && !f.arrived) arrive(f)
    const target = trackTarget()
    center.lerpVectors(f.from, f.target, slide)
    const goal = focused ? focusDistance() : base
    if (f.arrived) center.lerp(target, T.MathUtils.smoothstep(p, 0.56, 0.79))
    distance = f.distance * (f.cruise / f.distance) ** out * (goal / f.cruise) ** dive
    if (p >= 1) {
      flight = null
      for (const g of galaxies) g.root.visible = g === galaxy
      $('flight').hidden = true
      suppressHandsUntil = time + 0.35
      hold = time + 1.5
    }
  }
  function systemNav() {
    const nav = $('worlds')
    const local = !focused && neighbourhood && scale >= 4
    nav.hidden = !!flight || (!local && !focused?.planets?.length)
    const activeSystem = focused || neighbourhood
    const currentWorld = local ? 'nearby' : destination
    if (nav.hidden || (systemShown === activeSystem && worldShown === currentWorld)) return
    systemShown = activeSystem
    worldShown = currentWorld
    nav.replaceChildren()
    nav.setAttribute('aria-label', local ? 'Nearby catalogue stars' : 'System destinations')
    if (local) {
      const caption = document.createElement('span')
      caption.textContent = 'Nearby'
      nav.append(caption)
      for (const { star, d } of neighbours(galaxy, neighbourhood)) {
        const button = document.createElement('button')
        const ly = Math.sqrt(d) * galaxy.kpcPerUnit * 3261.56
        button.textContent = star.name
        button.title = 'Fly to ' + star.name + ' · ≈ ' + +ly.toPrecision(2) + ' ly from ' + neighbourhood.name
        button.onclick = () => travel({ galaxy, star })
        nav.append(button)
      }
      nav.scrollLeft = 0
      return
    }
    for (const world of [null, ...focused.planets]) {
      const button = document.createElement('button')
      button.textContent = world?.name ?? focused.name
      button.setAttribute('aria-current', String(world === destination || (!world && !destination)))
      button.onclick = () => travel({ galaxy, star: focused, planet: world })
      nav.append(button)
    }
    const current = nav.querySelector('[aria-current=true]')
    nav.scrollLeft = current.offsetLeft - nav.clientWidth / 2 + current.clientWidth / 2
  }
  const turn = new T.Quaternion()
  function frame(ms) {
    const dt = Math.min(0.1, (ms - last) / 1000)
    time += dt
    last = ms
    if (pending && time >= pending.at) {
      focused.mode = pending.mode
      focused.start = time
      audio.play(pending.mode)
      if (focused.index !== undefined) galaxy.extinguish(focused.index)
      markStar(focused)
      pending = null
    }
    if (flight) fly()
    else {
      const steering = time < handActiveUntil || drag || $('atlas').open
      if (momentum.lengthSq() > 0.0001) {
        rotate(momentum.x * dt, momentum.y * dt)
        momentum.multiplyScalar(Math.exp(-dt * (steering && time > spinUntil ? 12 : 2.35)))
      }
      const response = 1 - Math.exp(-dt * (steering ? 21 : 12))
      if (!focused) pan.z = diskDepth() + depthOffset
      turn.copy(root.quaternion).invert()
      root.quaternion.slerp(rotation, response)
      if (!focused && scale > 1 && returnProgress === 1) {
        // Rotate around the point being explored, even far from the disk
        // centre. Apply the same turn to the easing camera and its target.
        turn.premultiply(root.quaternion)
        if (turn.x ** 2 + turn.y ** 2 + turn.z ** 2 > 1e-24) {
          pan.applyQuaternion(turn)
          center.sub(root.position).applyQuaternion(turn).add(root.position)
          depthOffset = pan.z - diskDepth()
        }
      }
      view.lerp(orbit, response)
      const goal = (focused ? focusDistance() : base) / scale
      const ease = 1 - Math.exp(-dt * (focused && distance > 2 * galaxy.unit ? 5.8 : steering ? 16 : 8))
      location.copy(trackTarget()).add(pan)
      if (returnProgress < 1) {
        returnProgress = Math.min(1, returnProgress + dt / 1.25)
        const ratio = T.MathUtils.smoothstep(returnProgress, 0, 1)
        center.lerpVectors(leaving, location, ratio)
        distance = T.MathUtils.lerp(distance, goal, ratio * dt * 8)
      } else {
        distance = T.MathUtils.lerp(distance, goal, ease)
        center.lerp(location, ease)
      }
    }
    camera.zoom = lens(distance, base)
    uniforms.resolution.value = canvas.height * 1.866 * camera.zoom
    camera.near = Math.min(0.015, distance * 0.01)
    camera.updateProjectionMatrix()
    camera.position.copy(center)
    camera.position.z += distance * camera.zoom
    camera.updateMatrixWorld()
    sky.position.copy(camera.position)
    sky.scale.set(1, 1, camera.zoom)
    const localDistance = distance * Math.min(1, camera.aspect) / galaxy.unit
    const close = focused && localDistance < 10
    for (const g of galaxies) if (g.root.visible) g.setDetail(base / distance)
    uniforms.fade.value = focused ? T.MathUtils.lerp(0.09, 1, T.MathUtils.smoothstep(localDistance, 2, 10)) : 1
    planets.object.visible = !!focused?.planets?.length && close
    uniforms.time.value = time
    for (const s of active) {
      const { object, update } = s.fx
      if (s.mode === 'birth') {
        if (time >= s.start && !s.played) {
          if (s === focused) audio.play('birth')
          s.played = true
        }
        if (time - s.start > 4.8) s.mode = 'star'
      }
      const owner = s.galaxy === MW ? milkyWay : andromeda
      object.position.copy(s.point).applyQuaternion(owner.root.quaternion).add(owner.root.position)
      const system = s.planets?.length && s.mode === 'star'
      const pulsation =
        s.period && s.mode === 'star' ? 1 + 0.052 * Math.sin((time * 2 * Math.PI * 4) / s.period) : 1
      const radius = (system ? (s === milkyWay.stars[0] ? 0.038 : 0.05) : 0.14) * owner.unit * pulsation
      const reveal = closeUpScale(s === focused, distance, camera.aspect, owner.unit)
      object.visible = reveal > 0
      if (object.visible) {
        object.scale.setScalar(radius * reveal)
        update({ time, age: time - s.start, mode: s.mode, color: s.color, view })
      }
      if (s.marker) {
        const p = position.copy(object.position).project(camera)
        s.marker.hidden =
          owner !== galaxy ||
          !!flight ||
          !!focused ||
          returnProgress < 0.86 ||
          p.z < 0 ||
          p.z >= 1 ||
          Math.abs(p.x) > 0.97 ||
          Math.abs(p.y) > 0.95
        if (!s.marker.hidden) place(s.marker, p)
      }
    }
    systemNav()
    const pin = $('sun-pin')
    pin.hidden = galaxy !== milkyWay || !!focused || !!flight || returnProgress < 1
    if (!pin.hidden) {
      const sun = projected(stars[0])
      pin.hidden = Math.abs(sun.x) > 0.88 || Math.abs(sun.y) > 0.76 || sun.z > 1 || sun.z < 0
      if (!pin.hidden) place(pin, sun)
    }
    $('remnants').hidden = !!focused || !!flight
    $('target').hidden = !hover || time > hold
    if (!$('target').hidden) {
      const p = projected(hover)
      place($('target'), p)
      $('target').classList.toggle('left', p.x > 0.35)
      labelTarget(hover)
    }
    label('kind', stage())
    const name = destination?.name ?? focused?.name ?? (scale >= 4 && neighbourhood ? neighbourhood.name : galaxy.name)
    label('name', name)
    $('name').classList.toggle('designation', name.length > 14)
    let details = ''
    if (focused === nucleus) details = (galaxy === milkyWay ? '≈ 4 million M☉' : '≈ 140 million M☉') + '  ·  Illustration'
    else if (destination) {
      details = [
        focused.name,
        destination.au ? +destination.au.toPrecision(4) + ' AU' : '',
        destination.days ? +destination.days.toPrecision(5) + ' days' : '',
      ]
        .filter(Boolean)
        .join('  ·  ')
    } else if (focused?.mode === 'star') {
      const info = [focused.source]
      if (focused.pc) info.push(+(focused.pc * 3.26156).toPrecision(4) + ' ly')
      if (focused.period) info.push('Period ' + focused.period.toFixed(2) + ' days')
      if (focused.temperature) info.push(Math.round(focused.temperature).toLocaleString('en') + ' K')
      if (focused.planets?.length)
        info.push(focused.planets.length + (focused.planets.length === 1 ? ' planet' : ' planets'))
      details = info.join('  ·  ')
    } else if (focused?.marker) details = 'Simulation'
    else if (!focused && scale >= 4) {
      const width = distance * 2 * Math.tan(camera.fov * Math.PI / 360) * camera.aspect * galaxy.kpcPerUnit * 3261.56
      details = galaxy.name + '  ·  ≈ ' + Number(width.toPrecision(3)).toLocaleString('en') + ' ly across'
    } else if (!focused)
      details =
        catalogueCounts.get(galaxy).toLocaleString('en') +
        ' catalogued stars  ·  ' +
        (galaxy === milkyWay ? 'Reconstructed disk' : 'Estimated disk depth')
    $('details').hidden = !details
    label('details', details)
    const magnification = scale >= 1000 ? (scale / 1000).toFixed(1) + 'k' : scale.toFixed(scale < 0.5 ? 2 : 1)
    label('level', flight ? '···' : magnification + '×')
    const focusLabel = $('focus').querySelector('span')
    const title = destination
      ? 'Star view'
      : focused
        ? returnScale >= 4 ? 'Star field' : 'Galaxy view'
        : galaxy === milkyWay && !neighbourhood
          ? 'Solar System'
          : 'Focus star'
    if (focusLabel.textContent !== title) focusLabel.textContent = title
    const animating =
      !!flight ||
      !!pending ||
      focused?.mode === 'birth' ||
      (focused?.mode === 'collapse' && time - focused.start < 6.9) ||
      (focused?.mode === 'nova' && time - focused.start < 4.5)
    tutorial.update(ms, focused?.mode ?? 'galaxy', animating, focused?.outcome)
    trails.render(time, animating || $('guide').open || document.body.classList.contains('clean'))
    renderer.render(scene, camera)
  }
  function place(element, p) {
    element.style.left = 50 + p.x * 50 + '%'
    element.style.top = 50 - p.y * 50 + '%'
  }
  renderer.setAnimationLoop(frame)
}

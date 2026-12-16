import changelog from './CHANGELOG.md?raw'
import { handControls } from './targeting.js'
import { pinchOffset, touchControls } from './touch.js'
import * as T from 'three'
import { buildCatalogue, MW } from './catalog.js'
import { createSearch } from './destinations.js'
import { objectFact, starLabel, starType } from './classification.js'
import { available, canTransform, createSession, experimentNote } from './session.js'
import { formationAt, maturity } from './formation.js'
import {
  canGrow, canPass, diskReady, flashDelay, increaseMass, outcome, scenario, sendOnPass, shellRadius,
} from './stellar-events.js'
import { closeUpScale, homeOrientation, lens, overviewSpin } from './morphology.js'
import { magnification, neighbours, overviewWeight, zoomStep, zoomLevels, zoomLeg } from './navigation.js'
import { createGalaxy } from './galaxy.js'
import { createAudio } from './audio.js'
import { createProgress } from './progress.js'
import { setupPreferences } from './preferences.js'
import { createHands, drawHands } from './hands.js'
import { createPlanets } from './planets.js'
import { createInspector } from './inspector.js'
import { createEncounterView } from './encounter-view.js'
import { resolveSystem } from './systems.js'
import { advanceOrbits, openOrbits } from './accretion.js'
import { createStar } from './star.js'
import { createCollection } from './featured.js'
import { createCompanions } from './companions.js'
import { createTutorial } from './tutorial.js'
import { createTrails } from './trails.js'
import { setupFeedback } from './feedback/dialog.js'

const $ = (id) => document.getElementById(id)
setupFeedback()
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
  const uniforms = { resolution: { value: 1 }, fade: { value: 1 }, viewport: { value: new T.Vector2() }, detail: { value: 0 } }
  const galaxies = buildCatalogue(...data).map((catalogue) => createGalaxy(renderer, catalogue, uniforms))
  const [andromeda, milkyWay] = galaxies
  let galaxy = andromeda
  let { root, stars, core: nucleus } = galaxy
  const catalogueCounts = new Map(galaxies.map((g) => [g, g.stars.length - 1]))
  const sky = andromeda.sky
  milkyWay.root.position.x = 210
  milkyWay.root.visible = false
  let destination, flight, systemShown, worldShown
  const options = new URLSearchParams(window.location.search)
  const session = createSession(options.get('seed') || undefined)
  const search = createSearch(galaxies, travel, cancelEvent, () => time)
  const showTour = createCollection(milkyWay, travel, cancelEvent)
  const audio = createAudio()
  const tutorial = createTutorial()
  const trails = createTrails($('trails'))
  const generated = options.get('systems') !== 'off'
  const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)')
  const spinControls = $('galaxy-spin')
  const spinButton = $('spin')
  let spinEnabled
  let spinSpeed = 1
  function setSpin(enabled) {
    spinEnabled = enabled
    spinButton.title = enabled ? 'Pause galaxy spin' : 'Resume galaxy spin'
    spinButton.setAttribute('aria-label', spinButton.title)
    spinControls.classList.toggle('paused', !enabled)
    $('spin-icon').setAttribute('d', enabled ? 'M10 9v6m4-6v6' : 'M10 9v6l5-3Z')
  }
  spinButton.onclick = () => setSpin(!spinEnabled)
  $('spin-rate').onclick = () => {
    spinSpeed = spinSpeed === 2 ? .5 : spinSpeed * 2
    const speed = spinSpeed === .5 ? '½×' : spinSpeed + '×'
    $('spin-rate').textContent = speed
    $('spin-rate').setAttribute('aria-label', 'Galaxy spin speed ' + speed)
  }
  setSpin(!motionPreference.matches)
  motionPreference.addEventListener('change', e => setSpin(!e.matches))
  const planets = createPlanets(options.get('effects') !== 'low', motionPreference.matches)
  const inspect = createInspector()
  const encounterView = createEncounterView(renderer, $('impact-view'))
  let system, companions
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
  let idleSeconds = 0,
    handActiveUntil = 0,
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
    pivot,
    depthOffset = 0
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
    renderer.getDrawingBufferSize(uniforms.viewport.value)
  }
  resize()
  window.addEventListener('resize', resize)

  const active = new Set()
  const markers = new Set()
  for (const g of galaxies) {
    g.core.fx = createStar()
    scene.add(g.core.fx.object)
    active.add(g.core)
  }
  // All stars share one program. Start compiling it as soon as a visit
  // begins, while the camera is still far from the destination.
  let starPrepared = false
  function prepareStar() {
    if (starPrepared) return
    starPrepared = true
    renderer.compileAsync(nucleus.fx.object, camera, scene)
  }
  function projected(star) {
    return position.copy(star.point).applyQuaternion(root.quaternion).add(root.position).project(camera)
  }
  const fresh = (s) => s.mode === 'star'
  function closest(x = 0.5, y = 0.5, accept = () => true, preferred, slack = 44) {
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
    return score > slack ? undefined : best
  }
  function clearTarget() {
    hover = pivot = null
    pinned = false
  }
  const selectable = world => available(focused, world, time)
  function pick(x, y, slack) {
    if (destination || flight) return
    if (focused) {
      const hit = planets.pick(focused, system.worlds, camera, x, y, slack)
      return hit && selectable(hit) ? hit : null
    }
    return closest(x, y, undefined, time < hold ? hover : null, slack)
  }
  function point(x, y, hand, settled = false, locked) {
    if (destination || flight) return null
    if (!hand && pinned && time < hold) return
    if (locked && (focused ? !system.worlds.includes(locked) || !selectable(locked) : locked.galaxy !== galaxy.name)) return null
    const next = locked || pick(x, y, hand ? 30 : 14)
    if (next && hover !== next && time > hold) audio.play('hover')
    if (next !== pivot && (settled || !hand)) pivot = null
    hover = next
    pinned = settled && !!next
    hold = time + (pinned ? 1.5 : hand ? 0.42 : 1.2)
    return next ?? null
  }
  function select(target) {
    if (!target || flight || destination) return
    cancelEvent()
    if (!focused && target.galaxy === galaxy.name) travel({ galaxy, star: target })
    else if (focused && system.worlds.includes(target) && selectable(target)) {
      clearTarget()
      momentum.set(0, 0)
      pan.set(0, 0, 0)
      destination = target
      scale = 1
      audio.play('focus')
    }
  }
  function selectedStar(accept = fresh) {
    if (time < hold && hover && accept(hover)) return hover
    return closest(0.5, 0.5, accept) ?? stars.find(accept)
  }
  function exploreSystem() {
    const hosts = milkyWay.stars.filter((s) => s.planets?.length)
    const index = hosts.indexOf(flight?.star ?? focused)
    travel({ galaxy: milkyWay, star: hosts[(index + 1) % hosts.length] })
  }
  // Reuse one close-up across all visits. Only the two cores are permanent.
  let preview
  function releasePreview() {
    planets.release()
    system = systemShown = worldShown = null
    $('worlds-cards').replaceChildren()
    if (!focused || focused === nucleus) return
    preview = focused.fx
    preview.object.visible = false
    active.delete(focused)
    focused.fx = null
  }
  function visitSystem(star, resolved) {
    if ((star.feature?.binary || star.feature?.disk) && !companions) {
      companions = createCompanions()
      scene.add(companions.object)
      renderer.compileAsync(companions.object, camera, scene)
    }
    system = openOrbits(star, resolved ?? resolveSystem(star, generated), time)
    systemShown = null
    if (system.simulated) search.discover(star, system.worlds)
  }
  function focus(star, continuous = false, resolved) {
    if (!star || flight) return
    prepareStar()
    $('notice').style.opacity = 0
    cancelEvent()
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
    visitSystem(star, resolved)
    orbit.set(0, 0)
    view.copy(orbit)
    returnProgress = 1
    pan.set(0, 0, 0)
    scale = 1
    clearTarget()
    suppressHandsUntil = continuous ? time : time + 0.95
    audio.play('focus')
  }
  function reset(restore = false) {
    idleSeconds = 0
    cancelEvent()
    clearTarget()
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
    if (focused && returnProgress === 1 && !motionPreference.matches) {
      const back = { pan: restore ? returnPan.clone() : new T.Vector3(), scale: restore ? returnScale : 1, restore }
      return travel({ galaxy, back })
    }
    destination = null
    momentum.set(0, 0)
    if (focused) {
      leaving.copy(center)
      returnProgress = 0
      suppressHandsUntil = time + 0.7
    }
    releasePreview()
    focused = hover = null
    if (!restore) {
      pivot = null
      depthOffset = 0
      neighbourhood = null
    }
    if (restore) {
      pan.copy(returnPan)
      scale = returnScale
      depthOffset = pan.z - diskDepth()
    } else {
      pan.set(0, 0, 0)
      rotation.copy(galaxy.home)
      sky.rotation.z = 0
      scale = 1
    }
    audio.play('reset')
  }
  function markStar(star) {
    star.marker?.remove()
    const button = document.createElement('button')
    const icon = star.mode === 'star' ? 'birth' : star.mode
    button.className = 'marker ' + icon
    button.append($(icon).querySelector('svg').cloneNode(true))
    button.title = starType(star) + ' · ' + star.name
    button.setAttribute('aria-label', button.title)
    button.onclick = () => travel({ galaxy, star })
    button.hidden = true
    $('remnants').append(button)
    star.marker = button
    markers.add(star)
  }
  function birth(x = 0.64, y = 0.42) {
    if (flight || session.pending || focused?.mode === 'birth') return
    const anchor = closest(x, y)
    const star = session.beginBirth(galaxy.name, time)
    const phase = (markers.size + 1) * 2.4
    star.point = (anchor?.point.clone() ?? new T.Vector3()).add(
      new T.Vector3(3 * Math.cos(phase), 3 * Math.sin(phase), 1.5).multiplyScalar(galaxy.unit),
    )
    star.color = new T.Color(star.appearance.tint)
    stars.push(star)
    search.refresh(star)
    focus(star)
    if (motionPreference.matches) {
      center.copy(star.point).applyQuaternion(root.quaternion).add(root.position)
      distance = focusDistance()
    }
    markStar(star)
  }
  const confirmDialog = $('confirm-event')
  let confirmTimer
  function cancelEvent() {
    clearTimeout(confirmTimer)
    session.cancel()
    if (confirmDialog.open) confirmDialog.close()
  }
  function trigger(mode) {
    if (flight || session.request || session.pending) return
    if (!focused) return message('Focus a star or planet first')
    if (focused.feature) return message('Choose a star outside Featured for stellar experiments')
    if (!canTransform(focused)) return message(focused.mode === 'birth'
      ? 'Wait for the star to finish forming' : 'Choose a star instead of a remnant or galaxy core')
    if (!session.preview(focused, mode, performance.now())) return
    stopMotion()
    const action = mode === 'nova' ? 'Supernova' : 'Black hole'
    label('event-title', action + ' · ' + focused.name)
    const pose = mode === 'nova' ? 'hold one V sign for a second' : 'make a fist, open and close again within 3 seconds'
    const host = destination ? (destination.simulated ? 'Simulated planet ' : '') + destination.name + ' orbits this star. ' : ''
    const model = scenario(focused, system, mode)
    const result = mode === 'collapse'
      ? 'Same mass, no kick. Orbits stay intact.'
      : 'A flash heats planets. The shell can eject or destroy them.'
    label('event-description', host + experimentNote(focused) + ' ' + result + ' ' + massLabel(model))
    label('event-instructions', 'Within five seconds, press Confirm or ' + pose + '. Reload to undo.')
    confirmDialog.showModal()
    confirmTimer = setTimeout(cancelEvent, 5000)
  }
  function confirmEvent(mode) {
    clearTimeout(confirmTimer)
    confirmDialog.close()
    if (!session.confirm(focused, mode, performance.now(), time)) return
    tutorial.observe({ type: mode })
    destination = null
    clearTarget()
    scale = 1
    pan.set(0, 0, 0)
  }
  $('run-event').onclick = () => confirmEvent(session.request?.mode)
  $('cancel-event').onclick = confirmDialog.oncancel = cancelEvent

  function massLabel(model) {
    const mass = (value) => Number(value.toPrecision(3)) + ' M☉'
    return (model.assumed ? 'Assumed ' : '') + mass(model.mass) + ' → ' + mass(model.remnant)
  }
  const experiment = $('experiment')
  function openExperiment(pass) {
    if (!focused?.event || flight) return
    stopMotion()
    const event = focused.event
    const nova = event.mode === 'nova'
    label('experiment-title', focused.name + ' · ' + starType(focused))
    const energy = (joules) => {
      const [value, power] = joules.toExponential(1).split('e+')
      return Number(value) + ' × 10' + power.replace(/\d/g, (n) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[n]) + ' J'
    }
    const description = nova
      ? (event.massive ? 'Illustrative pulsar. ' : 'Hypothetical explosion with a generic remnant. ') +
        'Symmetric mass loss at shell passage, no kick. ' +
        energy(event.radiation) +
        ' of light and ' +
        energy(event.kinetic) +
        ' in ejecta at ≈ ' +
        Math.round(event.speed / 1000).toLocaleString('en') +
        ' km/s. We assume planets absorb 1–5% of the energy that strikes them. Missing data limit the estimate.'
      : 'The black hole starts at the star’s mass. Double mass adds gravity without a kick. ' +
        'Planets with known orbits follow new paths. Close passes slow near the black hole. ' +
        'The disk, tidal streams and core survival are illustrations.'
    label('model', massLabel(event) + '  ·  ' + description)
    $('encounter').hidden = !pass || !canPass(event, destination, time)
    if (!$('encounter').hidden) label('pass-title', 'Send ' + destination.name + ' on a close pass')
    $('outcomes').replaceChildren()
    for (const record of event.worlds) {
      const row = document.createElement('div')
      const name = document.createElement('span')
      name.textContent = record.name
      row.append(name, document.createElement('span'))
      $('outcomes').append(row)
    }
    label(
      'pass-help',
      !nova && event.worlds.length && !pass
        ? 'After the disk forms, select a planet and choose Close pass. The model needs a known orbit, mass and radius.'
        : '',
    )
    updateOutcomes()
    experiment.showModal()
  }
  function updateOutcomes() {
    focused.event.worlds.forEach((record, i) => {
      const cell = $('outcomes').children[i].lastChild
      const state = outcome(record, time)
      if (cell.textContent !== state) cell.textContent = state
    })
  }
  function launchPass(ratio) {
    experiment.close()
    if (!sendOnPass(focused.event, destination, time, ratio))
      return message('Close pass unavailable for this orbit')
    search.changed(focused.event)
    const framing = clamp(2.65 / destination.orbit, 1, 1.65)
    reset(true)
    if (!motionPreference.matches) scale = framing
  }
  $('done').onclick = () => experiment.close()
  $('pass').onclick = () => openExperiment(true)
  $('results-button').onclick = () => openExperiment(false)
  $('grow').onclick = () => {
    if (flight || !focused?.event || !increaseMass(focused.event, system.worlds, time)) return
    clearTarget()
    search.changed(focused.event)
    message('Black hole · ' + Number(focused.event.remnant.toPrecision(3)) + ' M☉')
  }
  $('graze').onclick = () => launchPass(0.92)
  $('deep').onclick = () => launchPass(0.45)
  $('skip').onclick = () => {
    if (!flight) session.skipBirth(focused, time)
  }

  // Taper the tilted disk correction near grazing angles.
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
    focused = destination = hover = pivot = null
    pinned = false
    momentum.set(0, 0)
    returnProgress = 1
  }
  function zoom(ratio, hand = false, x = 0.5, y = 0.5, pinch) {
    if (flight || session.request) return
    idleSeconds = 0
    if (session.pending) cancelEvent()
    const before = scale
    const inward = ratio > 1
    const viewName = destination ? 'planet' : focused ? 'system' : 'map'
    const previousDistance = (focused ? focusDistance() : base) / scale
    if (inward && !destination && !pivot) {
      // A hand lock survives the switch from pointing to a two-handed pinch.
      // Otherwise pick at the stroke origin. Never substitute a distant star.
      const locked = pinned && time < hold && hover
      const candidate = locked || pick(x, y, hand ? 30 : pinch ? 24 : 14)
      pivot = candidate || (!pinch && !focused && neighbourhood) || null
      if (pivot && !focused) neighbourhood = null
    }
    const world = destination || (focused && inward && pivot)
    const limits = zoomLevels(base, galaxy.unit, camera.aspect, world)
    const next = zoomStep(limits, base, previousDistance, ratio, viewName, !!pivot, focused?.mode === 'nova' ? 7 : 2.6)
    if (pinch && next.view === viewName) {
      scale = next.scale
      const after = (focused ? focusDistance() : base) / scale
      const limit = focused ? .28 * .536 * after : 80
      const z = diskDepth() + depthOffset
      let oldDepth = previousDistance, newDepth = after, newZ = z
      if (!focused && pivot) {
        const target = position.copy(pivot.point).applyQuaternion(root.quaternion)
        if (inward) newZ = T.MathUtils.lerp(z, target.z, 1 - before / scale)
        oldDepth += (z - target.z) / lens(previousDistance, base)
        newDepth += (newZ - target.z) / lens(after, base)
      }
      const shift = pinchOffset({ x, y }, pinch, oldDepth, newDepth, camera.aspect)
      pan.x = clamp(pan.x + shift.x, -limit, limit)
      pan.y = clamp(pan.y + shift.y, -limit, limit)
      if (!focused) {
        neighbourhood = null
        depthOffset = newZ - diskDepth()
      }
    } else if (focused) {
      pan.multiplyScalar(Math.min(1, 1 / ratio))
      if (next.view === 'map') leaveCloseUp()
      else if (next.view === 'planet' && !destination) {
        destination = world
        clearTarget()
      } else if (next.view === 'system' && destination) {
        pivot = destination
        destination = null
      }
      scale = next.scale
    } else if (next.view === 'system') {
      focus(pivot, true)
      scale = next.scale
    } else {
      scale = next.scale
      if (!pivot && inward && scale === limits.mapLimit) message('Point at a star to keep zooming')
      zoomMap(before, x, y)
    }
    if (pivot && inward) {
      hover = pivot
      hold = time + 1.5
    }
    if (Math.abs(1 - ratio) > 0.035) audio.play(inward ? 'zoomIn' : 'zoomOut')
  }
  function zoomMap(before, x, y) {
    if (pivot && scale < before) {
      neighbourhood = pivot
      pivot = null
    }
    if (neighbourhood) {
      // Reverse through the same field until the user pans elsewhere.
      const weight = overviewWeight(scale) / Math.max(Number.EPSILON, overviewWeight(before))
      pan.multiplyScalar(weight)
      depthOffset *= weight
      if (scale <= 1) neighbourhood = null
    } else if (pivot && scale > before) {
      // Follow the actual depth of stars far above or below the disk.
      const p = position.copy(pivot.point).applyQuaternion(root.quaternion)
      const z = diskDepth() + depthOffset
      const depth = (d, z) => d + (z - p.z) / lens(d, base)
      const start = depth(base / before, z)
      const fraction = 1 - before / scale
      const nextZ = T.MathUtils.lerp(z, p.z, fraction)
      if (start > 0) {
        const centering = T.MathUtils.smoothstep(scale / levels().mapLimit, 0.24, 1)
        const shift = 1 - (1 - centering) * depth(base / scale, nextZ) / start
        pan.x = clamp(T.MathUtils.lerp(pan.x, p.x, shift), -70, 70)
        pan.y = clamp(T.MathUtils.lerp(pan.y, p.y, shift), -70, 70)
      }
      depthOffset = nextZ - diskDepth()
    } else {
      pivot = null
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
  }
  function move(dx, dy) {
    if (flight) return
    if (session.pending) cancelEvent()
    clearTarget()
    if (!focused) neighbourhood = null
    const unit = ((focused ? focusDistance() : base) / scale) * 0.536
    const limit = focused ? unit * 0.28 : 80
    pan.x = clamp(pan.x - dx * unit * camera.aspect, -limit, limit)
    pan.y = clamp(pan.y + dy * unit, -limit, limit)
  }
  function rotate(dx, dy, roll = 0) {
    if (flight) return
    idleSeconds = 0
    if (session.pending) cancelEvent()
    clearTarget()
    if (focused) {
      orbit.x += dx * 4 + roll
      orbit.y = clamp(orbit.y + dy * 4, -1.2, 1.2)
      return
    }
    rotation.premultiply(new T.Quaternion().setFromEuler(new T.Euler(dy * 4, dx * 4, -roll))).normalize()
  }
  function swipe(vx, vy) {
    const speed = Math.hypot(vx, vy)
    if (!speed) return
    momentum.set(vx, vy).multiplyScalar((Math.min(1.85, speed) * 0.74) / speed)
    spinUntil = time + 0.34
    audio.play('swipe')
  }
  function tap(x, y, slack) {
    if (destination) return
    const picked = pick(x / innerWidth, y / innerHeight, slack)
    if (picked) select(picked)
    else if (!focused) message('No catalogue star here · Try Search')
  }
  const touch = touchControls({
    tap: (x, y) => tap(x, y, 26),
    rotate: (dx, dy) => rotate(dx / innerWidth, dy / innerHeight),
    pinch: (ratio, from, to) => zoom(ratio, false, from.x / innerWidth, from.y / innerHeight,
      { x: to.x / innerWidth, y: to.y / innerHeight }),
  })
  // Pointer events handle taps and drags on the canvas. Suppress native
  // flings and synthetic clicks here only, leaving buttons and lists alone.
  canvas.addEventListener('touchstart', e => e.preventDefault(), { passive: false })
  canvas.oncontextmenu = (e) => e.preventDefault()
  canvas.onpointerdown = (e) => {
    if (flight) return
    momentum.set(0, 0)
    canvas.setPointerCapture(e.pointerId)
    if (e.pointerType === 'touch') {
      clearTarget()
      return touch.down(e.pointerId, e.clientX, e.clientY)
    }
    drag = { x: e.clientX, y: e.clientY, button: e.button, travel: 0, t: e.timeStamp, vx: 0, vy: 0 }
    hover = null
  }
  canvas.onpointermove = (e) => {
    if (e.pointerType === 'touch') return touch.move(e.pointerId, e.clientX, e.clientY)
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
    if (e.pointerType === 'touch') {
      touch.up(e.pointerId, e.clientX, e.clientY)
      if (!touch.active) clearTarget()
      return
    }
    if (drag?.travel < 5 && !drag.button) tap(e.clientX, e.clientY, 12)
    if (drag && drag.travel > 76 && e.timeStamp - drag.t < 75 && Math.hypot(drag.vx, drag.vy) > 0.92)
      swipe(drag.vx * 0.66, drag.vy * 0.66)
    drag = null
  }
  canvas.onpointercancel = canvas.onlostpointercapture = (e) => {
    if (e.pointerType === 'touch') touch.up(e.pointerId, 0, 0, true)
    else drag = null
  }
  canvas.onwheel = (e) => {
    e.preventDefault()
    zoom(
      Math.exp(-clamp(e.deltaY, -120, 120) * 0.0025),
      false,
      e.clientX / innerWidth,
      e.clientY / innerHeight,
    )
  }

  function handsBlocked() {
    if (flight) return 'Travelling'
    if (session.pending) return session.pending.mode === 'nova' ? 'Supernova queued' : 'Black hole queued'
    if (focused?.mode === 'collapse' && time - focused.start < 7) return 'Black hole forming'
    if (focused?.mode === 'nova' && time - focused.start < 5) return 'Supernova in progress'
    return ''
  }
  function gestureStar() {
    if (time < suppressHandsUntil || $('atlas').open || $('collection').open || $('guide').open || experiment.open || $('preferences').open || $('feedback').open) return null
    return canTransform(focused) ? focused : null
  }
  const controls = handControls($('hand-cursor'))
  function stopMotion() {
    momentum.set(0, 0)
    rotation.copy(root.quaternion)
    orbit.copy(view)
    clearTarget()
  }
  window.addEventListener('blur', () => {
    touch.clear()
    drag = null
    controls.clear()
    cancelEvent()
    stopMotion()
  })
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
    if (e.type === 'collapse' || e.type === 'nova') {
      if (!session.request) {
        if (!gestureStar() || !session.preview(focused, e.type, performance.now())) return
        stopMotion()
      }
      return confirmEvent(e.type)
    }
    if (session.request) {
      if (['rotate', 'grab', 'swipe', 'zoom', 'roll'].includes(e.type)) cancelEvent()
      return null
    }
    if ($('atlas').open || $('collection').open || $('guide').open || experiment.open || $('preferences').open || $('feedback').open) return null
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
    if (e.type === 'select') select(e.star)
    if (e.type === 'birth') birth(e.x, e.y)
  }, handsBlocked, {
    ...controls,
    eventStar: gestureStar,
    request: () => session.request,
    cancel: () => { if (session.request) cancelEvent() },
    stop: stopMotion,
  })
  function stopCamera(error) {
    controls.clear()
    cancelEvent()
    stopMotion()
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
  const progress = createProgress(galaxies)
  const renderPlace = setupPreferences(audio, progress, travel, message)
  let visitedStar, visitedPlanet
  function recordVisit() {
    if (flight || (focused === visitedStar && destination === visitedPlanet)) return
    visitedStar = focused
    visitedPlanet = destination
    progress.visit(galaxy, focused, destination)
    if ($('preferences').open) renderPlace()
  }
  $('full').onclick = () =>
    (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen())
      .catch(() => message('Click Fullscreen or press F to enter fullscreen'))
  // The deployed guide and GitHub share the same release notes.
  for (const section of changelog.split(/^## /m).slice(1)) {
    const [title, ...lines] = section.trim().split(/\r?\n/)
    const heading = document.createElement('h3')
    heading.textContent = title
    const list = document.createElement('ul')
    for (const line of lines.filter(line => line.startsWith('- '))) {
      const item = document.createElement('li')
      item.textContent = line.slice(2)
      list.append(item)
    }
    $('changes').append(heading, list)
  }
  $('changes-toggle').onclick = () => {
    $('changes').hidden = !$('changes').hidden
    $('changes-toggle').setAttribute('aria-expanded', String(!$('changes').hidden))
  }
  $('help').onclick = () => $('guide').showModal()
  $('close').onclick = () => $('guide').close()
  $('focus').onclick = () => {
    if (flight) return
    if (focused) return reset(!!destination || returnScale === 1)
    if (time < hold && hover) return travel({ galaxy, star: hover })
    if (neighbourhood) return travel({ galaxy, star: neighbourhood })
    if (galaxy === milkyWay) return travel({ galaxy, star: stars[0] })
    travel({ galaxy, star: selectedStar() })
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
    m: 'mute',
    c: 'camera',
    f: 'full',
    h: 'help',
    '?': 'help',
    '=': 'plus',
    '+': 'plus',
    '-': 'minus',
  }
  window.addEventListener('keydown', (e) => {
    if (session.request || $('atlas').open || $('collection').open || experiment.open || $('feedback').open || e.defaultPrevented) return
    if ($('preferences').open) {
      if (e.key.toLowerCase() === 'm' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) $('mute').click()
      return
    }
    if (session.pending && e.key === 'Escape') return cancelEvent()
    if (!$('player').hidden && e.key === 'Escape' && !$('guide').open) {
      $('sound').click()
      $('sound').focus()
      return
    }
    if (e.target.closest?.('#player, #sound, #inspector, .spin, #focus, #featured, #tour, #worlds button, .support-controls') && e.key === ' ') return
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
      if (k === ' ' && focused && !flight && !e.repeat)
        return hover && time < hold ? select(hover) : reset(true)
      if (!e.repeat || ['+', '=', '-'].includes(k)) $(keys[k]).click()
    }
  })
  function label(id, text) {
    if ($(id).textContent !== text) $(id).textContent = text
  }
  function labelTarget(star) {
    const hint = focused ? (star.simulated ? 'Simulated planet' : 'Planet') : starLabel(star)
    $('target').classList.toggle('locked', pinned)
    $('target').querySelector('span').textContent =
      star.name + (pinned ? (star.simulated ? ' · Simulated' : '') + ' · Pinch to focus' : ' · ' + hint)
  }
  function worldLabel(world) {
    return world.simulated ? 'SIMULATED PLANET' : world.map ? 'SOLAR SYSTEM · PLANET' : 'EXOPLANET'
  }
  function stage() {
    if (!focused && scale >= 4) return 'STAR FIELD'
    if (!focused) return galaxy === milkyWay ? 'BARRED SPIRAL GALAXY' : 'SPIRAL GALAXY'
    if (destination) return worldLabel(destination)
    const age = time - focused.start
    if (session.pending) return session.pending.mode === 'nova' ? 'SUPERNOVA QUEUED' : 'BLACK HOLE QUEUED'
    if (focused === nucleus) return 'SUPERMASSIVE BLACK HOLE'
    if (focused.mode === 'collapse') {
      if (age < 1.9) return 'UNSTABLE CORE'
      if (age < 3.9) return 'GRAVITATIONAL COLLAPSE'
      if (age < diskReady) return 'ACCRETION DISK FORMING'
      return 'BLACK HOLE'
    }
    if (focused.mode === 'nova') {
      if (age < flashDelay) return 'CORE COLLAPSE'
      if (age < 4.5 || focused.event.worlds.some(record => time < record.hit)) return 'SUPERNOVA'
      return 'SUPERNOVA REMNANT'
    }
    if (focused.mode === 'birth') return formationAt(age).label.toUpperCase() + ' · TIME-LAPSE'
    if (system.nursery) return starLabel(focused).toUpperCase()
    return starLabel(focused).toUpperCase() + (system.simulated ? ' · SIMULATED SYSTEM' : '')
  }
  const aim = new T.Vector3()
  const barycentre = new T.Vector3()
  const alphaPrimary = new T.Color('#ffdc98')
  const reflex = new T.Vector3()
  let planetsPrepared = false
  const location = new T.Vector3()
  function trackTarget() {
    if (!focused) return aim.copy(root.position)
    barycentre.copy(focused.point).applyQuaternion(root.quaternion).add(root.position)
    focused.fx.object.position.copy(barycentre)
    if (!focused.event) advanceOrbits(system, time)
    const reveal = closeUpScale(true, distance, camera.aspect, galaxy.unit)
    planets.update(focused, system.worlds, time, view, galaxy.unit,
      distance < levels().planetExit * 0.55 ? destination : null, reveal)
    if (!planetsPrepared && system.worlds.length) {
      planetsPrepared = true
      // The first update fills the mesh pool before the planets come into view.
      renderer.compileAsync(planets.object, camera, scene)
    }
    const dynamics = system.nursery ?? system.dynamics
    if (!focused.event && dynamics?.reflex) {
      reflex.fromArray(dynamics.reflex).applyQuaternion(planets.object.quaternion)
      const offset = reflex.length() / (0.00465047 * (focused.solarRadii || system.host?.solarRadii || 1))
      reflex.setLength(0.063 * galaxy.unit * offset / (1 + offset))
      planets.object.position.add(reflex)
      focused.fx.object.position.copy(planets.object.position)
    }
    if (destination) {
      const { planetExit } = levels()
      const blend = T.MathUtils.smoothstep(distance / planetExit, 0.42, 1)
      return planets.position(destination.index, aim).lerp(focused.fx.object.position, blend)
    }
    return aim.copy(barycentre)
  }
  function travel({ galaxy: to, star, planet, back }) {
    if (star) prepareStar()
    const resolved = planet?.simulated ? resolveSystem(star, generated) : null
    if (resolved) planet = resolved.worlds.find(world => world.id === planet.id)
    if (planet && !available(star, planet, time)) planet = null
    $('notice').style.opacity = 0
    const priorField = !flight && !focused && to === galaxy && star
      ? { pan: pan.clone(), scale, depthOffset, neighbourhood }
      : null
    momentum.set(0, 0)
    clearTarget()
    cancelEvent()
    neighbourhood = drag = null
    touch.clear()
    depthOffset = 0
    returnProgress = 1
    const crossing = to !== galaxy
    const target = new T.Vector3()
    if (star) target.copy(star.point).applyQuaternion(to.root.quaternion)
    if (back) target.copy(back.pan)
    target.add(to.root.position)
    const width = center.distanceTo(target)
    const levelsTo = zoomLevels(base, to.unit, camera.aspect, planet)
    const goal = star ? levelsTo.world || levelsTo.system : base / (back?.scale ?? 1)
    // For close neighbours a local pullback gives the pan visible travel.
    const cruise = Math.max(distance, goal, crossing ? base * 1.65
      : Math.max(Math.min(base, width * 3.1 / camera.aspect), 1.4 * levelsTo.mapEntry))
    const out = zoomLeg(distance, cruise, levels().mapEntry)
    const dive = zoomLeg(goal, cruise, levelsTo.mapEntry)
    const slide = crossing ? 3.9 : 0.55 + Math.min(0.6, width / cruise)
    // Start panning as the pullback eases off and begin the descent
    // before the pan stops. Keep the local part of the zoom centred.
    const overlap = crossing ? .4 : .16
    const panStart = out.duration - Math.min(out.duration * .7, overlap)
    const duration = panStart + slide + dive.duration - Math.min(dive.duration * .7, overlap)
    flight = {
      resolved,
      priorField,
      back,
      origin: galaxy,
      to,
      star,
      planet,
      target,
      from: center.clone(),
      start: time,
      out, dive, panStart, slide, duration,
    }
    $('flight').hidden = false
    $('flight').querySelector('span').textContent = 'Flying to ' + (planet?.name ?? star?.feature?.name ?? star?.name ?? to.name) +
      (planet?.simulated ? ' · Simulated' : '')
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
    if (f.back) {
      pan.copy(f.back.pan)
      scale = f.back.scale
      depthOffset = pan.z - diskDepth()
      if (!f.back.restore) {
        rotation.copy(galaxy.home)
        sky.rotation.z = 0
      }
    }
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
      focus(f.star, false, f.resolved)
      destination = f.planet ? system.worlds.find(w => w.id === f.planet.id) : null
      flight = f
    }
    f.arrived = true
  }
  function fly() {
    const f = flight
    const p = Math.min(1, (time - f.start) / (motionPreference.matches ? 0.18 : f.duration))
    $('flight').querySelector('progress').value = p
    const elapsed = p * f.duration
    const across = elapsed - f.panStart
    if (across >= f.slide / 2 && !f.arrived) arrive(f)
    distance = elapsed <= f.out.duration ? f.out.at(elapsed) : f.dive.at(f.duration - elapsed)
    const target = trackTarget()
    if (!f.arrived && destination && across < 0) {
      // Follow a moving planet on departure, easing any initial pan
      // offset away as the parent system comes back into view.
      f.offset ??= f.from.clone().sub(target)
      f.from.copy(target).addScaledVector(f.offset, 1 - T.MathUtils.smoothstep(elapsed, 0, f.panStart))
    }
    center.lerpVectors(f.from, f.target, T.MathUtils.smoothstep(across, 0, f.slide))
    if (f.arrived && destination && across >= f.slide) center.copy(target)
    if (p >= 1) {
      flight = null
      for (const g of galaxies) g.root.visible = g === galaxy
      $('flight').hidden = true
      suppressHandsUntil = time + 0.35
      hold = time + 1.5
    }
  }
  const worldNav = $('worlds')
  const worldScroll = $('worlds-scroll')
  const worldCards = $('worlds-cards')
  const worldPrev = $('worlds-prev')
  const worldNext = $('worlds-next')
  function updateWorldArrows() {
    const end = worldScroll.scrollWidth - worldScroll.clientWidth
    worldPrev.hidden = worldNext.hidden = end <= 1
    worldPrev.disabled = worldScroll.scrollLeft <= 1
    worldNext.disabled = worldScroll.scrollLeft >= end - 1
  }
  function scrollWorlds(direction) {
    worldScroll.scrollBy({
      left: direction * worldScroll.clientWidth * 0.8,
      behavior: motionPreference.matches ? 'instant' : 'smooth',
    })
  }
  worldPrev.onclick = () => scrollWorlds(-1)
  worldNext.onclick = () => scrollWorlds(1)
  worldScroll.addEventListener('scroll', updateWorldArrows)
  const worldResize = new ResizeObserver(updateWorldArrows)
  worldResize.observe(worldScroll)
  worldResize.observe(worldCards)
  let shownCount
  function systemNav() {
    const local = !focused && neighbourhood && scale >= 4
    const count = system?.worlds.reduce((n,world) => n + Number(selectable(world)),0) ?? 0
    const triple = focused?.feature?.binary?.triple
    worldNav.hidden = !!flight || (!local && !count && !triple)
    const activeSystem = focused || neighbourhood
    const currentWorld = local ? 'nearby' : destination
    if (worldNav.hidden || (systemShown === activeSystem && worldShown === currentWorld && shownCount === count)) return
    shownCount = count
    systemShown = activeSystem
    worldShown = currentWorld
    worldCards.replaceChildren()
    worldScroll.scrollLeft = 0
    worldNav.setAttribute('aria-label', local ? 'Nearby catalogue stars' : 'System destinations')
    if (triple) {
      const proxima = stars.find(s => s.name === 'Proxima Centauri')
      const button = document.createElement('button')
      button.textContent = 'Visit Proxima’s planets'
      button.onclick = () => travel({ galaxy, star: proxima })
      worldCards.append(button)
      return
    }
    if (local) {
      const caption = document.createElement('span')
      caption.textContent = 'Nearby'
      worldCards.append(caption)
      for (const { star, d } of neighbours(galaxy, neighbourhood)) {
        const button = document.createElement('button')
        const ly = Math.sqrt(d) * galaxy.kpcPerUnit * 3261.56
        button.textContent = star.name
        button.title = 'Fly to ' + star.name + ' · ≈ ' + +ly.toPrecision(2) + ' ly from ' + neighbourhood.name
        button.onclick = () => travel({ galaxy, star })
        worldCards.append(button)
      }
      return
    }
    for (const world of [null, ...system.worlds]) {
      if (world && !selectable(world)) continue
      const button = document.createElement('button')
      button.textContent = world?.name ?? focused.name + (focused.event ? ' · ' + starType(focused) : '')
      if (world?.simulated) {
        button.textContent = 'Simulated · ' + world.name.slice(-1)
        button.title = 'Simulated planet ' + world.name + ' · ' + world.surface.type
        button.setAttribute('aria-label', button.title)
      }
      button.setAttribute('aria-current', String(world === destination || (!world && !destination)))
      button.onclick = () => {
        cancelEvent()
        if (!world) {
          if (destination) return reset(true)
          clearTarget()
          pan.set(0, 0, 0)
          scale = 1
          return
        }
        if (destination && destination !== world) return travel({ galaxy, star: focused, planet: world })
        destination = null
        select(world)
      }
      worldCards.append(button)
    }
    const current = worldCards.querySelector('[aria-current=true]')
    worldScroll.scrollLeft = current.offsetLeft - (worldScroll.clientWidth - current.offsetWidth) / 2
  }
  let factHost, factWorld, factMode, factText, factCount
  function currentFact(host, world) {
    if (host.mode === 'birth' && !world) {
      const age = Math.max(0, time - host.start)
      const hint = generated ? formationAt(age).hint : 'Simulated planets are turned off.'
      return hint + '  ' + host.mass + ' M☉ · ' + Math.floor(age) + ' / ' + maturity + ' s · Simulation'
    }
    if (host.event) {
      const event = host.event
      if (world) {
        const record = event.worlds[world.index]
        const limited =
          event.mode === 'collapse' &&
          !record.path &&
          time >= event.epoch + diskReady &&
          !canPass(event, world, time)
        return (
          (world.simulated ? world.surface.type + ' · ' : '') + outcome(record, time) +
          ' · ' +
          host.name +
          ' · Accelerated simulation' +
          (limited ? ' · Insufficient data for a close pass' : '')
        )
      }
      const pass = event.worlds.findLast((r) => time >= r.pass && time < r.hit + 4)
      if (pass) return pass.name + ' · ' + outcome(pass, time) + ' · Simulation'
      const active = event.worlds.filter(r => !r.previousLoss)
      const lost = active.filter((r) => time >= r.retire).length
      const summary =
        event.mode === 'nova'
          ? (event.massive ? 'Illustrative pulsar' : 'Hypothetical remnant') +
            (active.length
              ? ' · ' + (active.length - lost) + ' of ' + active.length + ' remaining'
              : '')
          : 'Illustrative disk' +
            (lost
              ? ' · ' + lost + ' lost'
              : active.length
                ? ' · Select a planet for a close pass'
                : '')
      return 'What if?  ' + massLabel(event) + ' · ' + summary + ' · Accelerated'
    }
    if (host.system && world) return objectFact(host, world)
    if (host.system) {
      const { nursery, worlds } = host.system
      const count = worlds.filter(w => !w.lost).length
      return count + (count === 1 ? ' simulated planet · ' : ' simulated planets · ') +
        Number(nursery.rate.toPrecision(3)) + ' days per second' +
        (nursery.message ? ' · ' + nursery.message : '')
    }
    const count = host === focused && system?.simulated ? system.worlds.length : 0
    if (host !== factHost || world !== factWorld || host.mode !== factMode || count !== factCount) {
      factCount = count
      factHost = host
      factWorld = world
      factMode = host.mode
      factText = objectFact(host, world, count)
    }
    return factText
  }
  function updateTargets() {
    const fate = (host, w) => w.lost ?? outcome(host.event.worlds[w.index], time)
    if (flight?.planet && !available(flight.star, flight.planet, time)) {
      const lost = flight.planet
      flight.planet = null
      $('flight').querySelector('span').textContent =
        lost.name +
        ' · ' +
        fate(flight.star, lost) +
        ' · Returning to ' +
        flight.star.name
    }
    if (!focused?.event && !focused?.system) return
    if ((hover && !selectable(hover)) || (pivot && !selectable(pivot))) clearTarget()
    if (destination && !selectable(destination)) {
      const lost = destination
      destination = null
      clearTarget()
      scale = 1
      pan.set(0, 0, 0)
      message(
        lost.name +
          ' · ' +
          fate(focused, lost) +
          ' · Returning to ' +
          focused.name,
      )
    }
  }
  const turn = new T.Quaternion()
  const diskTurn = new T.Quaternion()
  document.addEventListener('visibilitychange', () => { last = performance.now() })
  function frame(ms) {
    recordVisit()
    // A slow shader compilation or a suspended tab must not skip a large
    // part of a flight or throw an orbit forward by half a second.
    const elapsed = Math.max(0, (ms - last) / 1000)
    const dt = Math.min(0.05, elapsed)
    time += dt
    last = ms
    session.advanceBirths(time, star => {
      if (star === focused) systemShown = null
      markStar(star)
      search.refresh()
    }, (star,cue) => {
      if (star === focused && !flight) audio.play(cue)
    }, (star, text) => {
      search.refresh()
      if (focused === star) {
        systemShown = null
        if (!flight) message(text)
      }
    })
    if (session.pending) {
      const framed = focused && !destination && Math.abs(distance / focusDistance() - 1) < 0.05
      const event = session.commit(focused, time, framed, system)
      if (event) {
        audio.play(event.mode)
        galaxy.extinguish(focused)
        markStar(focused)
        systemShown = null
        search.changed(event)
      }
    }
    search.update(time)
    updateTargets()
    if (flight) {
      idleSeconds = 0
      fly()
    } else {
      touch.flush()
      const steering = time < handActiveUntil || drag || touch.active || $('atlas').open
      if (momentum.lengthSq() > 0.0001) {
        rotate(momentum.x * dt, momentum.y * dt)
        momentum.multiplyScalar(Math.exp(-dt * (steering && time > spinUntil ? 12 : 2.35)))
      }
      const response = 1 - Math.exp(-dt * (steering ? 21 : 12))
      const idle = spinEnabled && !focused && returnProgress === 1 && !steering && time >= hold &&
        !document.querySelector('dialog[open]') && !session.pending &&
        !$('sun-pin').matches(':hover, :focus-visible') && !$('remnants').matches(':hover, :focus-within')
      idleSeconds = idle ? idleSeconds + dt : 0
      const spin = overviewSpin(galaxy === milkyWay, idleSeconds, base / distance) * spinSpeed
      if (!focused) pan.z = diskDepth() + depthOffset
      turn.copy(root.quaternion).invert()
      if (spin) {
        // Move the disk and its catalogue together about local Z.
        const step = spin * dt
        rotation.multiply(diskTurn.setFromAxisAngle(axis, step)).normalize()
        root.quaternion.multiply(diskTurn).normalize()
        sky.rotation.z += step * overviewWeight(base / distance)
      }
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
        // Avoid trailing a fast planet by several radii during inspection.
        const follow = destination ? 1 - T.MathUtils.smoothstep(distance / levels().planetExit, 0.38, 0.8) : 0
        center.lerp(location, ease + (1 - ease) * follow)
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
    // Once the map fades out, skip its hundreds of thousands of points.
    // The independent sky remains behind the system.
    uniforms.fade.value = focused ? T.MathUtils.smoothstep(localDistance, 2, 10) : 1
    for (const g of galaxies) {
      g.root.visible = uniforms.fade.value > 0 && (g === galaxy || g === flight?.origin || g === flight?.to)
      if (g.root.visible) g.setDetail(base / distance)
    }
    planets.object.visible = !!close && (focused.mode === 'birth' || !!system?.worlds.length)
    for (const s of active) {
      const { object, update } = s.fx
      const owner = s.galaxy === MW ? milkyWay : andromeda
      if (s !== focused) object.position.copy(s.point).applyQuaternion(owner.root.quaternion).add(owner.root.position)
      const size = s === focused && (system.worlds.length || s.seed) ? (s === milkyWay.stars[0] ? 0.038 : 0.05) : 0.14
      const look = s.appearance
      const pulse = s.mode === 'star' && look?.pulse
        ? look.pulse * Math.sin((time * Math.PI * 2) / (s.period ? s.period / 4 : 2.5)) : 0
      const boost = s.event?.mode === 'collapse' ? 1 + 0.105 * Math.log2(s.event.remnant / s.event.mass) : 1
      const radius = size * owner.unit * (look?.size ?? 1) * (1 + pulse) * boost
      const reveal = closeUpScale(s === focused, distance, camera.aspect, owner.unit)
      object.visible = reveal > 0 && !(s === focused && destination && distance < levels().planetExit * 0.55)
      if (object.visible) {
        object.scale.setScalar(radius * reveal)
        const front = s.mode === 'nova' ? shellRadius(s.event,time) * .14 * owner.unit / radius : 0
        const color = s.feature?.binary?.triple ? alphaPrimary : s.color
        update({ id: s.seed ?? s.id, time, age: time - s.start, mode: s.mode, color, view, grain: look?.grain,
          front, reduced: motionPreference.matches, showPulsar: s.classification?.type === 'Pulsar' || s.event?.massive })
      }
    }
    if (!focused && !flight) {
      for (const s of markers) {
        const p = projected(s)
        s.marker.hidden = s.galaxy !== galaxy.name || returnProgress < 0.86 ||
          p.z < 0 || p.z >= 1 || Math.abs(p.x) > 0.97 || Math.abs(p.y) > 0.95
        if (!s.marker.hidden) place(s.marker, p)
      }
    }
    companions?.update(focused, system, galaxy.unit, focused?.fx.object.visible
      ? closeUpScale(true, distance, camera.aspect, galaxy.unit) : 0, view, time, motionPreference.matches)
    showTour(flight ? null : focused)
    systemNav()
    spinControls.hidden = !!focused || !!flight
    const forming = focused?.mode === 'birth'
    $('skip').hidden = !!flight || !forming
    $('results-button').hidden = !!flight || !focused?.event
    $('grow').hidden = !!flight || !!destination || !canGrow(focused?.event, time)
    $('pass').hidden = !!flight || !canPass(focused?.event,destination,time)
    $('nova').hidden = $('collapse').hidden = !!focused && !canTransform(focused)
    $('birth').disabled = !!forming
    if (experiment.open) updateOutcomes()
    const pin = $('sun-pin')
    pin.hidden = galaxy !== milkyWay || !!stars[0].event || !!focused || !!flight || returnProgress < 1
    if (!pin.hidden) {
      const sun = projected(stars[0])
      pin.hidden = Math.abs(sun.x) > 0.88 || Math.abs(sun.y) > 0.76 || sun.z > 1 || sun.z < 0
      if (!pin.hidden) place(pin, sun)
    }
    $('remnants').hidden = !!focused || !!flight
    $('target').hidden = !hover || time > hold
    if (!$('target').hidden) {
      const p = focused ? planets.position(hover.index, position).project(camera) : projected(hover)
      place($('target'), p)
      $('target').classList.toggle('left', p.x > 0.35)
      labelTarget(hover)
    }

    const incoming = flight ? flight.planet || flight.star : time < hold ? pivot : null
    const world = flight ? flight.planet : destination ?? (focused && incoming)
    const host = flight ? flight.star : focused ?? incoming
    inspect(flight ? null : focused, system, world, time)
    const name = world?.name ?? host?.feature?.name ?? host?.name ?? flight?.to.name ?? (scale >= 4 && neighbourhood ? neighbourhood.name : galaxy.name)
    label('kind', world ? worldLabel(world)
      : incoming ? starLabel(incoming).toUpperCase() : flight ? 'GALAXY' : stage())
    label('name', name)
    $('name').classList.toggle('designation', name.length > 14)
    let details = ''
    if (host) details = currentFact(host, world)
    else if (flight) details = ''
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
    label('level', flight ? '···' : magnification(base, distance))
    const focusLabel = $('focus').querySelector('span')
    const title = destination
      ? 'Star system'
      : focused
        ? 'Galaxy view'
        : galaxy === milkyWay && !neighbourhood
          ? 'Solar System'
          : 'Focus star'
    if (focusLabel.textContent !== title) {
      focusLabel.textContent = title
      $('focus').title = focused ? 'Back to ' + title.toLowerCase() : title + ' (Space)'
      $('focus').classList.toggle('back', !!focused)
    }
    const animating =
      !!flight ||
      !!session.pending ||
      (focused?.mode === 'collapse' && time - focused.start < diskReady) ||
      (focused?.mode === 'nova' && time - focused.start < 4.5)
    tutorial.update(ms, focused?.mode ?? 'galaxy', animating, canTransform(focused) ? focused.outcome ?? 'collapse' : null)
    trails.render(time, animating || $('guide').open || document.body.classList.contains('clean'))
    renderer.render(scene, camera)
    encounterView(planets.object, !flight && !destination && close && !document.body.classList.contains('clean') && planets.encounter)
  }
  function place(element, p) {
    element.style.left = 50 + p.x * 50 + '%'
    element.style.top = 50 - p.y * 50 + '%'
  }
  renderer.setAnimationLoop(frame)
}

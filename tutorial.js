import { drawGesture } from './gesture-art.js'

const lessons = [
  ['rotate', 'Turn the galaxy', 'Show one open palm. Move it slowly to steer the galaxy.'],
  ['swipe', 'Swipe to spin', 'Sweep one open palm quickly, then lift it away.'],
  ['zoom', 'Pinch to zoom', 'Pinch thumb to index on both hands. Spread or bring them closer. Open to reposition, then repeat.'],
  ['grab', 'Pan the view', 'With one hand, pinch thumb to index and keep the other fingers up. Drag, then release.'],
  ['roll', 'Tilt the galaxy', 'Point both index fingers up. Tilt your hands like a steering wheel.'],
  ['focus', 'Pick a star', 'Point until the ring turns green. Pinch thumb to index briefly to open the locked star.'],
  ['collapse', 'Make a black hole', 'Show an open palm, then hold a fist for one second. The simulation finds a suitable star.'],
  ['nova', 'Trigger a supernova', 'Show an open palm, then hold one V sign for a second. The simulation finds a suitable star.'],
  ['return', 'Explore nearby stars', 'Pinch with both hands and bring them closer. Release to stop at any distance. Repeat to see the galaxy.'],
  ['birth', 'Create a star', 'In the galaxy view, hold a V sign with each hand for a second.'],
]
const $ = (id) => document.getElementById(id)
const stepIndex = Object.fromEntries(lessons.map(([key], i) => [key, i]))

export function createTutorial() {
  const card = $('tutorial')
  let index = 0,
    began = 0,
    lastDraw = -1,
    advanceAt = 0,
    amount = 0,
    lastInput = 0
  let scene = 'galaxy', starStep = stepIndex.return
  function show(i) {
    index = (i + lessons.length) % lessons.length
    const [action, title, description] = lessons[index]
    card.dataset.action = action
    card.classList.remove('success')
    $('tip-stage').textContent = 'TRY THIS'
    $('tip-title').textContent = title
    $('tip-text').textContent = description
    $('tip-number').textContent = String(index + 1).padStart(2, '0') + ' / ' + lessons.length
    began = performance.now()
    amount = advanceAt = lastDraw = 0
    drawGesture($('art'), action, 0)
  }
  function toggle(on) {
    card.hidden = !on
    $('tips').classList.toggle('active', on)
    $('tips').setAttribute('aria-expanded', String(on))
    if (on) {
      document.body.classList.remove('clean')
      const galaxyIndex = [stepIndex.collapse, stepIndex.nova, stepIndex.return].includes(index) ? 0 : index
      show(scene === 'galaxy' ? galaxyIndex : scene === 'star' ? starStep : stepIndex.return)
    }
  }
  $('tips').onclick = () => toggle(card.hidden)
  $('tip-close').onclick = () => toggle(false)
  $('prev').onclick = () => show(index - 1)
  $('next').onclick = () => show(index + 1)
  $('learn').onclick = () => {
    $('guide').close()
    toggle(true)
  }
  function observe(e) {
    if (card.hidden || advanceAt || card.classList.contains('wait')) return
    const step = lessons[index][0]
    if (step === 'collapse' && scene !== 'star') return
    if (step !== e.type) return
    const now = performance.now()
    if (now - lastInput > 480) amount = 0
    lastInput = now
    if (step === 'rotate' || step === 'grab') amount += Math.hypot(e.dx, e.dy)
    else if (step === 'roll') amount += Math.abs(e.angle) * 0.3
    else if (step === 'zoom') amount += Math.abs(Math.log(e.ratio)) * 0.25
    else amount = 1
    if (amount < 0.075) return
    $('tip-stage').textContent = 'GOT IT'
    card.classList.add('success')
    advanceAt = now + 1000
  }
  function update(ms, mode, busy, outcome) {
    const previousStep = starStep
    starStep = stepIndex[outcome] ?? stepIndex.return
    const changed = scene !== mode || (mode === 'star' && previousStep !== starStep)
    const previous = scene
    scene = mode
    if (card.hidden) return
    if (changed) {
      if (mode === 'star') show(starStep)
      if (mode === 'collapse' || mode === 'nova') show(stepIndex.return)
      if (mode === 'galaxy') show(previous === 'star' ? stepIndex.focus : stepIndex.birth)
    }
    card.classList.toggle('wait', busy)
    if (busy || document.body.classList.contains('clean') || $('guide').open) return
    if (advanceAt && ms >= advanceAt) show(index + 1)
    if (ms - lastDraw < 33) return
    lastDraw = ms
    drawGesture($('art'), lessons[index][0], (ms - began) / 1000)
  }
  return { toggle, observe, update }
}

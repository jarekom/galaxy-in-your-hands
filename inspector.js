import { formationAt, maturity } from './formation.js'
import { stateAt } from './orbits.js'

const number = (x, digits = 4) => Number(x.toPrecision(digits))
const value = (x, unit, limit, estimated = false) =>
  x == null || !Number.isFinite(x)
    ? 'Unknown'
    : (limit === 1 ? '< ' : limit === -1 ? '> ' : estimated ? '≈ ' : '') + number(x) + ' ' + unit

export function planetRows(world, time, event) {
  const { limits = {}, elements, simulated, spinDays, moon } = world
  const rows = [
    [
      'Mass',
      value(world.earthMasses, 'M⊕', limits.earthMasses, !simulated && world.massProvenance !== 'Mass') +
        (world.massProvenance === 'Msini' ? ' min.' : ''),
    ],
    ['Radius', value(world.earthRadii, 'R⊕', limits.earthRadii, world.estimatedRadius)],
  ]
  if (world.surface.density) {
    rows.push(['Density', value(world.surface.density, 'g/cm³')])
    rows.push(['Gravity', value(world.earthMasses / world.earthRadii ** 2, 'g')])
  }
  if (world.temperature)
    rows.push([simulated ? 'At formation' : 'Temperature', value(world.temperature, 'K', limits.temperature)])
  if (spinDays || simulated)
    rows.push([
      'Spin',
      value(Math.abs(spinDays ?? world.illustrativeSpin), 'd') + (spinDays < 0 ? ' retrograde' : ''),
    ])
  if (moon) rows.push([moon.type === 'Moon' ? 'Moon orbit' : 'Simulated moon', value(moon.days, 'd')])
  if (simulated) rows.push(['Volatile fraction', Math.round(world.volatiles * 100) + '%'])
  if (world.scar) rows.push(['Last impact', world.scar.kind])
  if (event) return rows
  if (world.escaping) return [...rows, ['Trajectory', 'Escaping']]
  if (elements.illustrative) return [...rows, ['Orbit', 'Illustrative']]
  const state = stateAt(world, time)
  rows.push(
    ['Distance now', value(Math.hypot(...state.position), 'AU', null, true)],
    ['Model period', value(elements.days, 'd', null, elements.estimated === 'days')],
    ['Eccentricity', elements.e.toFixed(3)],
    ['Model tilt', number((Math.abs(world.tilt) * 180) / Math.PI, 3) + '°'],
  )
  return rows
}

export function createInspector() {
  const $ = (id) => document.getElementById(id)
  const panel = $('inspector'),
    toggle = $('inspect-toggle'),
    body = $('inspect-body'),
    data = $('measurements')
  const clock = $('clock'),
    progress = $('formation-progress')
  let current, last, model, lastMode
  function expand(expanded) {
    toggle.setAttribute('aria-expanded', String(expanded))
    body.hidden = !expanded
    last = -Infinity
  }
  expand(!matchMedia('(max-width: 1040px), (max-height: 545px)').matches)
  toggle.onclick = () => {
    expand(body.hidden)
  }
  for (const button of clock.querySelectorAll('button'))
    button.onclick = () => {
      if (model) model.speed = Number(button.value)
      last = -Infinity
    }
  function rows(items) {
    if (data.childElementCount !== items.length * 2) {
      data.replaceChildren(
        ...items.flatMap(() => [document.createElement('dt'), document.createElement('dd')]),
      )
    }
    items.flat().forEach((text, i) => {
      if (data.children[i].textContent !== text) data.children[i].textContent = text
    })
  }
  return function inspect(star, system, world, time) {
    const target = world || star
    const hasDetails = star?.mass || star?.temperature || star?.solarRadii || star?.seed || system?.worlds.length
    panel.hidden = !star || (!world && (!!star.event || !hasDetails))
    if (panel.hidden) {
      current = null
      return
    }
    if (target === current && star.mode === lastMode && time - last < 0.15) return
    last = time
    lastMode = star.mode
    if (target !== current) {
      current = target
      body.scrollTop = 0
    }
    const age = Math.max(0, time - star.start)
    const forming = !world && star.mode === 'birth'
    model = system?.dynamics
    const n = system?.nursery ?? model
    $('inspect-label').textContent = world ? 'Planet details' : forming ? 'Star formation' : 'Star details'
    panel.parentElement.style.setProperty(
      '--tint',
      world
        ? '#' + world.surface.color.toString(16).padStart(6, '0')
        : (star.appearance?.tint ?? star.tint ?? '#a8deff'),
    )
    if (body.hidden) return
    progress.hidden = !forming
    if (forming) progress.value = age / maturity
    clock.hidden = !!world || !model
    if (!clock.hidden)
      for (const button of clock.querySelectorAll('button'))
        button.setAttribute('aria-pressed', String(Number(button.value) === model.speed))
    const source = world?.simulated || star.seed ? 'Simulation' : world?.map ? 'Solar System' : star.source
    $('inspect-note').textContent = world
      ? source + ' · ' + star.name
      : forming
        ? formationAt(age).label + ' · ' + Math.floor(age) + ' / 60 s'
        : n
          ? value(n.rate * (n.speed ?? 1), 'days/s') +
            ' · ' +
            (n.bodies.length > 1 ? 'Orbital clock' : 'Illustrative orbit')
          : source || 'Catalogue'
    if (world) return rows(planetRows(world, time, star.event))
    const items = [
      ['Mass', value(star.mass, 'M☉')],
      ['Radius', value(star.solarRadii, 'R☉')],
      ['Temperature', value(star.temperature, 'K')],
    ]
    if (star.binaryMass) {
      items[0][0] = 'Primary mass'
      items.push(['Companion mass', value(star.feature.binary.secondary, 'M☉')],
        ['Binary period', value(star.feature.binary.days, 'd')])
    } else if (n?.reflex && star.mass && n.bodies.some((b) => b.world && b.mass > 0)) {
      const km = Math.hypot(...n.reflex) * 149597870.7
      items.push(['From barycentre', number(km, 3).toLocaleString('en') + ' km'])
    }
    rows(items)
  }
}

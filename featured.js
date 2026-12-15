import { elements } from './orbits.js'

// Each stop references one existing catalogue entry. Radii and separations
// are display units. Binary periods are in days and masses in solar units.
export const features = [
  {
    name: 'Kepler-16', kind: 'Two suns', tint: '#ffbb78',
    fact: 'Kepler-16 b circles both stars in 229 days. The orange star and its smaller red companion orbit each other in just 41 days.',
    binary: { days: 41.079, secondary: 0.20255, e: 0.159, separation: 0.104, radii: [0.034, 0.016] },
  },
  {
    name: 'Cygnus X-1', kind: 'Feeding black hole', tint: '#94cdff',
    fact: 'A black hole captures part of the blue supergiant’s wind. The gas heats up as it spirals inward and shines in X-rays.',
    binary: { days: 5.6, primary: 40.6, secondary: 21.2, separation: 0.44, radii: [0.104, 0.061], hole: true },
  },
  {
    name: 'PDS 70', kind: 'Planet-forming disk', tint: '#edab84',
    fact: 'Look for the wide gap in this young star’s dusty disk. Astronomers have imaged two growing planets, b and c, inside it.',
    disk: true,
  },
  {
    name: 'Alpha Centauri', host: 'Rigil Kentaurus', kind: 'Triple star', tint: '#ffe4a7',
    fact: 'The yellow A and orange B stars circle each other in about 80 years. Red Proxima takes roughly 550,000 years to orbit the pair. Its distance is compressed here.',
    binary: { days: 79.9 * 365.25, primary: 1.1, secondary: 0.94, e: 0.518, separation: 0.22, radii: [0.041, 0.031], triple: true },
  },
  {
    name: 'TRAPPIST-1', kind: 'Seven rocky worlds', tint: '#ff9070',
    fact: 'Planets e, f and g lie in the habitable zone. With suitable atmospheres they could have liquid surface water. Their actual conditions remain uncertain.',
  },
  {
    name: 'Betelgeuse', kind: 'Ageing supergiant', tint: '#ff9566',
    fact: 'This red supergiant is nearing the end of its life. Its tiny companion leaves a wake as it travels through the star’s extended atmosphere.',
    binary: { days: 6 * 365.25, separation: 0.305, radii: [0.127, 0.012], wake: true },
  },
  {
    name: 'Kepler-47', kind: 'Three planets, two stars', tint: '#ffe6b8',
    fact: 'Three planets share a pair of suns. The stars complete an orbit in 7.45 days, more than six times faster than the innermost planet.',
    binary: { days: 7.4484, secondary: 0.342, separation: 0.059, radii: [0.023, 0.011] },
  },
]

export function linkFeatures(stars) {
  const byName = new Map(stars.map(star => [star.name, star]))
  for (const feature of features) {
    const star = byName.get(feature.host ?? feature.name)
    if (!star) continue
    star.feature = feature
    const pair = feature.binary
    if (pair?.triple) {
      star.aliases.push(feature.name)
      const other = byName.get('Toliman')
      if (other) other.feature = feature
    }
    if (pair && star.planets) {
      star.binaryMass = star.mass + pair.secondary
      for (const world of star.planets) world.elements = elements(world, star.binaryMass)
    }
    // The outer imaged planet has no period in this snapshot. Keep its
    // orbit illustrative and slower than b, never a random few-day orbit.
    if (feature.disk) {
      const b = star.planets.find(w => w.name === 'PDS 70 b')
      const c = star.planets.find(w => w.name === 'PDS 70 c')
      if (b?.elements.days && c?.elements.illustrative) c.illustrativeDays = 2 * b.elements.days
    }
  }
}

export function createCollection(galaxy, travel, onOpen) {
  const dialog = document.getElementById('collection')
  const tour = document.getElementById('tour')
  const stops = features.map(feature => galaxy.stars.find(s => s.feature === feature &&
    s.name === (feature.host ?? feature.name))).filter(Boolean)
  let current = -1
  function visit(index) {
    dialog.close()
    travel({ galaxy, star: stops[(index + stops.length) % stops.length] })
  }
  const buttons = stops.map(({ feature }, index) => {
    const button = document.createElement('button')
    const title = document.createElement('strong')
    const kind = document.createElement('span')
    title.textContent = feature.name
    kind.textContent = feature.kind
    button.style.setProperty('--tint', feature.tint)
    button.append(title, kind)
    button.onclick = () => visit(index)
    document.getElementById('stops').append(button)
    return button
  })
  document.getElementById('featured').onclick = () => {
    onOpen()
    dialog.showModal()
    buttons[Math.max(current, 0)]?.focus()
  }
  document.getElementById('close-collection').onclick = () => dialog.close()
  document.getElementById('previous-stop').onclick = () => visit(current - 1)
  document.getElementById('next-stop').onclick = () => visit(current + 1)
  return (star) => {
    const index = star?.feature ? stops.findIndex(s => s.feature === star.feature) : -1
    if (current === index) return
    current = index
    tour.hidden = index < 0
    buttons.forEach((button, i) => button.setAttribute('aria-current', String(i === index)))
    if (index < 0) return
    tour.querySelector('span').textContent = 'Featured  ' + (index + 1) + ' / ' + stops.length
    for (const [id, delta] of [['previous-stop', -1], ['next-stop', 1]]) {
      document.getElementById(id).title = 'Fly to ' + stops[(index + delta + stops.length) % stops.length].feature.name
    }
  }
}

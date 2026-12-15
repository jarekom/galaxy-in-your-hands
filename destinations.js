import { M31 } from './catalog.js'
import { starLabel, starType } from './classification.js'
import { available } from './session.js'
import { readyAt } from './formation.js'

export const normalize = (s) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[^a-z0-9.*]/g, '')

const categories = new Map()
function category(type, ...aliases) {
  for (const name of [type, ...aliases]) {
    const key = normalize(name)
    categories.set(key, type)
    categories.set(key + 's', type)
  }
}
for (const type of [
  'Star',
  'Planet',
  'Cepheid',
  'RR Lyrae',
  'Giant',
  'Bright giant',
  'Red giant',
  'Supergiant',
  'Red supergiant',
  'Red supergiant candidate',
  'Subgiant',
  'Subdwarf',
  'White dwarf',
  'Red dwarf',
  'Orange dwarf',
  'Variable star',
  'Supermassive black hole',
])
  category(type)
category('Yellow dwarf', 'Yellow star', 'G dwarf')
category('Pulsar', 'Neutron star', 'PSR')
category('Main sequence star', 'Main sequence')
category('Black hole', 'BH')
category('Binary', 'Binary star', 'Double star', 'Binary system', 'Binaries')
category('Triple star', 'Triple system')
category('Featured', 'Featured system')
category('Supernova remnant', 'supernova', 'SNR')
category('Forming star', 'Protostar', 'Star forming')

function matchesCategory(entry, category) {
  const { star, planet } = entry
  if (category === 'Planet') return !!planet
  if (!star || planet) return false
  const type = starType(star)
  const feature = star.feature
  if (category === 'Black hole') return star.mode === 'collapse' || !!feature?.binary?.hole
  if (category === 'Featured') return !!feature && star.name === (feature.host ?? feature.name)
  if (category === 'Triple star') return !!feature?.binary?.triple && star.name === feature.host
  if (category === 'Binary') return !!feature?.binary && !feature.binary.triple
  if (category === 'Star') return star.mode === 'star' || star.mode === 'birth'
  if (star.mode !== 'star') return type === category
  if (category === 'Variable star') return !!star.classification?.variability
  if (category === 'Main sequence star') return star.classification?.luminosity === 'V'
  if (category === 'Giant') return ['Giant', 'Red giant', 'Bright giant'].includes(type)
  if (category === 'Supergiant') return type.toLowerCase().includes('supergiant')
  return type === category
}

function entry(galaxy, star, planet, aliases) {
  const name = planet?.name ?? star?.name ?? galaxy.name
  const keys = [...new Set([name, ...aliases].filter(Boolean).map(normalize))]
  return { name, keys, galaxy, star, planet }
}

export function destinations(galaxies) {
  const entries = []
  for (const galaxy of galaxies) {
    entries.push(entry(galaxy, null, null, galaxy.name === M31 ? ['M31', 'NGC 224'] : ['Milkyway']))
    for (const s of galaxy.stars) {
      entries.push(entry(galaxy, s, null, s.aliases ?? []))
      for (const planet of s.planets ?? []) {
        const suffix = planet.name.split(' ').at(-1)
        const aliases = planet.map
          ? []
          : [s.name, ...(s.aliases ?? [])].filter(Boolean).map((name) => name + ' ' + suffix)
        if (s.name === 'Proxima Centauri') aliases.push('Proxima ' + suffix)
        entries.push(entry(galaxy, s, planet, aliases))
      }
    }
  }
  return entries
}

// Keep only search labels and IDs after leaving a simulated system.
export function discover(entries, galaxy, star, worlds) {
  for (const { id, name, index } of worlds)
    entries.push(entry(galaxy, star, { id, name, index, simulated: true }, []))
}

export function findDestinations(entries, text, filter = '', time = 0) {
  const visible = e => !e.planet || available(e.star, e.planet, time)
  const query = normalize(text)
  const category = categories.get(query)
  if (!query) {
    const suggestions =
      filter === M31
        ? ['M31-V1', 'M31*', 'Andromeda']
        : ['Sun', 'Earth', 'Saturn', 'Sirius', 'Proxima Cen b', 'TRAPPIST-1 e', 'Sagittarius A*']
    if (!filter) suggestions.splice(1, 0, 'M31-V1', 'M31*')
    const items = suggestions.map((name) => entries.find((e) => e.name === name && visible(e))).filter(Boolean)
    const recent = entries.filter(
      (e) =>
        !e.planet &&
        (e.star?.event || e.star?.source === 'Simulation') &&
        (!filter || filter === e.galaxy.name) &&
        !items.includes(e),
    )
    items.unshift(...recent.sort((a, b) => b.star.start - a.star.start).slice(0, 3))
    if (filter === M31)
      items.push(
        ...entries
          .filter((e) => e.star?.galaxy === M31 && e.star.classification?.candidate && !e.star.event)
          .slice(0, 4),
      )
    return items
  }
  const groups = [[], [], [], []]
  for (const e of entries) {
    if (filter && e.galaxy.name !== filter) continue
    if (!visible(e)) continue
    if (category) {
      if (matchesCategory(e, category)) groups[0].push(e)
      if (groups[0].length === 60) break
      continue
    }
    let rank = 4
    for (const key of e.keys) {
      if (key === query) {
        rank = 0
        break
      }
      if (key.startsWith(query)) rank = Math.min(rank, 1)
      else if (key.includes(query)) rank = Math.min(rank, 3)
    }
    if (e.planet && e.star.aliases?.length && normalize(e.star.name) === query) rank = Math.min(rank, 2)
    if (rank < 4 && groups[rank].length < 60) groups[rank].push(e)
  }
  return groups.flat().slice(0, 60)
}

export function createSearch(galaxies, travel, onOpen, clock) {
  const dialog = document.getElementById('atlas'),
    input = document.getElementById('query')
  const list = document.getElementById('results')
  const filters = [...dialog.querySelectorAll('[data-filter]')]
  const entries = destinations(galaxies)
  const discovered = new Set()
  const changes = []
  let results = [],
    selected,
    filter = ''
  const select = (n) => {
    if (!results.length) return
    list.children[selected]?.setAttribute('aria-selected', 'false')
    selected = (n + results.length) % results.length
    const row = list.children[selected]
    row.setAttribute('aria-selected', 'true')
    input.setAttribute('aria-activedescendant', row.id)
    row.scrollIntoView({ block: 'nearest' })
  }
  function choose(index) {
    if (!results[index]) return
    dialog.close()
    travel(results[index])
  }
  function render(keep) {
    results = findDestinations(entries, input.value, filter, clock())
    selected = -1
    list.replaceChildren()
    input.removeAttribute('aria-activedescendant')
    for (const [i, { name, galaxy, star, planet }] of results.entries()) {
      const row = document.createElement('div')
      row.setAttribute('role', 'option')
      row.id = 'place-' + i
      row.dataset.type = planet ? 'planet' : !star ? 'galaxy' : star.mode === 'collapse' ? 'core' : 'star'
      const title = document.createElement('strong'),
        note = document.createElement('span')
      title.textContent = name
      const kind = !star
        ? 'Galaxy'
        : planet
          ? (planet.simulated ? 'Simulated · ' : '') + star.name + (star.event ? ' · Simulation' : '')
          : starLabel(star) + (discovered.has(star.id) && !star.event && star.mode !== 'birth' ? ' · Simulated planets' : '')
      note.textContent = kind + '  ·  ' + galaxy.name
      row.append(title, note)
      row.onpointermove = () => {
        if (selected !== i) select(i)
      }
      row.onclick = () => choose(i)
      list.append(row)
    }
    const empty = document.getElementById('empty')
    empty.hidden = results.length > 0
    const type = categories.get(normalize(input.value))
    empty.textContent =
      filter === M31 && /planet|pa-?99/i.test(input.value)
        ? 'No confirmed planets here. Visit Andromeda stars to discover simulated planets.'
        : type === 'Forming star'
          ? 'No stars are forming here. Choose Create star in the galaxy view, then search again.'
          : type === 'Supernova remnant'
            ? 'No supernova remnants here yet. Try a supernova on a selected star.'
            : type
              ? 'No matches for this type in the selected catalogue. Try both galaxies.'
              : 'No matches in this catalogue. Try a shorter name or another galaxy.'
    list.scrollTop = 0
    select(Math.max(0, results.indexOf(keep)))
  }
  function scope(name) {
    filter = name
    for (const b of filters) b.setAttribute('aria-pressed', b.dataset.filter === filter)
    render()
    input.focus()
  }
  for (const b of filters) b.onclick = () => scope(b.dataset.filter)
  function open() {
    onOpen()
    input.value = ''
    dialog.showModal()
    scope('')
  }
  input.oninput = () => render()
  input.onkeydown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      choose(selected)
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      select(selected + (e.key === 'ArrowDown' ? 1 : -1))
    }
  }
  document.getElementById('search').onclick = open
  document.getElementById('dismiss').onclick = () => dialog.close()
  dialog.onclick = (e) => {
    const box = dialog.getBoundingClientRect()
    if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom)
      dialog.close()
  }
  return {
    open,
    update(time) {
      if (!(changes.at(-1) <= time)) return
      while (changes.at(-1) <= time) changes.pop()
      if (dialog.open) render(results[selected])
    },
    changed(event) {
      for (const record of event.worlds)
        if (Number.isFinite(record.retire) && record.retire > clock()) changes.push(record.retire)
      changes.sort((a, b) => b - a)
      if (dialog.open) render(results[selected])
    },
    discover(star, worlds) {
      if (discovered.has(star.id)) return
      discovered.add(star.id)
      if (star.mode === 'birth') {
        for (const world of worlds) changes.push(star.start + readyAt(world.index))
        changes.sort((a, b) => b - a)
      }
      discover(entries, galaxies.find(g => g.name === star.galaxy), star, worlds)
      if (dialog.open) render(results[selected])
    },
    refresh(addedStar) {
      if (addedStar) {
        const galaxy = galaxies.find((g) => g.name === addedStar.galaxy)
        entries.push(entry(galaxy, addedStar, null, []))
      }
      if (dialog.open) render(results[selected])
    },
  }
}

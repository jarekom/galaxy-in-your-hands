import { M31 } from './catalog.js'

export const normalize = (s) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[^a-z0-9.*]/g, '')

export function destinations(galaxies) {
  const entries = []
  function add(galaxy, star, planet, aliases) {
    const name = planet?.name ?? star?.name ?? galaxy.name
    const keys = [...new Set([name, ...aliases].filter(Boolean).map(normalize))]
    entries.push({ name, keys, galaxy, star, planet })
  }
  for (const galaxy of galaxies) {
    add(galaxy, null, null, galaxy.name === M31 ? ['M31', 'NGC 224'] : ['Milkyway'])
    for (const s of galaxy.stars) {
      add(galaxy, s, null, s.aliases ?? [])
      for (const planet of s.planets ?? []) {
        const suffix = planet.name.split(' ').at(-1)
        const aliases = planet.map ? [] : [s.name + ' ' + suffix]
        if (s.name === 'Proxima Centauri') aliases.push('Proxima ' + suffix)
        add(galaxy, s, planet, aliases)
      }
    }
  }
  return entries
}

export function findDestinations(entries, text, filter = '') {
  const query = normalize(text)
  const category = {
    planets: 'planet',
    planet: 'planet',
    stars: 'star',
    star: 'star',
    cepheid: 'cepheid',
    cepheids: 'cepheid',
    rrlyrae: 'rr lyrae',
    supergiants: 'supergiant',
  }[query]
  if (!query) {
    const suggestions =
      filter === M31
        ? ['M31-V1', 'M31*', 'Andromeda']
        : ['Sun', 'Earth', 'Saturn', 'Sirius', 'Proxima Cen b', 'TRAPPIST-1 e', 'Sagittarius A*']
    if (!filter) suggestions.splice(1, 0, 'M31-V1', 'M31*')
    const items = suggestions.map((name) => entries.find((e) => e.name === name)).filter(Boolean)
    if (filter === M31)
      items.push(...entries.filter((e) => e.star?.galaxy === M31 && e.star?.outcome).slice(0, 4))
    return items
  }
  const groups = [[], [], [], []]
  for (const e of entries) {
    if (filter && e.galaxy.name !== filter) continue
    if (e.planet && e.star.mode !== 'star') continue
    if (category) {
      const matches =
        category === 'planet'
          ? !!e.planet
          : e.star &&
            !e.planet &&
            e.star !== e.galaxy.core &&
            (category === 'star' || e.star.kind.toLowerCase().includes(category))
      if (matches) groups[0].push(e)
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

export function createSearch(galaxies, travel) {
  const dialog = document.getElementById('atlas'),
    input = document.getElementById('query')
  const list = document.getElementById('results')
  const filters = [...dialog.querySelectorAll('[data-filter]')]
  let entries = destinations(galaxies),
    results = [],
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
  function render() {
    results = findDestinations(entries, input.value, filter)
    selected = -1
    list.replaceChildren()
    input.removeAttribute('aria-activedescendant')
    for (const [i, { name, galaxy, star, planet }] of results.entries()) {
      const row = document.createElement('div')
      row.setAttribute('role', 'option')
      row.id = 'place-' + i
      row.dataset.type = planet ? 'planet' : !star ? 'galaxy' : star === galaxy.core ? 'core' : 'star'
      const title = document.createElement('strong'),
        note = document.createElement('span')
      title.textContent = name
      const kind = !star ? 'Galaxy' : planet ? star.name : star.marker ? 'Simulation' : star.kind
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
    empty.textContent =
      filter === M31 && /planet|pa-?99/i.test(input.value)
        ? 'No confirmed Andromeda planets in this atlas. PA-99-N2 is a microlensing candidate.'
        : 'No matches in this catalogue. Try a shorter name or another galaxy.'
    list.scrollTop = 0
    select(0)
  }
  function scope(name) {
    filter = name
    for (const b of filters) b.setAttribute('aria-pressed', b.dataset.filter === filter)
    render()
    input.focus()
  }
  for (const b of filters) b.onclick = () => scope(b.dataset.filter)
  function open() {
    input.value = ''
    dialog.showModal()
    scope('')
  }
  input.oninput = render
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
    refresh() {
      entries = destinations(galaxies)
    },
  }
}

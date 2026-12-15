// Interpret only unambiguous single-star spectra. The raw source strings
// remain available even when a luminosity class cannot be assigned.
export function classify(spectrum = '', { variability = null, candidate = false } = {}) {
  const result = { family: null, luminosity: null, variability, candidate, type: null }
  if (candidate) return { ...result, type: 'Red supergiant candidate' }
  if (variability) return { ...result, type: variability }
  const code = (spectrum ?? '').trim().replace(/\s+/g, '').replace(/\.+$/, '')
  const dwarf = /^D([ABCOZQX])([ABCOZQXVPHE]*)(?:\d+(?:\.\d+)?)?(?:n|w|wk|s)?$/.exec(code)
  if (dwarf)
    return {
      ...result,
      family: 'D' + dwarf[1],
      type: 'White dwarf',
      variability: dwarf[2].includes('V') ? 'Variable' : null,
    }
  const match = /^(d?)([OBAFGKM])(?:\d(?:\.\d+)?)?(III|IV|VI|V|II|Ia|Ib|Iab|I)?[enps]*$/.exec(code)
  if (!match || (match[1] && match[3])) return result
  const [, prefix, family, suffix] = match
  const luminosity = prefix ? 'V' : (suffix ?? null)
  const cool = family === 'K' || family === 'M'
  let type = null
  if (luminosity === 'V')
    type = { G: 'Yellow dwarf', K: 'Orange dwarf', M: 'Red dwarf' }[family] ?? 'Main sequence star'
  else if (luminosity === 'III') type = cool ? 'Red giant' : 'Giant'
  else if (luminosity === 'II') type = 'Bright giant'
  else if (luminosity === 'IV') type = 'Subgiant'
  else if (luminosity === 'VI') type = 'Subdwarf'
  else if (luminosity) type = cool ? 'Red supergiant' : 'Supergiant'
  return { ...result, family, luminosity, type }
}

const colors = {
  O: '#8bbcff',
  B: '#a3caff',
  A: '#d2e5ff',
  F: '#fff4d8',
  G: '#ffdc98',
  K: '#ffae69',
  M: '#ff804d',
}
export function appearance({ type, family, variability }) {
  const tint = colors[family] ?? '#ffe8bf'
  if (type === 'Pulsar') return { tint: '#98dfff', size: 1, grain: 0, pulse: 0 }
  if (type === 'White dwarf')
    return { tint: '#dfedff', size: 0.56, grain: 0.2, pulse: variability ? 0.016 : 0 }
  if (type?.includes('supergiant') || type === 'Supergiant')
    return { tint: type.startsWith('Red') ? '#ff9050' : tint, size: 1.56, grain: 1.9, pulse: 0 }
  if (['Giant', 'Bright giant', 'Red giant'].includes(type))
    return { tint, size: 1.33, grain: 1.55, pulse: 0 }
  if (variability) return { tint, size: 1.15, grain: 1.25, pulse: variability === 'RR Lyrae' ? 0.035 : 0.052 }
  return { tint, size: type === 'Red dwarf' ? 0.77 : type === 'Orange dwarf' ? 0.9 : 1, grain: 1, pulse: 0 }
}

export function starType(star) {
  if (star.core) return 'Supermassive black hole'
  if (star.mode === 'collapse') return 'Black hole'
  if (star.mode === 'nova') return 'Supernova remnant'
  if (star.mode === 'birth') return 'Forming star'
  return star.classification?.type ?? star.kind
}

export function starLabel(star) {
  if (star.feature) return star.feature.kind + ' · Illustration'
  const type = starType(star)
  if (star.seed && !star.event) return star.classification.type + ' · ' + star.kind + ' · Simulation'
  if (star.event || star.source === 'Simulation') return type + ' · Simulation'
  if (star.classification?.type && star.spectrum) return type + ' · ' + star.kind
  return star.kind
}

const rounded = value => Number(value.toPrecision(4))
const limit = flag => flag === 1 ? '< ' : flag === -1 ? '> ' : ''

function planetFact(star, world, name) {
  const { elements, limits = {}, days, au } = world
  if (world.simulated && world.surface) {
    const features = [world.surface.type]
    const activity = { lava: 'lava flows', gas: 'volcanic gas vents', ice: 'ice volcanoes' }
    if (world.surface.activity) features.push(activity[world.surface.activity])
    if (world.rings) features.push('debris rings')
    if (world.moon) features.push(world.moon.type)
    return features.join(' · ') + '  ·  ' + world.temperature + ' K at formation · ' +
      (world.escaping ? 'Escaping' : rounded(au) + ' AU · ' + rounded(days) + ' days') + ' · Simulated'
  }
  const period = days > 0 && !limits.days ? ' every ' + Number(days.toPrecision(5)) + ' days' : ''
  const facts = [world.name + ' orbits ' + name + period + '.']
  if (world.simulated) facts.push('Simulated')
  else if (world.map) facts.push('Solar System')
  else facts.push('NASA Exoplanet Archive · Illustration')
  if (limits.days && days > 0) facts.push('Period ' + limit(limits.days) + rounded(days) + ' days')
  if (au > 0) facts.push((world.projected ? 'Projected ' : '') + limit(limits.au) + rounded(au) + ' AU')
  if (elements?.illustrative) facts.push('Illustrative orbit')
  else if (elements?.estimated === 'days') facts.push('≈ ' + rounded(elements.days) + ' days (estimated)')
  else if (elements?.estimated === 'au') facts.push('Model ≈ ' + rounded(elements.au) + ' AU')
  if (world.spinDays) facts.push('Spin ' + rounded(Math.abs(world.spinDays)) + ' d' + (world.spinDays < 0 ? ' retrograde' : ''))
  else if (elements && !world.simulated) facts.push('Illustrative spin')
  if (star.event) facts.push('Host changed')
  return facts.shift() + '  ' + facts.join(' · ')
}

export function objectFact(star, world, simulatedCount = 0) {
  const name = star.name === 'Sun' ? 'the Sun' : star.name
  const subject = star.name === 'Sun' ? 'The Sun' : name
  if (world) return planetFact(star, world, name)
  if (star.feature) return star.feature.fact
  const simulated = simulatedCount ? '  ·  ' + simulatedCount + ' simulated planet' + (simulatedCount === 1 ? '' : 's') : ''
  if (star.core)
    return (
      star.name +
      ' lies at the centre of ' +
      (star.name === 'M31*' ? 'Andromeda.  ≈ 140 million M☉' : 'the Milky Way.  ≈ 4 million M☉') +
      ' · Illustration'
    )
  if (star.event)
    return (
      'What if?  ' +
      subject +
      ' is now a simulated ' +
      starType(star).toLowerCase() +
      '. Reload to restore it.' + simulated
    )
  if (star.mode === 'birth') return 'Gas is gathering into a new star.  Simulation'
  const count = star.planets?.length
  if (star.classification?.type === 'Pulsar') {
    const detail = star.spinSeconds ? 'X-ray pulses every ' + star.spinSeconds + ' seconds' :
      '≈ ' + rounded(star.pc * 3.26156) + ' light-years away'
    return ['Rotating neutron star', detail, count && count + (count === 1 ? ' planet' : ' planets'),
      star.source, 'Illustrative beams'].filter(Boolean).join(' · ')
  }
  let fact = ''
  if (count) fact = subject + ' hosts ' + count + (count === 1 ? ' known planet.' : ' known planets.')
  else if (star.period) fact = subject + ' pulsates every ' + Number(star.period.toPrecision(4)) + ' days.'
  else if (star.pc)
    fact = subject + ' is about ' + Number((star.pc * 3.26156).toPrecision(4)) + ' light-years away.'
  else if (star.temperature)
    fact =
      subject + ' has a temperature of about ' + Math.round(star.temperature).toLocaleString('en') + ' K.'
  else fact = subject + ' is in ' + (star.galaxy === 'Milky Way' ? 'the Milky Way' : star.galaxy) + '.'
  const info = [star.source]
  if (count && star.pc) info.push(Number((star.pc * 3.26156).toPrecision(4)) + ' ly')
  if (count && star.temperature) info.push(Math.round(star.temperature).toLocaleString('en') + ' K')
  return fact + '  ' + info.join(' · ') + simulated
}

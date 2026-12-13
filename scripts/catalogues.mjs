// Run with Node 22+ to refresh the local catalogue snapshots.
import { readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

const vizier = 'https://vizier.cfa.harvard.edu/viz-bin/asu-tsv?-source='
function read(file, url) {
  return process.argv[2]
    ? readFileSync(process.argv[2] + '/' + file, 'utf8')
    : execFileSync('curl', ['-fsSL', url], { encoding: 'utf8', maxBuffer: 50000000 })
}
function rows(file, url, columns, delimiter = ',') {
  return read(file, url)
    .trim()
    .split(/\r?\n/)
    .filter((line) => line && !line.startsWith('#'))
    .slice(delimiter === ',' ? 1 : 3)
    .map((line) => {
      const values =
        delimiter === ','
          ? [...line.matchAll(/(?:^|,)("(?:[^"]|"")*"|[^,]*)/g)].map((m) =>
              m[1].replace(/^"|"$/g, '').replaceAll('""', '"'),
            )
          : line.split(delimiter).map((v) => v.trim())
      if (values.length !== columns) throw Error('Unexpected columns in ' + file)
      return values
    })
}
function write(name, records) {
  writeFileSync(
    'public/' + name + '.json',
    '[\n' + records.map((r) => JSON.stringify(r)).join(',\n') + '\n]\n',
  )
  console.log(name, records.length)
}

const variables = rows('cds3', vizier + 'J/AJ/156/130/main&-out.max=unlimited', 23, '\t')
const red = rows('cds4', vizier + 'J/ApJ/942/69/table2&-out.max=unlimited', 18, '\t')
const m31 = variables
  .filter((r) => r[22] === 'C')
  .map(([pso, id, ra, dec, period]) => [pso, +ra, +dec, +period, +id])
const degrees = (s) => s.split(' ').reduce((n, v, i) => n + Number(v) / 60 ** i, 0)
for (const [ra, dec, , , , , , , flag, temp, lum, lggs] of red) {
  const code = 'J' + (ra + dec).replaceAll(' ', '')
  m31.push([code, +(15 * degrees(ra)).toFixed(7), +degrees(dec).toFixed(7), +temp, +lum, lggs, +flag])
}
write('andromeda', m31)

// TAP JSON preserves quoted fields and distinguishes nulls from real zeros.
const fields = ['pl_orbsmax', 'pl_orbper', 'pl_rade', 'pl_orbeccen', 'pl_orbincl', 'pl_bmasse', 'pl_eqt']
const stellar = ['st_mass', 'st_rad', 'st_teff']
const columns = [
  'pl_name',
  'hostname',
  'hip_name',
  'hd_name',
  'ra',
  'dec',
  'sy_dist',
  'st_spectype',
  'pl_bmassprov',
  'discoverymethod',
  ...[...fields, ...stellar].flatMap((k) => [k, k + 'lim', k + '_reflink']),
]
const sql = 'select ' + columns.join(',') + ' from pscomppars where sy_dist is not null'
const exo = JSON.parse(
  read(
    'exo.json',
    'https://exoplanetarchive.ipac.caltech.edu/TAP/sync?query=' + encodeURIComponent(sql) + '&format=json',
  ),
)
const references = new Map()
function metadata(row, keys) {
  const limits = keys.map((k) => row[k + 'lim'])
  const refs = keys.map((k) => {
    const link = row[k + '_reflink']
    if (!link) return null
    const href = link.match(/href=["']?([^"' >]+)/i)?.[1]
    if (!href) throw Error('Invalid reference for ' + row.pl_name)
    const url = new URL(href, 'https://exoplanetarchive.ipac.caltech.edu').href
    if (!references.has(url)) references.set(url, references.size)
    return references.get(url)
  })
  return [limits, refs]
}
const hosts = new Map(),
  hipIds = new Set(),
  hdIds = new Set()
for (const row of exo) {
  if (columns.some((k) => !(k in row))) throw Error('Incomplete archive response')
  const { hostname: host, hip_name: hip, hd_name: hd, ra, dec, sy_dist: pc } = row
  if (ra == null || dec == null || !(pc > 0)) continue
  if (!hosts.has(host))
    hosts.set(host, [
      host,
      hip,
      hd,
      ra,
      dec,
      pc,
      row.st_spectype,
      row.st_mass,
      row.st_teff,
      [],
      row.st_rad,
      ...metadata(row, stellar),
    ])
  hosts
    .get(host)[9]
    .push([
      row.pl_name,
      ...fields.map((k) => row[k]),
      row.pl_bmassprov,
      row.discoverymethod,
      ...metadata(row, fields),
    ])
  hipIds.add(hip)
  hdIds.add(hd)
}
const snapshot = { version: 2, fields, stellar, references: [...references.keys()] }
const records = [...hosts.values()].sort((a, b) => a[5] - b[5])
writeFileSync(
  'public/hosts.json',
  JSON.stringify(snapshot).slice(0, -1) +
    ',"hosts":[\n' +
    records.map((r) => JSON.stringify(r)).join(',\n') +
    '\n]}\n',
)
console.log('hosts', records.length, 'planets', exo.length)
const stars = []
const hyg = rows(
  'hyg.csv',
  'https://raw.githubusercontent.com/astronexus/HYG-Database/main/hyg/CURRENT/hygdata_v41.csv',
  37,
)
for (const [id, hip, hd, , gl, bf, proper, ra, dec, pc, , , , mag, , spec] of hyg) {
  // 100000 is HYG's unknown-distance sentinel. Include names, bright stars,
  // nearby neighbours and cross-matches with the Exoplanet Archive.
  if (!(+pc > 0 && +pc < 100000)) continue
  if (!proper && +mag > 6.5 && +pc > 25 && !hipIds.has('HIP ' + hip) && !hdIds.has('HD ' + hd)) continue
  stars.push([+id, +hip, +hd, gl, bf, proper, +(ra * 15).toFixed(6), +dec, +pc, +mag, spec])
}
write(
  'hyg',
  stars.sort((a, b) => a[9] - b[9]),
)

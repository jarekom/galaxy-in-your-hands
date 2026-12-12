// Run with Node 22+ to refresh the local catalogue snapshots.
import { readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

const vizier = 'https://vizier.cfa.harvard.edu/viz-bin/asu-tsv?-source='
const sql =
  'select pl_name,hostname,hip_name,hd_name,ra,dec,sy_dist,st_spectype,st_mass,st_teff,pl_orbsmax,pl_orbper,pl_rade from pscomppars where sy_dist is not null'
function rows(file, url, columns, delimiter = ',') {
  const data = process.argv[2]
    ? readFileSync(process.argv[2] + '/' + file, 'utf8')
    : execFileSync('curl', ['-fsSL', url], { encoding: 'utf8', maxBuffer: 50000000 })
  return data
    .trim()
    .split(/\r?\n/)
    .filter((line) => line && !line.startsWith('#'))
    .slice(delimiter === ',' ? 1 : 3)
    .map((line) => {
      const values = line.split(delimiter).map((v) => v.trim().replace(/^"|"$/g, ''))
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

const exo = rows(
  'exo.csv',
  'https://exoplanetarchive.ipac.caltech.edu/TAP/sync?query=' + encodeURIComponent(sql) + '&format=csv',
  13,
)
const hosts = new Map(),
  hipIds = new Set(),
  hdIds = new Set()
for (const [name, host, hip, hd, ra, dec, pc, spec, mass, temp, au, days, radius] of exo) {
  if (!ra || !dec || !(+pc > 0)) continue
  if (!hosts.has(host)) hosts.set(host, [host, hip, hd, +ra, +dec, +pc, spec, +mass, +temp, []])
  hosts.get(host)[9].push([name, +au, +days, +radius])
  hipIds.add(hip)
  hdIds.add(hd)
}
write(
  'hosts',
  [...hosts.values()].sort((a, b) => a[5] - b[5]),
)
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

// Refresh the Galactic variable-star sample, or supply a folder of cached TSVs.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { galacticPoint, fromGalactic } from '../catalog.js'
import { milkyWay } from '../morphology.js'

function survey(file, table, columns) {
  const url = 'https://vizier.cfa.harvard.edu/viz-bin/asu-tsv?-source=' + table + '&-out.max=unlimited&-out=' + columns
  const data = process.argv[2]
    ? readFileSync(process.argv[2] + '/' + file, 'utf8')
    : execFileSync('curl', ['-fsSL', url], { encoding: 'utf8', maxBuffer: 30000000 })
  const lines = data.trim().split(/\r?\n/).filter(line => line && !line.startsWith('#'))
  if (lines[0].trim().split('\t').join(',') !== columns) throw Error('Unexpected schema in ' + file)
  return lines.slice(3).map(line => line.split('\t').map(s => s.trim()))
}

const records = new Map()
const cepheids = survey('cepheids.tsv', 'J/ApJS/278/57/table1', 'Cat,ID,GaiaDR3,GLON,GLAT,Period,Dist,e_Dist,Q')
for (const [source, label, id, lon, lat, period, dist, err] of cepheids) {
  if (!id || +dist < 1500 || +err > +dist * 0.15) continue
  const p = fromGalactic(+lon, +lat, +dist)
  if (p.length() * milkyWay.kpcPerUnit > 17) continue
  const name = source.startsWith('Gaia') ? '' : (source === 'GCVS' ? '' : source + ' ') + label.replaceAll('_', ' ')
  records.set(id, [id, +lon, +lat, +dist, +period, name])
}
const cepheidCount = records.size
const cells = new Map()
const rr = survey('rrlyrae.tsv', 'J/ApJ/944/88/table5', 'GaiaDR3,RA_ICRS,DE_ICRS,Dist-Phot,e_Dist-Phot,Type')
for (const [id, ra, dec, dist, err, type] of rr) {
  if (!id || !dist || !err || +dist < 1.5 || +err > +dist * 0.15 || records.has(id)) continue
  const pc = Math.round(+dist * 1000)
  const p = galacticPoint(+ra, +dec, pc).multiplyScalar(milkyWay.kpcPerUnit)
  if (Math.hypot(p.x, p.y) > 16.5 || Math.abs(p.z) > 5) continue
  // Prefer the closest to the plane in each 180 pc square. Retain the
  // measured height and exact source ID, including all 19 digits.
  const key = Math.floor(p.x / 0.18) + ',' + Math.floor(p.y / 0.18)
  if (cells.has(key) && cells.get(key).height <= Math.abs(p.z)) continue
  cells.set(key, { height: Math.abs(p.z), row: [id, +ra, +dec, pc, type] })
}
for (const { row } of cells.values()) records.set(row[0], row)
if (cepheidCount < 1000 || records.size - cepheidCount < 3000) throw Error('Incomplete survey')
console.log(cepheidCount, 'Cepheids and', records.size - cepheidCount, 'RR Lyrae stars')
writeFileSync('public/variables.json', '[\n' + Array.from(records.values(), row => JSON.stringify(row)).join(',\n') + '\n]\n')

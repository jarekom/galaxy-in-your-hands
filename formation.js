import { appearance, classify } from './classification.js'
import { randomStream } from './planet-data.js'

// Illustrative destinations for the time-lapse, in solar units and kelvin.
const models = [
  [0.35, 'M4 V', 0.22, 0.27, 3200],
  [0.6, 'M0 V', 0.54, 0.56, 3850],
  [0.79, 'K3 V', 0.78, 0.79, 4800],
  [0.91, 'G2 V', 1, 1, 5770],
  [0.98, 'F2 V', 1.45, 1.5, 6900],
  [1, 'B2 V', 10, 5, 22000],
]

export function birthModel(seed) {
  const roll = randomStream('birth:' + seed)()
  const [, spectrum, mass, solarRadii, temperature] = models.find(([cut]) => roll < cut)
  const classification = classify(spectrum)
  return {
    seed,
    kind: spectrum,
    classification,
    appearance: appearance(classification),
    mass,
    solarRadii,
    temperature,
    outcome: mass >= 8 ? 'nova' : null,
  }
}

export const maturity = 60
export const diskTilt = (-35 * Math.PI) / 180
export const readyAt = (index) => 32 + index * 3
const feeding = 5,
  ignition = 12,
  clearing = 18
const phases = [
  [0, 'Cloud collapse', 'Gravity draws gas and dust inward.', 'birth'],
  [feeding, 'Feeding protostar', 'The growing star draws gas from the disk.', 'accretion'],
  [ignition, 'Ignition', 'The star brightens as the inner disk clears.', 'ignition'],
  [clearing, 'Planet formation', 'Dust collects into worlds along gaps in the disk.'],
  [readyAt(0), 'Young system', 'Choose a planet as it emerges from the dust.'],
  [maturity, 'Mature system'],
]

export function formationAt(age) {
  const [start, label, hint, cue] = phases.findLast(([at]) => age >= at) ?? phases[0]
  return {
    start,
    label,
    hint,
    cue,
    mature: age >= maturity,
    feed: ease(age / ignition),
    ignite: ease((age - ignition) / (clearing - ignition)),
    thin: ease((age - ignition) / (48 - ignition)),
    fade: 1 - ease((age - maturity / 2) / (maturity / 2)),
  }
}

function ease(fraction) {
  const progress = Math.min(1, Math.max(0, fraction))
  return progress * progress * (3 - 2 * progress)
}

export function growth(age, index) {
  const duration = readyAt(0) - ignition
  return ease(1 + (age - readyAt(index)) / duration)
}

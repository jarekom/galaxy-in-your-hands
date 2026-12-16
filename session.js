import { birthModel, formationAt, maturity, readyAt } from './formation.js'
import { stellarEvent } from './stellar-events.js'
import { resolveSystem } from './systems.js'
import { advanceSystem } from './accretion.js'
export { orbitalPhase } from './orbits.js'

export function available(star, world, time) {
  if (world.lost || star.system?.worlds[world.index]?.lost) return false
  if (star.mode === 'birth') return time >= star.start + readyAt(world.index)
  if (!star.event) return true
  const record = star.event.worlds[world.index]
  return record?.id === world.id && !(time >= record.retire)
}

export function canTransform(star) {
  return !!star?.id && !star.core && !star.feature && star.mode === 'star' && !star.event && star.classification?.type !== 'Pulsar'
}

export function experimentNote(star) {
  if (
    (star.mass > 0 && star.mass < 8) ||
    star.classification?.type === 'White dwarf' ||
    ['Yellow dwarf', 'Orange dwarf', 'Red dwarf'].includes(star.classification?.type)
  )
    return 'This star would not undergo core collapse on its own.'
  return 'This fictional event may be impossible for this star.'
}

export function createSession(seed = Math.random()) {
  let request = null,
    pending = null
  let births = 0
  const families = new Set()
  const evolving = new Set()
  const matches = (command, star) => canTransform(star) && command.targetId === star.id
  function cancel() {
    request = pending = null
  }
  return {
    get request() {
      return request
    },
    get pending() {
      return pending
    },
    cancel,
    preview(star, mode, now) {
      if (request || pending || !canTransform(star) || !['nova', 'collapse'].includes(mode)) return
      request = { targetId: star.id, mode, expires: now + 5000 }
      return request
    },
    confirm(star, mode, now, time) {
      const intent = request
      request = null
      if (!intent || now >= intent.expires || mode !== intent.mode || !matches(intent, star)) return false
      pending = { targetId: star.id, mode, at: time + 0.95 }
      return true
    },
    commit(star, time, framed, system) {
      if (!pending) return
      if (!matches(pending, star)) return cancel()
      if (time < pending.at || !framed) return
      system ??= resolveSystem(star)
      star.event = stellarEvent(star, system, pending.mode, time)
      evolving.delete(star)
      star.mode = pending.mode
      star.start = time
      pending = null
      return star.event
    },
    beginBirth(galaxy, time) {
      const number = ++births
      const suffix = String(number).padStart(2, '0')
      const id = galaxy + ':session:' + number
      const star = {
        id,
        galaxy,
        source: 'Simulation',
        mode: 'birth',
        start: time + 1,
        name: 'SkyGrab ' + suffix,
        // Existing planet IDs seed orbital and surface details.
        planetIdPrefix: id + ':planet:Genesis ' + suffix,
        ...birthModel(seed + ':' + number, families),
      }
      evolving.add(star)
      return star
    },
    skipBirth(star, time) {
      if (star.mode === 'birth' && evolving.has(star)) star.start = time - maturity
    },
    // Consume sound cues off screen too, so returning never replays ignition.
    advanceBirths(time, onMature, onCue, onChange) {
      for (const star of evolving) {
        if (time < star.start) continue
        if (star.system) {
          const nursery = star.system.nursery
          const changes = nursery.changes
          advanceSystem(star.system, star.start, time)
          if (changes !== nursery.changes) onChange?.(star, nursery.message)
        }
        if (star.mode === 'star') continue
        const stage = formationAt(time - star.start)
        if (star.lastStage !== stage.start) {
          star.lastStage = stage.start
          if (stage.cue) onCue?.(star, stage.cue)
        }
        if (!stage.mature) continue
        star.mode = 'star'
        if (!star.system) evolving.delete(star)
        onMature(star)
      }
    },
  }
}

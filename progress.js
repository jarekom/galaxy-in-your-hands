const key = 'genesis.place'

export function createProgress(galaxies, storage = () => window.localStorage) {
  let enabled = false, saved, last, error = ''
  try {
    const data = JSON.parse(storage().getItem(key))
    if (data?.version === 1 && data.enabled === true) {
      if (data.star === null && data.planet === null) enabled = true
      else if (typeof data.star === 'string') {
        for (const galaxy of galaxies) {
          const star = galaxy.stars.find(s => s.id === data.star)
          if (!star) continue
          const planet = star.planets?.find(p => p.id === data.planet)
          if (data.planet !== null && !planet) break
          saved = { galaxy, star, planet }
          enabled = true
          break
        }
      }
    }
  } catch {
    // Invalid or unavailable storage leaves the atlas at its normal start.
  }
  function save() {
    try {
      storage().setItem(key, JSON.stringify({
        version: 1, enabled: true, star: last?.star.id ?? null, planet: last?.planet?.id ?? null,
      }))
      saved = last
      enabled = true
      error = ''
    } catch {
      enabled = false
      error = 'This browser could not save your place.'
    }
  }
  return {
    get enabled() { return enabled },
    get saved() { return saved },
    get error() { return error },
    visit(galaxy, star, planet) {
      if (!star || star.source === 'Simulation') return
      last = { galaxy, star, planet: planet?.simulated ? undefined : planet }
      if (enabled) save()
    },
    enable: save,
    forget() {
      enabled = false
      try {
        storage().removeItem(key)
        saved = undefined
        error = ''
      } catch {
        error = 'Saving stopped. This browser could not remove your bookmark. Try Forget again.'
      }
    },
  }
}

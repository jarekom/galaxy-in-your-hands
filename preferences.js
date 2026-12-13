import { scores } from './scores.js'

export function setupPreferences(audio, progress, travel, message) {
  const $ = id => document.getElementById(id)
  const dialog = $('preferences')
  const order = ['orbit', 'drift', 'light']
  let request = 0
  function renderSound(starting = false) {
    const on = audio.active
    $('sound').classList.toggle('active', on)
    $('waves').setAttribute('d', on ? 'M16 8q4 4 0 8m3-11q7 7 0 14' : 'M16 10l5 5m0-5-5 5')
    $('playing').textContent = starting ? 'STARTING' : on ? 'PLAYING' : 'OFF'
    $('track').textContent = scores[audio.selected].name
    $('mute').title = on ? 'Mute (M)' : 'Play (M)'
    $('mute').setAttribute('aria-label', on ? 'Mute' : 'Play')
    $('play-icon').setAttribute('d', on ? 'M4 9h4l5-4v14l-5-4H4zM16 10l5 5m0-5-5 5' : 'M7 4v16l13-8Z')
  }
  async function changeSound(step = 0) {
    const token = ++request
    if (!step && audio.active) {
      audio.stop()
      return renderSound()
    }
    const hint = 'Click Play or press M to start audio'
    if (!audio.active && navigator.userActivation?.hasBeenActive === false) return message(hint)
    try {
      const index = (order.indexOf(audio.selected) + step + order.length) % order.length
      const ready = audio.start(order[index])
      renderSound(true)
      await ready
    } catch {
      if (token === request) message(hint)
    }
    if (token === request) renderSound()
  }
  $('previous-track').onclick = () => changeSound(-1)
  $('next-track').onclick = () => changeSound(1)
  $('mute').onclick = () => changeSound()
  $('volume').oninput = event => audio.volume(event.target.valueAsNumber / 100)
  $('sound').onclick = () => {
    $('player').hidden = !$('player').hidden
    $('sound').setAttribute('aria-expanded', String(!$('player').hidden))
  }
  renderSound()


  function renderPlace() {
    const place = progress.saved
    $('remember').checked = progress.enabled
    $('resume').hidden = !place
    $('resume').textContent = place ? 'Resume ' + (place.planet ?? place.star).name : 'Resume'
    $('forget').hidden = !progress.enabled && !place && !progress.error
    $('storage-error').hidden = !progress.error
    $('storage-error').textContent = progress.error
  }
  $('remember').onclick = event => {
    if (!event.isTrusted) return event.preventDefault()
    if (event.target.checked) progress.enable()
    else progress.forget()
    renderPlace()
  }
  $('forget').onclick = () => {
    progress.forget()
    renderPlace()
  }
  $('resume').onclick = () => {
    dialog.close()
    travel(progress.saved)
  }
  $('bookmark').onclick = () => {
    renderPlace()
    dialog.showModal()
  }
  $('preferences-close').onclick = () => dialog.close()
  return renderPlace
}

// All audio is synthesized locally. Create the context only on a user gesture.
export function createAudio() {
  let engine
  return {
    async toggle() {
      if (engine) {
        engine.stop()
        engine = undefined
        return false
      }
      const context = new AudioContext()
      const current = makeScore(context)
      engine = current
      try {
        await context.resume()
        if (engine === current) current.start()
      } catch (error) {
        if (engine === current) {
          engine = undefined
          current.stop()
          throw error
        }
      }
      return Boolean(engine)
    },
    play(event) {
      engine?.play(event)
    },
  }
}

function makeScore(ctx) {
  const master = ctx.createGain()
  master.gain.value = 0
  master.connect(ctx.destination)
  const limiter = ctx.createDynamicsCompressor()
  limiter.threshold.value = -14
  limiter.ratio.value = 5
  limiter.knee.value = 9
  limiter.connect(master)

  // A short stereo impulse gives the instruments and transients a shared space.
  const noise = ctx.createBuffer(2, Math.floor(ctx.sampleRate * 2.6), ctx.sampleRate)
  const room = ctx.createConvolver()
  const impulse = ctx.createBuffer(2, noise.length, ctx.sampleRate)
  for (let channel = 0; channel < 2; channel++) {
    const samples = noise.getChannelData(channel)
    const tail = impulse.getChannelData(channel)
    for (let i = 0; i < samples.length; i++) {
      samples[i] = Math.random() * 2 - 1
      tail[i] = samples[i] * (1 - i / samples.length) ** 4
    }
  }
  room.buffer = impulse
  const wet = ctx.createGain()
  wet.gain.value = 0.45
  room.connect(wet).connect(limiter)
  const bed = ctx.createGain()
  const fx = ctx.createGain()
  for (const bus of [bed, fx]) {
    bus.connect(room)
    bus.connect(limiter)
  }

  // A swept oscillator or band of wind, with a soft attack and decay.
  function voice(bus, when, from, to, peak, attack, decay, pan = 0, type = 'sine') {
    const wind = type === 'wind'
    const source = wind ? ctx.createBufferSource() : ctx.createOscillator()
    const instrument = wind ? ctx.createBiquadFilter() : source
    if (wind) {
      source.buffer = noise
      source.loop = true
      source.connect(instrument)
      instrument.type = 'bandpass'
      instrument.Q.value = 0.8
    } else {
      source.type = type
    }
    const end = when + attack + decay
    instrument.frequency.setValueAtTime(from, when)
    instrument.frequency.exponentialRampToValueAtTime(to, when + attack + decay * 0.55)
    const level = ctx.createGain()
    level.gain.setValueAtTime(0, when)
    level.gain.linearRampToValueAtTime(peak, when + attack)
    level.gain.exponentialRampToValueAtTime(0.0001, end)
    const position = ctx.createStereoPanner()
    position.pan.value = pan
    instrument.connect(level).connect(position).connect(bus)
    source.start(when)
    source.stop(end)
  }

  // Overlapping slow chords in D minor. Slightly detuned pairs move in stereo.
  const chords = [
    [38, 50, 57, 64, 65],
    [34, 53, 57, 62, 65],
    [41, 48, 57, 60, 64],
    [36, 48, 55, 62, 64],
  ]
  let chordIndex = 0
  let timer
  function chord() {
    const now = ctx.currentTime
    const notes = chords[chordIndex++ % chords.length]
    notes.forEach((note, i) => {
      const hz = 440 * 2 ** ((note - 69) / 12)
      const level = [0.071, 0.043, 0.03, 0.019, 0.011][i]
      const start = now + i * 0.28
      voice(bed, start, hz, hz, level, 3.8, 17, -0.4, 'triangle')
      voice(bed, start, hz * 1.003, hz * 1.001, level, 5.6, 16, 0.4)
      if (i === 3) voice(bed, now + 4, hz * 2, hz * 2, 0.01, 0.18, 5, 0.6)
    })
    timer = setTimeout(chord, 8700)
  }

  const last = new Map()
  function play(event) {
    const t = ctx.currentTime
    const zoom = event === 'zoomIn' || event === 'zoomOut'
    const key = zoom ? 'zoom' : event
    const spacing = zoom ? 0.76 : event === 'hover' ? 0.3 : 0.14
    if (t - (last.get(key) ?? -Infinity) < spacing) return
    last.set(key, t)
    const tone = (...args) => voice(fx, ...args)
    if (event === 'swipe') {
      tone(t, 1100, 100, 0.14, 0.07, 1.15, 0, 'wind')
    } else if (zoom) {
      const inward = event === 'zoomIn'
      tone(t, inward ? 220 : 1200, inward ? 1200 : 220, 0.092, 0.25, 1.35, 0, 'wind')
    } else if (event === 'hover') {
      tone(t, 880, 880, 0.012, 0.013, 0.38)
    } else if (event === 'focus' || event === 'reset') {
      const notes = event === 'focus' ? [293.66, 440, 659.25] : [440, 293.66, 146.83]
      notes.forEach((hz, i) => tone(t + i * 0.14, hz, hz, 0.044, 0.055, 2.6, i * 0.45 - 0.45))
    } else if (event === 'birth') {
      tone(t, 85, 1900, 0.29, 3.3, 0.5, 0, 'wind')
      ;[146.83, 220, 293.66, 440, 587.33, 880].forEach((hz, i) => {
        tone(t + i * 0.47, hz * 0.98, hz, 0.048, 0.78, 4, (i % 2 ? 1 : -1) * 0.62)
      })
      tone(t + 3.3, 110, 55, 0.23, 0.04, 4)
      tone(t + 3.3, 1760, 880, 0.045, 0.012, 3)
    } else if (event === 'collapse' || event === 'nova') {
      const collapse = event === 'collapse'
      const rise = collapse ? 3.15 : 0.9
      const flash = t + rise
      bed.gain.cancelScheduledValues(t)
      bed.gain.setTargetAtTime(0.03, t, rise * 0.22)
      bed.gain.setTargetAtTime(1, flash + 1.15, 1.4)
      tone(t, 100, 2800, 0.44, rise, 0.08, 0, 'wind')
      tone(t, 80, 294, 0.11, rise, 0.06, -0.2, 'triangle')
      tone(t, 88, 294, 0.09, rise, 0.06, 0.2)
      // Layer bass with audible midrange for laptop speakers.
      const length = collapse ? 0.5 : 4
      tone(flash, 129, 34, 0.43, 0.009, length, 0, 'triangle')
      tone(flash, 235, 65, 0.22, 0.008, length * 0.65)
      tone(flash, 3100, 160, 0.62, 0.009, length, 0, 'wind')
      if (collapse) {
        tone(t + 4, 53, 73.42, 0.19, 1, 5, 0, 'triangle')
        tone(t + 4, 220, 146.83, 0.095, 1.5, 5, -0.5)
        tone(t + 4, 130, 660, 0.2, 1.6, 4.5, 0.5, 'wind')
      } else {
        tone(flash + 0.23, 780, 110, 0.5, 0.27, 4.8, 0, 'wind')
        const shimmer = [440, 587.33, 880]
        shimmer.forEach((hz, i) =>
          tone(flash + 0.6 + i * 0.2, hz * 1.015, hz, 0.031, 0.46, 4, i * 0.65 - 0.65),
        )
      }
    }
  }
  return {
    play,
    start() {
      master.gain.setTargetAtTime(0.8, ctx.currentTime, 0.05)
      chord()
    },
    stop() {
      clearTimeout(timer)
      master.gain.setTargetAtTime(0, ctx.currentTime, 0.024)
      setTimeout(() => ctx.close(), 180)
    },
  }
}

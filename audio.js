import { phrase, scores } from './scores.js'

// Create a context only on activation. A late resume must never restart a muted score.
export function createAudio(makeContext = () => new AudioContext()) {
  let engine, ready, cancel
  let selected = 'orbit'
  let volume = 0.8
  async function activate(ctx, current) {
    let timeout
    try {
      await Promise.race([
        ctx.resume(),
        new Promise((resolve, reject) => {
          cancel = resolve
          timeout = setTimeout(() => reject(new Error('Audio blocked')), 3000)
        }),
      ])
      if (engine !== current) return
      if (ctx.state !== 'running') throw new Error('Audio blocked')
      current.start(selected, volume)
    } catch (error) {
      if (engine !== current) return
      engine = undefined
      ctx.close()
      throw error
    } finally {
      clearTimeout(timeout)
      if (engine === current) cancel = undefined
    }
  }
  return {
    get selected() { return selected },
    get active() { return !!engine },
    volume(value) {
      volume = Math.max(0, Math.min(1, value))
      engine?.volume(volume)
    },
    stop() {
      cancel?.()
      cancel = undefined
      engine?.stop()
      engine = undefined
    },
    async start(id = selected) {
      if (!Object.hasOwn(scores, id)) throw new RangeError('Unknown score')
      selected = id
      if (engine) {
        engine.select(id)
        return ready
      }
      const context = makeContext()
      try {
        engine = makeScore(context)
      } catch (error) {
        context.close()
        throw error
      }
      ready = activate(context, engine)
      return ready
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

  const strings = ctx.createPeriodicWave(new Float32Array(8),
    new Float32Array([0, 1, 0.38, 0.21, 0.13, 0.075, 0.04, 0.02]))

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
      if (type === 'strings') source.setPeriodicWave(strings)
      else source.type = type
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

  // Schedule against the audio clock, including a small lookahead for busy frames.
  // Reuse a fading arrangement on quick reversals, keeping at most three buses.
  const tracks = new Map()
  let timer, track
  function schedule() {
    const now = ctx.currentTime
    for (const part of tracks.values()) {
      if (now >= part.until) {
        part.bus.disconnect()
        tracks.delete(part.id)
      } else if (part.next <= now + 0.4 && part.next < part.until) {
        const start = Math.max(now, part.next)
        part.next = start + phrase(part.id, part.index++, (delay, ...args) =>
          voice(part.bus, start + delay, ...args))
      }
    }
  }
  function select(id) {
    if (track?.id === id) return
    const now = ctx.currentTime
    if (track) {
      track.bus.gain.setTargetAtTime(0, now, 0.55)
      track.until = now + 4
    }
    const fade = track ? 0.42 : 0.08
    track = tracks.get(id)
    if (!track) {
      const bus = ctx.createGain()
      bus.connect(bed)
      bus.gain.value = 0
      track = { id, next: now + 0.025, index: 0, bus }
      tracks.set(id, track)
    }
    track.until = Infinity
    track.bus.gain.setTargetAtTime(1, now, fade)
    schedule()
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
      tone(t, 85, 950, 0.19, 3, 1.8, 0, 'wind')
    } else if (event === 'accretion') {
      ;[146.83, 220, 293.66, 440, 587.33, 880].forEach((hz, i) => {
        tone(t + i * 0.47, hz * 0.98, hz, 0.048, 0.78, 4, (i % 2 ? 1 : -1) * 0.62)
      })
    } else if (event === 'ignition') {
      tone(t, 110, 55, 0.17, 0.45, 4)
      tone(t, 1760, 880, 0.04, 0.3, 3)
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
    select(id) {
      if (track) select(id)
    },
    volume(value) {
      master.gain.setTargetAtTime(value, ctx.currentTime, 0.04)
    },
    start(id, volume) {
      this.volume(volume)
      select(id)
      timer = setInterval(schedule, 150)
    },
    stop() {
      clearInterval(timer)
      master.gain.setTargetAtTime(0, ctx.currentTime, 0.024)
      setTimeout(() => ctx.close(), 180)
    },
  }
}

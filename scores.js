// Eight chords per pass, four passes per cycle. Notes are MIDI pitches.
export const scores = {
  drift: {
    name: 'Drift', bpm: 54, beats: 8,
    chords: [
      [38, 50, 57, 64, 65], [34, 53, 57, 60, 62],
      [41, 48, 57, 60, 64], [36, 48, 55, 62, 64],
      [31, 50, 58, 60, 65], [38, 53, 57, 62, 64],
      [34, 53, 57, 62, 65], [33, 52, 55, 59, 62],
    ],
  },
  orbit: {
    name: 'Orbit', bpm: 92, beats: 8,
    chords: [
      [40, 52, 59, 62, 66], [36, 48, 55, 59, 64],
      [33, 52, 57, 60, 64], [38, 50, 57, 62, 66],
      [40, 52, 55, 59, 66], [43, 50, 55, 59, 62],
      [33, 52, 57, 60, 67], [35, 54, 57, 59, 64],
    ],
  },
  light: {
    name: 'First Light', bpm: 66, beats: 8,
    chords: [
      [36, 48, 55, 59, 62], [40, 52, 55, 60, 64],
      [41, 48, 57, 59, 64], [43, 50, 57, 60, 62],
      [33, 52, 57, 60, 64], [38, 50, 57, 60, 65],
      [43, 50, 55, 59, 62], [36, 52, 55, 60, 64],
    ],
  },
}

export function phrase(id, index, play) {
  const { bpm, beats, chords } = scores[id]
  const beat = 60 / bpm
  const bar = index % chords.length
  const pass = Math.floor(index / chords.length) % 4
  const notes = chords[bar]
  const note = (pitch, offset, volume, attack, release, pan, type = 'sine', bend = 1) => {
    const hz = 440 * 2 ** ((pitch - 69) / 12)
    play(offset * beat, hz * bend, hz, volume, attack * beat, release * beat, pan, type)
  }
  // Two slightly displaced string registers and a moving band of air.
  const swell = id === 'light' ? 3.8 : 2.2
  notes.forEach((pitch, i) => {
    const level = (i ? 0.038 / Math.sqrt(i) : 0.065) * (id === 'orbit' && i ? 0.55 : 1)
    note(pitch, i * 0.08, level, i ? swell : 0.9, 13, -0.34, 'strings')
    note(pitch + 0.065, i * 0.12, level * 0.8, swell + 0.5, 12, 0.34, 'triangle', 0.995)
  })
  if ((bar + pass) % 3 === 0)
    play(0, 150, 2400, 0.085, beat * 4, beat * 7, bar % 2 ? -0.55 : 0.55, 'wind')

  if (id === 'drift') {
    const pattern = [[2, 4], [3, 2, 4], [4, 3, 1], [3, 1]][pass]
    pattern.forEach((degree, i) => {
      const offset = [0.25, 3.5, 5.75][i] + (bar % 2) * 0.75
      const pitch = notes[degree] + 12
      note(pitch, offset, 0.042, 0.016, 5, i % 2 ? -0.5 : 0.5, 'triangle')
      note(pitch + 19, offset, 0.009, 0.01, 1.2, 0)
    })
  } else if (id === 'orbit') {
    const line = [[1, 2, 3, 2, 4, 2, 3, 2], [1, 3, 2, 4, 2, 3, 1, 2],
      [1, 2, 4, 3, 2, 4, 3, 2], [1, 2, 3, 2, 1, 3, 2, 4]][pass]
    for (let i = 0; i < 16; i++) {
      if (bar === 7 && i >= 12 || pass === 3 && i % 4 === 3) continue
      const pitch = notes[line[i % 8]] + (pass === 2 && i % 4 === 2 ? 12 : 0)
      const side = i % 2 ? 1 : -1
      note(pitch, i / 2, i % 4 ? 0.036 : 0.057, 0.025, 1.35, side * 0.25, 'strings')
      note(pitch, i / 2 + 0.75, 0.016, 0.04, 1.6, -side * 0.74)
    }
    note(notes[0], 4, 0.055, 0.65, 5, 0, 'strings')
  } else {
    const motif = [[4, 3, 2], [2, 4, 3], [3, 2, 4], [4, 2, 3]][pass]
    const answer = bar % 2 === 1
    const melody = bar === 7 ? [74, 72] : motif.map(i => notes[i] + 12)
    if (answer && bar !== 7) melody.reverse()
    melody.forEach((pitch, i) =>
      note(pitch, [0, 2.5, 4][i] + (answer ? 1 : 0), 0.047, 0.58, 6, 0.17, 'sine', 0.986))
  }
  return beats * beat
}

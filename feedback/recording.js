import { maxRecordingSeconds, recordingSampleRate } from '../feedback-limits.js'
import { encodeBase64 } from './base64.js'

export async function recordFeedback(signal) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } })
  const release = () => stream.getTracks().forEach(track => track.stop())
  if (signal.aborted) {
    release()
    signal.throwIfAborted()
  }
  let recorder
  try {
    recorder = new MediaRecorder(stream)
    recorder.start()
  } catch (error) {
    release()
    throw error
  }
  const chunks = []
  const stop = () => {
    if (recorder.state !== 'inactive') recorder.stop()
  }
  const result = new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(limit)
      signal.removeEventListener('abort', cancel)
      release()
    }
    const cancel = () => {
      stop()
      cleanup()
      reject(signal.reason)
    }
    const limit = setTimeout(stop, maxRecordingSeconds * 1000)
    recorder.addEventListener('dataavailable', event => {
      if (event.data.size) chunks.push(event.data)
    })
    recorder.addEventListener('stop', () => {
      cleanup()
      resolve(new Blob(chunks, { type: recorder.mimeType }))
    }, { once: true })
    recorder.addEventListener('error', () => {
      cleanup()
      reject(new Error('Recording failed'))
    }, { once: true })
    signal.addEventListener('abort', cancel, { once: true })
  })
  return { stop, result }
}

export function encodeWav(samples) {
  const buffer = new ArrayBuffer(44 + samples.length * 2)
  const view = new DataView(buffer)
  const writeTag = (offset, tag) => {
    for (let index = 0; index < 4; index += 1) view.setUint8(offset + index, tag.charCodeAt(index))
  }
  writeTag(0, 'RIFF')
  view.setUint32(4, buffer.byteLength - 8, true)
  writeTag(8, 'WAVE')
  writeTag(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, recordingSampleRate, true)
  view.setUint32(28, recordingSampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeTag(36, 'data')
  view.setUint32(40, samples.length * 2, true)
  for (let index = 0; index < samples.length; index += 1) {
    const sample = Math.max(-1, Math.min(1, samples[index]))
    view.setInt16(44 + index * 2, Math.round(sample * (sample < 0 ? 32768 : 32767)), true)
  }
  return new Uint8Array(buffer)
}

export async function encodeRecording(blob) {
  if (!blob.size) throw new Error('Empty recording')
  const audio = new AudioContext()
  let decoded
  try {
    decoded = await audio.decodeAudioData(await blob.arrayBuffer())
  } finally {
    await audio.close().catch(() => {})
  }
  const frames = Math.min(recordingSampleRate * maxRecordingSeconds, Math.floor(decoded.duration * recordingSampleRate))
  if (frames < recordingSampleRate / 4) throw new Error('Recording too short')
  const resampler = new OfflineAudioContext(1, frames, recordingSampleRate)
  const source = resampler.createBufferSource()
  source.buffer = decoded
  source.connect(resampler.destination)
  source.start()
  return encodeBase64(encodeWav((await resampler.startRendering()).getChannelData(0)))
}

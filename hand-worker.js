import { HandLandmarker } from '@mediapipe/tasks-vision'
import wasmLoaderPath from '@mediapipe/tasks-vision/vision_wasm_module_internal.js?url'
import wasmBinaryPath from '@mediapipe/tasks-vision/vision_wasm_module_internal.wasm?url'

let detector

self.onmessage = async ({ data }) => {
  const { image, time, options } = data
  try {
    if (options) {
      detector = await HandLandmarker.createFromOptions({ wasmLoaderPath, wasmBinaryPath }, options)
      self.postMessage({ ready: true })
      return
    }
    const { landmarks } = detector.detectForVideo(image, time)
    self.postMessage({ landmarks, time })
  } catch (error) {
    self.postMessage({ error: String(error) })
  } finally {
    image?.close()
  }
}

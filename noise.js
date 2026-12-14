import { Data3DTexture, LinearFilter, RepeatWrapping } from 'three'

// One 1 MiB lattice for the entire atlas. Four independent channels let a
// single filtered lookup supply a 3D displacement and a separate scalar.
let volume
export function noiseVolume() {
  if (volume) return volume
  const size = 64
  const data = new Uint8Array(4 * size ** 3)
  let state = 15731
  for (let i = 0; i < data.length; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    data[i] = state >>> 24
  }
  volume = new Data3DTexture(data, size, size, size)
  volume.wrapS = volume.wrapT = volume.wrapR = RepeatWrapping
  volume.minFilter = volume.magFilter = LinearFilter
  volume.needsUpdate = true
  return volume
}

export const noiseGLSL = `
  uniform highp sampler3D lattice;
  vec4 field(vec3 p) {
    vec3 f=fract(p);
    return textureLod(lattice,(floor(p)+f*f*(3.-2.*f)+.5)/64.,0.);
  }
`

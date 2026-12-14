import * as T from 'three'
import { MW } from './catalog.js'
import { makeBulge, makeDust } from './dust.js'

import { m31, milkyWay, structure } from './morphology.js'
export function createGalaxy(renderer, catalogue, uniforms) {
  const milky = catalogue.name === MW
  const targets = catalogue.stars.slice(0, -1)
  const root = new T.Group()
  let seed = milky ? 475 : 124
  const rand = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296
  const normal = () => Math.sqrt(-2 * Math.log(rand() || 0.01)) * Math.cos(rand() * 6.283185)
  const tracks = structure(milky)
  const unit = (milky ? milkyWay : m31).kpcPerUnit
  const cos = Math.cos(milkyWay.barAngle), sin = Math.sin(milkyWay.barAngle)
  function layer(count, kind) {
    const place = new Float32Array(count * 3),
      rgb = new Float32Array(count * 3)
    const size = new Float32Array(count)
    const cloud = kind === 'cloud'
    const mapped = kind === 'mapped'
    const deep = kind === 'deep'
    const glint = mapped || kind === 'distant'
    const sky = kind === 'sky' || kind === 'distant'
    for (let i = 0; i < count; i++) {
      let x = 0, y = 0, z = 0
      if (!sky && !mapped) {
        const population = rand()
        if (population < 0.1) {
          // A thick central bulge, elongated along the Galactic bar.
          const a = normal() * (milky ? milkyWay.barRadius * 0.42 : 1.6)
          const b = normal() * (milky ? 0.68 : 1.35)
          x = (a * cos + b * sin) / unit
          y = (b * cos - a * sin) / unit
          z = normal() * (milky ? 0.48 : 1.1) / unit
        } else if (population < (milky ? 0.36 : 0.31)) {
          let t
          do {
            t = tracks[Math.floor(rand() * tracks.length)]
          } while (rand() > t.intensity)
          x = t.x + normal() * t.width
          y = t.y + normal() * t.width
          z = normal() * 0.09 / unit
        } else {
          // Exponential surface density: include the radial area factor.
          let radius
          do {
            radius = (-(milky ? 2.7 : 5.3) * Math.log(rand() * rand())) / unit
          } while (radius > 70)
          const theta = rand() * 2 * Math.PI
          x = radius * Math.cos(theta)
          y = radius * Math.sin(theta)
          z = normal() * 0.3 / unit
        }
      }
      const r = Math.hypot(x, y)
      const s = rand()
      let color = r < 8 + rand() * 14 ? [1, 0.79, 0.59] : rand() < 0.23 ? [1, 0.84, 0.73] : [0.53, 0.73, 1]
      let power = (0.11 + 0.72 * s ** 4) * Math.min(1, 0.135 + r * 0.034)
      let scale = 0.048 + 0.142 * s ** 5
      if (cloud) {
        power = 0.007 + rand() * 0.015
        scale = 1 + rand() ** 2 * 6
        color = r < 10 + rand() * 9 ? [1, 0.68, 0.46] : [0.41, 0.6, 1]
      }
      if (sky) {
        x = (rand() - 0.5) * 530
        y = (rand() - 0.5) * 325
        z = -120 - rand() * 200
        scale = 0.048 + 0.29 * s ** 6
        power = 0.11 + rand() * 0.64
        color = rand() < 0.8 ? [0.57, 0.72, 1] : [1, 0.78, 0.59]
      }
      if (glint) {
        scale = (sky ? 1.4 : 1) * (1.5 + s ** 4 * 4)
        power = 0.7 + rand() * 0.76
      }
      if (mapped) {
        const star = targets[i]
        ;({ x, y, z } = star.point)
        color = star.color.clone().convertLinearToSRGB().toArray()
        scale = milky ? 0.004 + 0.024 * star.brightness ** 1.4 : 0.42 + 2.5 * star.brightness ** 4
        power = milky ? 0.24 + 0.6 * star.brightness : 0.27 + 0.94 * star.brightness
        // Keep distant survey targets visible at map scale without
        // merging all nearby stars into a single bright patch at the Sun.
        if (star.survey) {
          scale = 0.42 + 0.42 * star.brightness + 2.1 * s ** 12
          const edge = T.MathUtils.smoothstep(Math.hypot(x, y), 44, 68)
          power = (0.29 + 0.45 * s) * (1 - 0.75 * edge)
        }
      }
      if (deep) {
        scale *= 0.38
        power = 0.22 + 0.68 * s ** 4
        // Resolve part of the diffuse light into small associations around
        // catalog stars. The same members stay together as the disk turns.
        if (!milky && i % 2 === 0) {
          const { point } = targets[(i / 2) % targets.length]
          const width = 0.08 + rand() ** 2 * 0.82
          x = point.x + normal() * width
          y = point.y + normal() * width
          z = point.z + normal() * width
        }
      }
      place.set([x, y, z], i * 3)
      rgb.set(
        color.map((c) => c * power),
        i * 3,
      )
      size[i] = scale
    }
    const geo = new T.BufferGeometry()
    geo.setAttribute('position', new T.BufferAttribute(place, 3))
    geo.setAttribute('rgb', new T.BufferAttribute(rgb, 3))
    geo.setAttribute('size', new T.BufferAttribute(size, 1))
    return new T.Points(
      geo,
      new T.ShaderMaterial({
        uniforms,
        transparent: true,
        depthWrite: false,
        blending: T.AdditiveBlending,
        vertexShader: `
        attribute vec3 rgb;
        attribute float size;
        uniform float resolution, detail;
        uniform vec2 viewport;
        varying vec3 tint;
        varying vec2 centre;
        varying float diameter;
        void main(){
          vec4 mv=modelViewMatrix*vec4(position,1.);
          gl_Position=projectionMatrix*mv;
          float px=size*resolution/max(.001,-mv.z);
          centre=(.5+.5*gl_Position.xy/gl_Position.w)*viewport;
          diameter=clamp(px,1.35,${mapped ? (milky ? '13.+31.*smoothstep(.003,.03,size)' : '15.+32.*smoothstep(.4,2.9,size)') : glint ? '105.' : cloud ? '110.' : deep ? '3.5' : '6.'});
          gl_PointSize=max(5.,diameter+1.);
          tint=rgb*min(1.,px/1.35);
          ${deep ? 'tint*=detail;' : ''}
          ${mapped && milky ? 'tint*=smoothstep(.4,2.,px);' : ''}
          ${cloud ? 'tint*=1.-.82*detail;' : ''}
          ${!sky ? (mapped ? `tint*=smoothstep(0.,${catalogue.unit * 6},-mv.z);` : 'tint*=smoothstep(0.,3.,-mv.z);') : ''}
        }`,
        fragmentShader: `
        varying vec3 tint;
        varying vec2 centre;
        varying float diameter;
        uniform float fade;
        // Convolve each luminous point with a pixel-sized footprint.
        // Preserve integrated light as the centre travels between pixels.
        float glow(float r2,float variance) {
          float filtered=variance+.85;
          return exp(-r2/filtered)*(variance/filtered);
        }
        void main(){
          vec2 p=gl_FragCoord.xy-centre;
          float d=dot(p,p);
          float area=diameter*diameter;
          ${
            glint
              ? `
          float light=2.1*glow(d,area/600.)+.39*glow(d,area/138.)+.12*glow(d,area/22.);
          gl_FragColor=vec4(tint,light*${sky ? '(.65+.35*fade)' : 'fade'});`
              : `
          gl_FragColor=vec4(tint,${sky ? '(.55+.45*fade)' : 'fade'}*glow(d,area/${cloud ? '20.' : '14.'}));`
          }
        }`,
      }),
    )
  }
  root.add(makeDust(renderer, uniforms, milky, tracks), layer(4800, 'cloud'), layer(152000, 'stars'))
  if (!milky) root.add(makeBulge(uniforms))
  const beacons = layer(targets.length, 'mapped')
  const deep = layer(240000, 'deep')
  root.add(beacons, deep)
  function setDetail(scale) {
    uniforms.detail.value = T.MathUtils.smoothstep(Math.log2(scale), 0.65, 2.8)
    deep.visible = uniforms.detail.value > 0
  }
  const sky = new T.Group()
  if (!milky) sky.add(layer(16000, 'sky'), layer(240, 'distant'))
  function extinguish(star) {
    const i = star.index
    if (!star.event || targets[i] !== star) return
    const tint = beacons.geometry.getAttribute('rgb')
    tint.setXYZ(i, 0, 0, 0)
    tint.addUpdateRange(i * 3, 3)
    tint.needsUpdate = true
  }
  return { ...catalogue, root, sky, extinguish, setDetail }
}

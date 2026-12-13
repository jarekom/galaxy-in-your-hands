import * as T from 'three'
import { randomStream } from './planet-data.js'
import { shellRadius } from './stellar-events.js'
import { formationAt, growth } from './formation.js'

function particles(count, uniforms, vertexShader) {
  const seeds = randomStream('dust')
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.BufferAttribute(Float32Array.from({ length: count * 3 }, seeds), 3))
  const cloud = new T.Points(
    geometry,
    new T.ShaderMaterial({
      uniforms,
      vertexShader,
      fragmentShader: `
      varying vec4 colour;
      void main() {
        vec2 q = gl_PointCoord * 2. - 1.;
        gl_FragColor = vec4(colour.rgb, colour.a * exp(-3.6 * dot(q,q)));
      }`,
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
    }),
  )
  cloud.frustumCulled = false
  return cloud
}

// Layers sit on either side of the orbital midplane. The changing thickness,
// orbiting grains and excavated gaps all use the local coordinates of the planets.
export function createDisk(worlds, detail, reduced) {
  const object = new T.Group()
  const motion = { value: 0 }
  const stage = { value: new T.Vector3() }
  const lanes = Array.from({ length: 8 }, (_, i) => new T.Vector2(worlds[i]?.orbit ?? -2, 0))
  const plane = new T.PlaneGeometry(7.8, 7.8)
  for (const side of detail ? [-1, 0, 1] : [0]) {
    const layer = new T.Mesh(
      plane,
      new T.ShaderMaterial({
        uniforms: { stage, motion, height: { value: side }, lanes: { value: lanes } },
        vertexShader: `
        varying vec2 p;
        void main() {
          p = position.xy;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
        }`,
        fragmentShader: `
        uniform float motion, height;
        uniform vec3 stage;
        uniform vec2 lanes[8];
        varying vec2 p;
        float hash(vec2 x) {
          vec3 u = fract(x.xyx * vec3(.1031,.11369,.13787));
          u += dot(u,u.yzx+19.19);
          return fract((u.x+u.y)*u.z);
        }
        float cloud(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          f = f*f*(3.-2.*f);
          return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
                     mix(hash(i+vec2(0,1)),hash(i+vec2(1)),f.x),f.y);
        }
        float gas(vec2 p) {
          mat2 m = mat2(1.6,1.2,-1.2,1.6);
          float v = .53*cloud(p);
          p = m*p; v += .27*cloud(p);
          p = m*p; v += .14*cloud(p);
          return v+.06*cloud(m*p);
        }
        void main() {
          float r = length(p);
          if (r>3.85) discard;
          float collapse = stage.x;
          float thin = stage.y;
          float omega = .54/pow(.28+r,1.5);
          float angle = atan(p.y,p.x) - motion * omega;
          vec2 dir = p / max(.01,r);
          float offset = .19 * height;
          float eddy = gas(p*2.4+offset+dir*motion*.14);
          float radial = r+.61*(eddy-.5)*(1.-.97*collapse);
          float inflow = 1.4 * exp(-motion*.17);
          float broad = gas(vec2(4.*(radial-inflow),0.) + vec2(cos(angle),sin(angle))*1.6 + offset);
          float filament = gas(vec2(52.*radial+2.*broad,2.)+vec2(cos(angle),sin(angle))*4.5);
          float dust = gas(16.*p+filament*1.6+offset);
          float gap = 1.;
          for (int i=0; i<8; i++) {
            float dr = abs(radial-lanes[i].x);
            float open = lanes[i].y;
            gap *= 1.-open*(1.-smoothstep(.04,.16,dr))*.95;
          }
          float edge = 1.-smoothstep(2.48,3.58,radial+.48*(broad-.5));
          float clear = smoothstep(.12+.49*thin,.48+.75*thin,radial+.08*eddy);
          float lane = mix(.68,1.15,smoothstep(.29,.66,filament));
          float shadow = mix(.74,.18+.82*smoothstep(.31,.62,broad+.18*(dust-.5)),collapse);
          float knots = .49*broad+.28*dust+.23*eddy;
          float density = pow(max(.0,knots*1.9-.37),1.7) * edge * mix(.55,1.,clear);
          density *= mix(1.,clear,thin) * gap * lane;
          float warmth = exp(-radial*.65);
          vec3 cool = mix(vec3(.11,.19,.4),vec3(.57,.72,.91),knots);
          vec3 warm = mix(vec3(.66,.18,.08),vec3(1.3,.68,.4),knots);
          vec3 rgb = mix(cool,warm,smoothstep(.19,.64,warmth+.14*collapse));
          rgb *= (.69+warmth*1.58) * shadow;
          rgb += vec3(1.,.57,.22)*exp(-r*1.85)*(.52+collapse);
          float fade = stage.z;
          float layer = height==0. ? 1. : .39*(1.-thin);
          gl_FragColor = vec4(rgb,min(.96,density*1.16)*layer*fade);
        }`,
        side: T.DoubleSide,
        forceSinglePass: true,
        transparent: true,
        depthWrite: false,
      }),
    )
    layer.renderOrder = 24 + side
    object.add(layer)
  }
  const grains = particles(
    detail ? 14500 : 2400,
    { stage, motion },
    `
    uniform float motion;
    uniform vec3 stage;
    varying vec4 colour;
    void main() {
      float feed = stage.x;
      float r = .29+3.15*position.x;
      float stream = .5+.5*sin(position.y*18.85+position.x*13.);
      float flow = fract(position.x+position.z-motion*.065);
      if (position.z>.76) r = .24+3.1*flow;
      float a = 6.283*position.y + motion*.79/pow(.28+r,1.5);
      float z = (position.z-.5)*(.12+1.9*(1.-feed))*(.36+.24*r);
      vec3 point = vec3(r*cos(a), r*sin(a), z);
      float heat = exp(-r*.86);
      float glow = (.12+.56*stream)*(.46+1.3*heat)*stage.z;
      colour = vec4(mix(vec3(.74,.84,1.),vec3(1.,.59,.32),min(1.,heat*2.)),glow);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(point,1.);
      gl_PointSize = 1.1+2.2*stream*position.z+1.4*heat;
    }`,
  )
  grains.renderOrder = 26
  object.add(grains)
  return {
    object,
    update(seconds) {
      const { feed, thin, fade } = formationAt(seconds)
      stage.value.set(feed, thin, fade)
      motion.value = reduced ? 0 : Math.max(0, seconds)
      lanes.forEach((lane, i) => {
        lane.y = growth(seconds, i)
      })
      for (const layer of object.children) {
        if (layer.isMesh) layer.position.z = layer.material.uniforms.height.value * (0.04 + 0.28 * (1 - feed))
      }
    },
  }
}

export function createShock() {
  const material = new T.ShaderMaterial({
    transparent: true,
    blending: T.AdditiveBlending,
    depthWrite: false,
    uniforms: { strength: { value: 0 } },
    vertexShader: `
      varying float rim;
      varying vec3 dir;
      void main() {
        rim = abs(normalize(normalMatrix * normal).z);
        dir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
      }`,
    fragmentShader: `
      varying float rim;
      varying vec3 dir;
      uniform float strength;
      void main() {
        float strand = .5+.5*sin(94.*rim+7.*sin(dir.y*26.)+4.*sin(39.*dir.x));
        vec3 colour = mix(vec3(.46,.69,1.),vec3(1.,.46,.26),strand);
        gl_FragColor = vec4(colour, strength*exp(-rim*4.)*(.35+.65*strand));
      }`,
  })
  const object = new T.Mesh(new T.SphereGeometry(1, 96, 64), material)
  object.renderOrder = 33
  return {
    object,
    update(event, time) {
      const radius = shellRadius(event, time)
      object.scale.setScalar(radius)
      object.visible = radius > 0.02 && radius < 5
      material.uniforms.strength.value = 0.66 * (1 - T.MathUtils.smoothstep(radius, 3, 5))
    },
  }
}

export function createFragments(tidal, detail) {
  const uniforms = { elapsed: { value: 0 }, tidal: { value: tidal } }
  const object = particles(
    detail ? 420 : 100,
    uniforms,
    `
    uniform float elapsed;
    uniform bool tidal;
    varying vec4 colour;
    void main(){
      float spread = max(elapsed,0.);
      float signY = position.y>.5 ? 1. : -1.;
      float f = position.x;
      float angle = position.z*6.283;
      vec3 delta = normalize(position-.5) * (.4+f*(1.+spread*3.4));
      if (tidal) {
        float d = (.55+f*2.6)*clamp(elapsed+2.,0.,2.) + spread*1.45;
        delta = vec3(signY*d*(1.-.084*d),signY*.135*d*d,0.);
        delta += (.1+.36*spread+.26*f)*vec3(sin(angle),cos(angle),sin(2.*angle));
      } else delta.x += spread*2.;
      float alpha = (1.-smoothstep(.35,3.5,elapsed))*(tidal ? smoothstep(-2.,-.4,elapsed) : 1.);
      colour = vec4(mix(vec3(1.,.25,.05),vec3(1.,.89,.6),position.z),alpha);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(delta,1.);
      gl_PointSize = 1.4+position.y*3.;
    }`,
  )
  object.renderOrder = 34
  return {
    object,
    update(elapsed) {
      uniforms.elapsed.value = elapsed
    },
  }
}

export function disposeEffect(effect) {
  effect.object.removeFromParent()
  effect.object.traverse((child) => {
    child.geometry?.dispose()
    child.material?.dispose()
  })
}

import * as T from 'three'
import { randomStream } from './planet-data.js'
import { shellRadius } from './stellar-events.js'
import { formationAt, accretedSize } from './formation.js'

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
  const stage = { value: new T.Vector4() }
  const lanes = Array.from({ length: 8 }, () => new T.Vector4(-2, 0, 0, 0))
  const reservoirs = { value: lanes }
  const plane = new T.PlaneGeometry(7.8, 7.8)
  for (const side of detail ? [-1, 0, 1] : [0]) {
    const layer = new T.Mesh(
      plane,
      new T.ShaderMaterial({
        uniforms: { stage, motion, height: { value: side }, lanes: reservoirs },
        vertexShader: `
        varying vec2 p;
        void main() {
          p = position.xy;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
        }`,
        fragmentShader: `
        uniform float motion, height;
        uniform vec4 stage, lanes[8];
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
          float omega = .7854/pow(max(.45,r),1.5);
          float angle = atan(p.y,p.x) - motion * omega;
          vec2 dir = p / max(.01,r);
          float offset = .19 * height;
          float eddy = gas(p*2.4+offset+dir*motion*.14);
          float radial = r+.61*(eddy-.5)*(1.-.97*collapse);
          float inflow = 1.4 * exp(-motion*.17);
          float broad = gas(vec2(4.*(radial-inflow),0.) + vec2(cos(angle),sin(angle))*1.6 + offset);
          float filament = gas(vec2(52.*radial+2.*broad,2.)+vec2(cos(angle),sin(angle))*4.5);
          float dust = gas(16.*p+filament*1.6+offset);
          float gap = 1., ridge = 0.;
          for (int i=0; i<8; i++) {
            float dr = abs(radial-lanes[i].x);
            float open = lanes[i].y;
            ridge += lanes[i].z * exp(-55.*dr*dr)*(1.-open);
            gap *= 1.-open*(1.-smoothstep(.04,.16,dr))*.95;
          }
          float edge = 1.-smoothstep(2.48,3.58,radial+.48*(broad-.5));
          float clear = smoothstep(.12+.49*thin,.48+.75*thin,radial+.08*eddy);
          float lane = mix(.68,1.15,smoothstep(.29,.66,filament));
          float shadow = mix(.74,.18+.82*smoothstep(.31,.62,broad+.18*(dust-.5)),collapse);
          float knots = .49*broad+.28*dust+.23*eddy;
          float density = pow(max(.0,knots*1.9-.37),1.7) * edge * mix(.55,1.,clear);
          density *= mix(1.,clear,thin) * gap * lane * (.7 + 1.8*ridge*collapse);
          float warmth = exp(-radial*.65);
          vec3 cool = mix(vec3(.11,.19,.4),vec3(.57,.72,.91),knots);
          vec3 warm = mix(vec3(.66,.18,.08),vec3(1.3,.68,.4),knots);
          vec3 rgb = mix(cool,warm,smoothstep(.19,.64,warmth+.14*collapse));
          rgb *= (.69+warmth*1.58) * shadow;
          rgb += vec3(1.,.57,.22)*exp(-r*1.85)*(.52+collapse);
          rgb += vec3(1.,.82,.62)*stage.w*exp(-.6*r)*2.;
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
    { stage, motion, lanes: reservoirs },
    `
    uniform float motion;
    uniform vec4 stage, lanes[8];
    varying vec4 colour;
    void main() {
      float feed = stage.x;
      float r = .29+3.15*position.x;
      float stream = .5+.5*sin(position.y*18.85+position.x*13.);
      float flow = fract(position.x+position.z-motion*.065);
      if (position.z>.76) r = .24+3.1*flow;
      float a = 6.283*position.y + motion*.7854/pow(max(.45,r),1.5);
      float z = (position.z-.5)*(.12+1.9*(1.-feed))*(.36+.24*r);
      float visible = 1.;
      float capture = 0.;
      // Differential rotation carries grains past each embryo. Nearby
      // material curls into a co-moving wake as its feeding zone empties.
      for(int i=0; i<8; i++){
        vec4 lane = lanes[i];
        float d = abs(r-lane.x);
        if(d>.26) continue;
        float supply = 1.-smoothstep(.055,.26,d);
        float lag = atan(sin(a-lane.w),cos(a-lane.w));
        float pull = supply*smoothstep(.0,.4,lane.y)*(1.-smoothstep(.0,1.15,abs(lag)));
        r = mix(r,lane.x,pull);
        a -= lag*pull;
        z *= 1.-pull;
        capture = max(capture,pull);
        visible *= (1.+lane.z*supply*feed)*(1.-supply*lane.y);
      }
      vec3 point = vec3(r*cos(a), r*sin(a), z);
      float curl = 6.283*position.z+motion*3.;
      point.xy += capture*(1.-capture)*.46*vec2(cos(curl),sin(curl));
      float heat = exp(-r*.86);
      float glow = (.12+.56*stream)*(.46+1.3*heat)*stage.z;
      colour = vec4(mix(vec3(.74,.84,1.),vec3(1.,.59,.32),min(1.,heat*2.)),glow*visible*(1.+3.*capture));
      gl_Position = projectionMatrix * modelViewMatrix * vec4(point,1.);
      gl_PointSize = 1.5+2.6*stream*position.z+1.4*heat+3.*capture;
    }`,
  )
  grains.renderOrder = 26
  object.add(grains)
  return {
    object,
    update(seconds, bodies) {
      const { feed, thin, fade, flare } = formationAt(seconds)
      stage.value.set(feed, thin, fade, reduced ? 0 : flare)
      motion.value = reduced ? 0 : Math.max(0, seconds)
      lanes.forEach((lane, i) => {
        const w = worlds[i]
        if (!w || w.lost) return lane.set(-2, 0, 0, 0)
        const p = bodies[i].planet.position
        lane.set(w.orbit, accretedSize(seconds, w), w.densityPeak, reduced ? 0 : Math.atan2(p.y, p.x))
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

// The shock expands in the tangent plane. Fast incandescent dust in the
// curtain fades before the slower, tumbling chunks cool and fall back.
export function createImpact(detail) {
  const object = new T.Group()
  const elapsed = { value: 0 }
  const curtain = particles(
    detail ? 520 : 145,
    { elapsed },
    `
    uniform float elapsed;
    varying vec4 colour;
    void main(){
      float t=max(0.,elapsed-.15*position.x);
      float a=6.283185*position.y;
      float speed=.65+4.8*position.z*position.z;
      float r=speed*t/(1.+.56*t);
      vec3 p=vec3(r*cos(a),r*sin(a),t*(position.x*3.-1.5)-.43*t*t);
      gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
      gl_PointSize=(1.3+3.8*position.x)/(1.+t);
      vec3 hot=mix(vec3(1.,.21,.028),vec3(1.,.94,.73),exp(-2.4*t)*position.z);
      colour=vec4(hot,1.-smoothstep(.2,1.25+2.*position.x,t));
    }`,
  )
  const flash = new T.Mesh(
    new T.SphereGeometry(1, 40, 24),
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
      uniforms: { elapsed },
      vertexShader: `varying float face;
      void main(){
        face=abs((normalMatrix*normal).z)/length(normalMatrix*normal);
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
      fragmentShader: `uniform float elapsed; varying float face;
      void main(){
        float shell=pow(1.-face,3.)*exp(-3.8*elapsed);
        float core=exp(-8.*elapsed)*face*face;
        gl_FragColor=vec4(vec3(1.,.39,.095)*shell*2.+vec3(1.,.88,.61)*core*5.,1.);
      }`,
    }),
  )
  const count = detail ? 42 : 14
  const rocks = new T.InstancedMesh(
    new T.DodecahedronGeometry(1),
    new T.MeshBasicMaterial({ color: 0xffb584, transparent: true }),
    count,
  )
  rocks.frustumCulled = false
  const part = new T.Object3D()
  flash.renderOrder = 34
  curtain.renderOrder = 35
  rocks.renderOrder = 36
  object.add(flash, curtain, rocks)
  return {
    object,
    update(t) {
      elapsed.value = t
      flash.scale.setScalar(0.45 + 2.7 * t)
      flash.visible = t < 1.3
      rocks.material.opacity = 1 - T.MathUtils.smoothstep(t, 1.2, 3.5)
      rocks.material.color.setRGB(0.28 + 0.72 * Math.exp(-2 * t), 0.17 + 0.38 * Math.exp(-3 * t), 0.1)
      for (let i = 0; i < count; i++) {
        const angle = i * 2.4 + t * 0.24
        const radius = (t * (1.2 + (2.1 * (i % 7)) / 7)) / (1 + 0.28 * t)
        part.position.set(
          radius * Math.cos(angle),
          radius * Math.sin(angle),
          t * (Math.cos(12 * i) - 0.28 * t),
        )
        part.rotation.set(i + 3 * t, 2 * i + 4 * t, i - 2 * t)
        const s = 0.025 + (0.078 * (i % 5)) / 5
        part.scale.set(s * 1.3, s * 0.75, s)
        part.updateMatrix()
        rocks.setMatrixAt(i, part.matrix)
      }
      rocks.instanceMatrix.needsUpdate = true
    },
  }
}

export function createFragments(detail) {
  const uniforms = { elapsed: { value: 0 } }
  const object = particles(
    detail ? 420 : 100,
    uniforms,
    `
    uniform float elapsed;
    varying vec4 colour;
    void main(){
      float spread = max(elapsed,0.);
      float f = position.x;
      vec3 delta = normalize(position-.5) * (.4+f*(1.+spread*3.4));
      delta.x += spread*2.;
      float alpha = 1.-smoothstep(.35,3.5,elapsed);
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

// Local +x points away from the hole. Material from the near side falls
// ahead of the planet, while the far tidal tail lags behind.
export function createStream(detail, gas) {
  const uniforms = {
    elapsed: { value: 0 },
    distanceToHole: { value: 0 },
    size: { value: 1 },
    gas: { value: gas },
  }
  const object = particles(
    detail ? (gas ? 1600 : 340) : 100,
    uniforms,
    `
    uniform float elapsed, distanceToHole, size;
    uniform bool gas;
    varying vec4 colour;
    void main() {
      float t = clamp((elapsed + 2.6 - position.x*3.1)/2.85,0.,1.);
      float side = position.y > .72 ? 1. : -1.;
      float w = position.z*6.283;
      float r = distanceToHole + side * (size + (side<0. ? distanceToHole*.88 : 5.)*t);
      float angle = -side*t*t*(side<0. ? 2.25 : .57);
      vec3 delta = vec3(r*cos(angle)-distanceToHole,r*sin(angle),0.);
      delta += (.14+.51*t)*vec3(sin(w),cos(w),sin(2.*w))*(.4+position.y);
      float opacity = smoothstep(.0,.11,t)*(1.-smoothstep(.57,1.,t))*(1.-smoothstep(2.,3.5,elapsed));
      vec3 hot = mix(vec3(1.,.28,.04),vec3(1.,.85,.52),position.z);
      colour = vec4(gas ? mix(vec3(.25,.57,.99),hot,t*1.5) : hot,opacity*(gas ? .11 : .72));
      gl_Position = projectionMatrix*modelViewMatrix*vec4(delta,1.);
      gl_PointSize = gas ? 6.+position.y*9. : 1.5+position.y*3.;
    }`,
  )
  object.renderOrder = 34
  const count = detail ? 48 : 14
  const rocks = gas
    ? null
    : new T.InstancedMesh(
        new T.DodecahedronGeometry(1),
        new T.MeshBasicMaterial({ color: 0xdf9673, transparent: true }),
        count,
      )
  const fragment = new T.Object3D()
  if (rocks) {
    rocks.frustumCulled = false
    rocks.renderOrder = 35
    object.add(rocks)
  }
  return {
    object,
    update({ elapsed, size }, distance) {
      uniforms.elapsed.value = elapsed
      uniforms.size.value = size
      uniforms.distanceToHole.value = distance
      if (!rocks) return
      rocks.material.opacity = 1 - T.MathUtils.smoothstep(elapsed, 2, 3.5)
      for (let i = 0; i < count; i++) {
        const t = T.MathUtils.clamp((elapsed + 2.6 - (3.1 * i) / count) / 3.1, 0, 1)
        const side = i % 3 ? -1 : 1
        const angle = -side * t * t * (side < 0 ? 1.75 : 0.52)
        const radius = distance + side * (size + t * (side < 0 ? distance * 0.84 : 4))
        fragment.position.set(
          radius * Math.cos(angle) - distance,
          radius * Math.sin(angle),
          0.42 * Math.sin(i * 3.7),
        )
        fragment.rotation.set(i + t * 4, t * 6, i * 5)
        const width = (0.1 + 0.09 * Math.cos(i * 21)) * Math.sin(Math.PI * t) ** 0.4
        fragment.scale.set(width * 1.5, width, width * 0.76)
        fragment.updateMatrix()
        rocks.setMatrixAt(i, fragment.matrix)
      }
      rocks.instanceMatrix.needsUpdate = true
    },
  }
}

export function disposeEffect(effect) {
  effect.object.removeFromParent()
  effect.object.traverse((child) => {
    child.geometry?.dispose()
    child.material?.dispose()
    if (child.isInstancedMesh) child.dispose()
  })
}

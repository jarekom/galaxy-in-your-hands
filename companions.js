import * as T from 'three'
import { eccentricAnomaly } from './orbits.js'
import { createStar } from './star.js'
import { randomStream } from './planet-data.js'
import { noiseGLSL, noiseVolume } from './noise.js'

const tau = Math.PI * 2
const orange = new T.Color('#ffac61')
const red = new T.Color('#ff7045')
const yellow = new T.Color('#ffdb94')

// Both bodies share one relative orbit. Only the displayed separation is
// compressed. Betelgeuse's uncertain mass ratio is illustrative.
export function binaryOffset(pair, mass, cycles) {
  const e = pair.e ?? 0
  const angle = eccentricAnomaly(0.7 + tau * cycles, e)
  const x = pair.separation * (Math.cos(angle) - e)
  const y = pair.separation * Math.sqrt(1 - e * e) * Math.sin(angle)
  const fraction = pair.wake ? 0.06 : pair.secondary / ((pair.primary ?? mass) + pair.secondary)
  return { x, y, fraction }
}

function dustDisk() {
  return new T.Mesh(new T.PlaneGeometry(1.34, 1.34), new T.ShaderMaterial({
    transparent: true, depthWrite: false, side: T.DoubleSide, forceSinglePass: true,
    blending: T.AdditiveBlending,
    uniforms: { lattice: { value: noiseVolume() }, time: { value: 0 }, fade: { value: 0 } },
    vertexShader: `
      varying vec2 p;
      void main(){
        p=position.xy;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader: `
      ${noiseGLSL}
      varying vec2 p;
      uniform float time,fade;
      float ring(float x){return exp(-x*x);}
      void main(){
        float r=length(p);
        if(r>.67 || r<.06) discard;
        float a=atan(p.y,p.x)-time*.055+4.*log(r);
        vec2 dir=vec2(cos(a),sin(a));
        vec4 cloud=field(vec3(dir*4.,r*31.));
        float d=r+.018*(cloud.r-.5)+.006*sin(2.*a);
        float dust=field(vec3(dir*19.,d*126.)+cloud.rgb*1.5).r;
        float grains=field(vec3(dir*74.,d*260.)).r;
        float band=.7*ring((d-.51)/.033)+.28*ring((d-.54)/.071)
          +.42*ring((d-.14)/.047)+.09*ring((d-.36)/.13);
        float light=band*(.26+cloud.g*.58+dust*dust+grains*.37);
        vec3 color=mix(vec3(.52,.19,.12),vec3(1.,.66,.32),dust);
        gl_FragColor=vec4(color,fade*light*smoothstep(.06,.1,r)*(1.-smoothstep(.58,.67,r)));
      }`,
  }))
}

// Streamlines in the co-rotating plane. Gas fans out from the donor and
// curls into the disk. A trailing plume illustrates Betelgeuse's wake.
function wind() {
  const seeds = new Float32Array(9400 * 3)
  const draw = randomStream('stellar wind')
  for (let i = 0; i < seeds.length; i++) seeds[i] = draw()
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.BufferAttribute(seeds, 3))
  const points = new T.Points(geometry, new T.ShaderMaterial({
    transparent: true, depthWrite: false, blending: T.AdditiveBlending,
    uniforms: { time: { value: 0 }, fade: { value: 0 }, wake: { value: false } },
    vertexShader: `
      uniform float time,fade;
      uniform bool wake;
      varying vec4 light;
      void main(){
        vec3 seed=fract(position);
        float f=fract(seed.x+time*(wake?.09:.29)*(.86+.24*seed.y));
        float a=6.283*seed.z;
        float width=seed.y*(.025+.17*(1.-f));
        vec3 p;
        if(wake){
          float trail=-3.9*f+.65*f*sin(a);
          p=vec3(vec2(cos(trail),sin(trail))*(1.+f*(.22+.64*seed.y)),f*.29*cos(a));
          light=vec4(1.,.29,.08,.23*(1.-f)*(1.-f));
        }else{
          float bend=f*f*3.7;
          p=vec3(1.-(1.-f)*cos(bend),-(1.-f)*sin(bend)+width*cos(a),width*sin(a));
          light=vec4(mix(vec3(.34,.66,1.),vec3(1.,.46,.14),f),.5*(1.-seed.y*.85)*smoothstep(.1,.28,f));
        }
        light.a*=fade;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
        gl_PointSize=2.+3.*seed.y;
      }`,
    fragmentShader: `
      varying vec4 light;
      void main(){
        vec2 p=gl_PointCoord-.5;
        gl_FragColor=vec4(light.rgb,light.a*exp(-14.*dot(p,p)));
      }`,
  }))
  points.frustumCulled = false
  return points
}

export function createCompanions() {
  const object = new T.Group()
  const secondary = createStar(), tertiary = createStar()
  const disk = dustDisk(), gas = wind()
  object.add(secondary.object, tertiary.object, disk, gas)
  const plane = new T.Quaternion(), tilt = new T.Euler(), axis = new T.Vector3(0, 0, 1)
  const direction = new T.Vector3(), turn = new T.Quaternion()
  function update(star, system, unit, reveal, view, time, reduced) {
    const feature = star?.feature
    object.visible = !!feature && reveal > 0
    if (!object.visible) return
    const pair = feature.binary
    disk.visible = !!feature.disk
    secondary.object.visible = !!pair
    tertiary.object.visible = !!pair?.triple
    gas.visible = !!(pair?.hole || pair?.wake)
    const primary = star.fx.object
    object.position.copy(primary.position)
    object.scale.setScalar(unit)
    plane.setFromEuler(tilt.set(-0.63 + view.y, 0, 0.25, 'ZXY'))
      .multiply(turn.setFromAxisAngle(axis, view.x))
    const clock = reduced ? 0 : time
    if (disk.visible) {
      disk.quaternion.copy(plane)
      disk.material.uniforms.time.value = clock
      disk.material.uniforms.fade.value = reveal
    }
    if (!pair) return
    const n = system.dynamics
    const cycles = reduced ? 0 : n ? n.elapsed * n.rate / pair.days : time / (pair.triple ? 36 : 24)
    const { x, y, fraction } = binaryOffset(pair, star.mass, cycles)
    direction.set(x, y, 0).applyQuaternion(plane)
    primary.position.addScaledVector(direction, -fraction * unit)
    primary.scale.setScalar(pair.radii[0] * unit * reveal)
    secondary.object.position.copy(direction).multiplyScalar(1 - fraction)
    secondary.object.scale.setScalar(pair.radii[1] * reveal)
    secondary.update({ id: feature.name + ' B', time, age: 10, view, reduced,
      mode: pair.hole ? 'collapse' : 'star', color: pair.triple ? orange : pair.wake ? yellow : red })
    if (pair.triple) {
      const angle = 0.45 + tau * cycles * 79.9 / 550000
      tertiary.object.position.set(.37 * Math.cos(angle), .37 * Math.sin(angle), .05).applyQuaternion(plane)
      tertiary.object.scale.setScalar(.016 * reveal)
      tertiary.update({ id: 'Proxima Centauri', time, age: 10, mode: 'star', color: red, view, reduced })
    }
    if (gas.visible) {
      gas.position.copy(direction).multiplyScalar(-fraction)
      gas.scale.setScalar(direction.length())
      gas.quaternion.copy(plane).multiply(turn.setFromAxisAngle(axis, Math.atan2(y, x)))
      gas.material.uniforms.time.value = clock
      gas.material.uniforms.fade.value = reveal
      gas.material.uniforms.wake.value = !!pair.wake
    }
  }
  return { object, update }
}

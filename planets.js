import * as T from 'three'
import { eccentricAnomaly, orbitalPhase, spinAngle } from './orbits.js'
import { changedPosition, eventTime } from './stellar-events.js'
import { diskTilt, formationAt, growth } from './formation.js'
import { available } from './session.js'
import { createDisk, createFragments, createShock, disposeEffect } from './debris.js'

const globe = new T.SphereGeometry(1, 96, 64)
const loader = new T.TextureLoader()
const textures = new Map()
function surfaceMap(name) {
  if (!name) return null
  if (!textures.has(name)) textures.set(name, loader.load('/solar/' + name + '.jpg'))
  return textures.get(name)
}
const path = new T.BufferGeometry().setFromPoints(
  Array.from(
    { length: 192 },
    (_, i) => new T.Vector3(Math.cos((i * Math.PI) / 96), Math.sin((i * Math.PI) / 96), 0),
  ),
)
const band = new T.RingGeometry(1.22, 2.26, 160)
const rings = new T.ShaderMaterial({
  transparent: true,
  side: T.DoubleSide,
  depthWrite: false,
  forceSinglePass: true,
  vertexShader: `varying vec2 p;void main(){p=position.xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
  fragmentShader: `varying vec2 p;void main(){
    float r=length(p);
    float a=smoothstep(1.21,1.65,r)*(.64+.11*sin(110.*r)+.08*sin(214.*r));
    a*=smoothstep(.015,.045,abs(r-1.94))*(1.-.41*smoothstep(1.93,2.1,r));
    gl_FragColor=vec4(vec3(.94,.83,.65),a);
  }`,
})
const track = new T.LineBasicMaterial({
  color: 0xb0cfee,
  transparent: true,
  opacity: 0.17,
  depthWrite: false,
})
const surfaceDamage = {
  'Possible atmosphere loss': 0.36,
  'Severe heating': 0.68,
  'Possible breakup': 0.9,
}

// Generate surface detail in body coordinates, but compute the phase from
// the direction to the host star in view space.
function atmosphere(detail) {
  return new T.ShaderMaterial({
    transparent: true,
    uniforms: {
      globeMap: { value: null },
      mapped: { value: false },
      lightDir: { value: new T.Vector3() },
      tint: { value: new T.Color() },
      detail: { value: detail },
      inspecting: { value: false },
      light: { value: 1 },
      heat: { value: 0 },
      damage: { value: 0 },
      bands: { value: false },
      veil: { value: false },
      seed: { value: 0 },
      ice: { value: 0 },
      haze: { value: 0 },
    },
    vertexShader: `
      varying vec3 surface, norm;
      varying vec2 coord;
      void main() {
        coord = uv;
        surface = position;
        norm = normalMatrix * normal;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      uniform vec3 tint, lightDir;
      uniform bool bands, veil, mapped, detail, inspecting;
      uniform float seed, ice, haze, light, heat, damage;
      uniform sampler2D globeMap;
      varying vec3 surface, norm;
      varying vec2 coord;
      float hash(vec3 p) {
        p=fract(p*vec3(.1031,.1030,.0973));
        p+=dot(p,p.yxz+33.33);
        return fract((p.x+p.y)*p.z);
      }
      float noise3(vec3 p) {
        vec3 i=floor(p), f=fract(p);
        f=f*f*(3.-2.*f);
        vec3 a=vec3(1,0,0), b=a.yxz, c=a.yzx;
        return mix(mix(mix(hash(i),hash(i+a),f.x),mix(hash(i+b),hash(i+a+b),f.x),f.y),
          mix(mix(hash(i+c),hash(i+a+c),f.x),mix(hash(i+b+c),hash(i+a+b+c),f.x),f.y),f.z);
      }
      float layers(vec3 p) {
        float v=.55*noise3(p)+.26*noise3(2.13*p);
        if(detail) v+=.12*noise3(4.5*p)+.05*noise3(9.3*p)+.02*noise3(19.*p);
        else v+=.095;
        return v;
      }
      vec3 illustrate(vec3 p) {
        vec3 q=p*(3.+mod(seed,4.))+seed;
        float cloud=layers(q);
        vec3 bright=mix(tint,vec3(1.,.97,.91),.72);
        if(veil) return mix(.48*tint,bright,smoothstep(.2,.85,cloud));
        float grain=layers(q*3.+cloud*3.);
        if(bands) {
          float lat=p.y+.085*(cloud-.5)+.028*(grain-.5);
          float wave=sin(lat*(29.+mod(seed,26.))+seed)+.5*sin(lat*113.+grain);
          float jet=.46+.24*wave+.58*(grain-.5);
          return mix(tint*.42,bright,smoothstep(.03,1.,jet))+.1*grain;
        }
        float ridges=abs(grain-.48);
        float altitude=cloud+.23*ridges;
        vec3 land=mix(tint*.34,tint,smoothstep(.28,.56,altitude));
        land=mix(land,bright,smoothstep(.55,.8,altitude));
        land*=.74+.45*grain+.18*ridges;
        float frost=smoothstep(1.05-ice*.69,1.21-ice*.69,abs(p.y)+.37*(grain-.5));
        land=mix(land,vec3(.82,.92,1.)*(.75+.4*grain),frost);
        return mix(land,bright,haze*smoothstep(.52,.8,layers(q*.71+grain*.6)));
      }
      void main() {
        vec3 albedo=mapped ? texture2D(globeMap,coord).rgb : illustrate(normalize(surface));
        vec3 normalV=normalize(norm);
        float phase=dot(lightDir,normalV);
        float rim=pow(1.-max(0.,normalV.z),3.);
        float fill=inspecting ? .15+.2*max(0.,normalV.z) : .14;
        vec3 rgb=albedo*(fill+(1.16-fill)*sqrt(max(0.,phase)))+
          mix(tint,vec3(.7,.84,1.),.42)*rim*(.09+haze*smoothstep(-.24,.44,phase));
        rgb *= light;
        rgb += heat*vec3(1.,.32,.055)*(.12+rim*.95+.67*max(0.,phase)+.21*albedo.g);
        if (damage>.45) {
          float scar = layers(surface*5.2+seed);
          float molten = 1.-smoothstep(.0,.055,abs(scar-.5));
          rgb = mix(rgb,rgb*.52+vec3(1.,.21,.04)*molten,damage);
        }
        gl_FragColor=vec4(rgb,1.);
      }`,
  })
}

export function createPlanets(detail = true, reduced = false) {
  const object = new T.Group()
  const bodies = []
  const effects = new Map()
  const radial = new T.Vector3(),
    tangent = new T.Vector3(),
    normal = new T.Vector3()
  const basis = new T.Matrix4()
  function effect(key, create) {
    if (!effects.has(key)) {
      const item = create()
      effects.set(key, item)
      object.add(item.object)
    }
    const item = effects.get(key)
    item.active = true
    return item
  }
  function release(all = true) {
    for (const [key, item] of effects) {
      if (all || !item.active) {
        disposeEffect(item)
        effects.delete(key)
      } else item.active = false
    }
  }
  function orient(mesh, position, tilt) {
    normal.set(0, -Math.sin(tilt), Math.cos(tilt))
    radial.copy(position).normalize()
    tangent.crossVectors(normal, radial)
    mesh.quaternion.setFromRotationMatrix(basis.makeBasis(radial, tangent, normal))
  }
  function update(star, planets, time, view, unit, selected) {
    const { event } = star
    const age = time - star.start
    const forming = star.mode === 'birth' && formationAt(age)
    object.visible = !!forming || !!planets?.length
    if (!object.visible) return release()
    object.position.copy(star.fx.object.position)
    object.scale.setScalar(0.14 * unit)
    object.rotation.set((star.seed ? diskTilt : -0.85) + view.y, 0, 0.25, 'ZXY')
    object.rotateZ(view.x)
    if (forming && !selected) effect('disk', () => createDisk(planets, detail, reduced)).update(age)
    if (event?.mode === 'nova' && !selected && !reduced) effect('shock', createShock).update(event, time)
    const clock = event ? eventTime(event, time) : time
    while (bodies.length < planets.length) {
      const planet = new T.Mesh(globe, atmosphere(detail))
      const orbit = new T.LineLoop(path, track)
      const ring = new T.Mesh(band, rings)
      ring.rotation.x = 1.15
      planet.add(ring)
      object.add(orbit, planet)
      bodies.push({ planet, orbit, ring })
    }
    bodies.forEach(({ planet, orbit, ring }, i) => {
      const spec = planets[i]
      planet.visible = orbit.visible = !!spec
      if (!spec) return
      if (selected && selected !== spec) {
        planet.visible = orbit.visible = false
        return
      }
      const { radius, tilt, surface } = spec
      const record = event?.worlds[i]
      const elapsed = time - record?.hit
      const pass = record?.pass != null
      const ready = available(star, spec, time)
      const size = forming ? growth(age, i) : 1
      const broken = record && record.retire === record.hit && record.hit != null
      const fragments =
        !reduced &&
        elapsed < 3.5 &&
        (pass ? elapsed > -2 && record.damage !== 'Intact' : broken && elapsed >= 0)
      planet.visible = size > 0 && (!event || ready)
      orbit.visible = ready && !selected
      if (!planet.visible && !fragments) return
      const e = spec.elements.e
      const angle = eccentricAnomaly(orbitalPhase(spec, clock), e)
      // Compress extreme radial excursions, preserving the true direction to the host.
      const visualE = Math.min(e, 0.28)
      const cos = Math.cos(angle),
        sin = Math.sin(angle)
      const x = cos - e,
        y = Math.sqrt(1 - e * e) * sin
      const scale = (spec.orbit * (1 - visualE ** 2)) / (1 - e * cos + visualE * x)
      orbit.scale.set(spec.orbit, spec.orbit * Math.sqrt(1 - visualE ** 2), 1)
      orbit.position.set(-spec.orbit * visualE, 0, 0)
      orbit.rotation.set(tilt, 0, 0)
      planet.position.set(x * scale, y * scale, 0).applyQuaternion(orbit.quaternion)
      const changed = changedPosition(event, record, broken ? Math.min(time, record.hit) : time)
      if (changed) {
        planet.position.fromArray(changed).multiplyScalar(record.scale)
        orbit.visible = false
        const path = record.path
        if (pass) {
          // Magnify the inner part of the imposed arc outside the illustrated shadow.
          const apo = path.a * (1 + path.e) * record.scale
          const fraction = planet.position.length() / apo
          const floor = Math.min(0.76, apo * 0.74)
          planet.position.setLength(floor + (apo - floor) * Math.sqrt(fraction))
        } else if (path.fate === 'Bound' && !selected && ready) {
          const a = path.a * record.scale
          orbit.visible = true
          orient(orbit, radial.fromArray(path.x), tilt)
          orbit.scale.set(a, a * Math.sqrt(1 - path.e ** 2), 1)
          orbit.position.fromArray(path.x).multiplyScalar(-a * path.e)
        }
      }
      if (fragments) {
        const debris = effect(i, () => createFragments(pass, detail))
        debris.update(elapsed)
        debris.object.position.copy(planet.position)
        debris.object.scale.setScalar(radius)
        orient(debris.object, planet.position, tilt)
      }
      const loss = record?.damage === 'Partial loss' && elapsed >= 0
      planet.scale.setScalar(radius * size * (loss ? 0.85 : 1))
      planet.rotation.set(Math.PI / 2 + (spec.rings ? -0.4 : 0.17), spinAngle(spec, time), tilt, 'ZXY')
      const stretch =
        pass && record.damage !== 'Intact' ? 1 - T.MathUtils.smoothstep(Math.abs(elapsed), 0, 2) : 0
      if (stretch) {
        orient(planet, planet.position, tilt)
        planet.scale.multiply(new T.Vector3(1 + 1.45 * stretch, 1 - 0.36 * stretch, 1 - 0.36 * stretch))
      }
      ring.visible = !!spec.rings && !loss && !stretch
      ring.rotation.set(Math.PI / 2, 0, 0)
      const { lightDir, tint, bands, veil, seed, ice, haze, globeMap, mapped, light, heat, damage } =
        planet.material.uniforms
      const dim = selected ? 0.68 : 0.52
      light.value =
        event?.mode === 'collapse'
          ? 1 - (1 - dim) * T.MathUtils.smoothstep(age, 1.9, 3.16)
          : time >= record?.flash
            ? dim
            : forming
              ? 0.45 + 0.55 * forming.ignite
              : 1
      heat.value =
        time >= record?.flash
          ? 0.14 + 0.6 * Math.exp(record.flash - time) + (elapsed >= 0 ? 1.2 * Math.exp(-elapsed * 0.66) : 0)
          : stretch * 0.6
      damage.value = elapsed >= 0 ? (surfaceDamage[record.damage] ?? 0) : 0
      globeMap.value = surfaceMap(spec.map)
      planet.material.uniforms.inspecting.value = !!selected
      mapped.value = !!spec.map
      lightDir.value.copy(planet.position).applyQuaternion(object.quaternion).normalize().negate()
      tint.value.setHex(surface.color).convertLinearToSRGB()
      bands.value = surface.style === 'bands'
      veil.value = surface.style === 'haze'
      seed.value = surface.seed
      ice.value = surface.ice
      haze.value = (spec.map ? 0.45 : surface.haze) * (1 - damage.value)
      orbit.renderOrder = 27
      planet.renderOrder = lightDir.value.z > 0 ? 28 : 32
      ring.renderOrder = planet.renderOrder + 1
    })
    release(false)
  }
  function position(index, target) {
    return bodies[index].planet.getWorldPosition(target)
  }
  const projected = new T.Vector3()
  const ray = new T.Raycaster()
  function pick(star, worlds, camera, x, y, slack) {
    if (!object.visible) return
    const pointer = new T.Vector2(2 * x - 1, 1 - 2 * y)
    ray.setFromCamera(pointer, camera)
    const origin = star.fx.object.position
    const pixels = innerHeight * camera.projectionMatrix.elements[5] / 2
    const sun = origin.clone().project(camera)
    const starRadius = star.fx.object.scale.x * pixels / (camera.position.z - origin.z)
    const delta = (a, b) => Math.hypot((a.x - b.x) * innerWidth / 2, (a.y - b.y) * innerHeight / 2)
    let best, nearest = Infinity, gap = Infinity
    for (const world of worlds) {
      const body = bodies[world.index]
      if (!body?.planet.visible || (star.mode === 'birth' && !body.orbit.visible)) continue
      position(world.index, projected)
      const depth = camera.position.z - projected.z
      const behind = projected.z < origin.z
      projected.project(camera)
      if (depth <= 0 || projected.z > 1 || projected.z < -1) continue
      const radius = pixels * world.radius * object.scale.x / depth
      if (behind && (delta(pointer, sun) < starRadius || delta(projected, sun) + radius < starRadius)) continue
      const hit = ray.intersectObjects(body.ring.visible ? [body.planet, body.ring] : [body.planet], false)[0]
      if (hit && hit.distance < nearest) {
        nearest = hit.distance
        best = world
      } else if (nearest === Infinity && delta(pointer, sun) > starRadius) {
        const d = delta(pointer, projected) - radius
        if (d <= slack && d < gap) {
          gap = d
          best = world
        }
      }
    }
    return best
  }
  return { object, update, position, pick, release }
}

import * as T from 'three'
import { createPlumes, geology, surfaceProfile } from './geology.js'
import { noiseGLSL, noiseVolume } from './noise.js'
import { createLighting, lighting, starlight } from './starlight.js'
import { displayEccentricity, eccentricAnomaly, orbitalBasis, orbitalPhase, spinAngle } from './orbits.js'
import { changedPosition, eventTime, tidalStage } from './stellar-events.js'
import { accretedSize, diskTilt, formationAt } from './formation.js'
import { available } from './session.js'
import {
  createDisk,
  createFragments,
  createImpact,
  createShock,
  createStream,
  disposeEffect,
} from './debris.js'

const globe = new T.SphereGeometry(1, 96, 64)
const satellite = new T.SphereGeometry(1, 64, 40)
const terrainCodes = { ice: 1, ocean: 2, continents: 3, rock: 4, basalt: 5, frost: 6 }
const ventCodes = { lava: 1, gas: 2, ice: 3 }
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
  uniforms: { ...lighting(), light: { value: 1 } },
  transparent: true,
  side: T.DoubleSide,
  depthWrite: false,
  forceSinglePass: true,
  vertexShader: `
    varying vec2 p;
    varying vec3 offset;
    void main(){
      p=position.xy;
      offset=mat3(modelMatrix)*position;
      gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
    }`,
  fragmentShader: `
    ${starlight}
    varying vec2 p;
    uniform float light;
    void main(){
      vec3 ray=normalize(lightDir*starDistance-offset);
      float incidence=abs(dot(ray,ringPlane));
      float brightness=.12+(.46+.58*sqrt(incidence))*sunlight(ray);
      gl_FragColor=vec4(vec3(.94,.83,.65)*brightness*light,opacityAt(length(p)));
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
      ...lighting(),
      tint: { value: new T.Color() },
      lattice: { value: noiseVolume() },
      origin: { value: new T.Vector3() },
      regionScale: { value: 0 },
      warp: { value: 0 },
      ruggedness: { value: 0 },
      seaLevel: { value: 0 },
      cloudCover: { value: 0 },
      warmth: { value: 0 },
      activityLevel: { value: 0 },
      octaveCount: { value: detail ? 5 : 2 },
      inspecting: { value: false },
      light: { value: 1 },
      heat: { value: 0 },
      damage: { value: 0 },
      scar: { value: new T.Vector3() },
      basin: { value: 0 },
      melt: { value: 0 },
      tidalAxis: { value: new T.Vector3() },
      extension: { value: 1 },
      core: { value: 0 },
      bands: { value: false },
      veil: { value: false },
      terrain: { value: 0 },
      activity: { value: 0 },
      clock: { value: 0 },
      green: { value: false },
      seed: { value: null },
      ice: { value: 0 },
      haze: { value: 0 },
    },
    vertexShader: `
      varying vec3 surface, norm;
      varying vec2 coord;
      uniform vec3 tidalAxis, scar;
      varying vec3 offset;
      uniform float extension, basin;
      void main() {
        coord = uv;
        surface = position;
        // Deform along the line to the hole without turning the texture.
        float width = inversesqrt(extension);
        vec3 along = tidalAxis * dot(position,tidalAxis);
        vec3 stretched = along*extension + (position-along)*width;
        float d = distance(position,scar);
        float floorDepth = 1.-smoothstep(.09,.4,d);
        float rim = exp(-420.*(d-.4)*(d-.4));
        stretched *= 1.+basin*(.042*rim-.12*floorDepth);
        norm = normalMatrix * (along/extension + (normal-along)/width);
        offset = mat3(modelMatrix)*stretched;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(stretched, 1.);
      }`,
    fragmentShader: `
      ${starlight}
      uniform vec3 tint, scar;
      uniform float basin, melt;
      uniform bool bands, veil, mapped, inspecting, green;
      uniform int terrain, octaveCount;
      uniform float seed, ice, haze, light, heat, damage, core;
      uniform sampler2D globeMap;
      varying vec3 surface, norm;
      varying vec2 coord;
      float hash(vec3 p) {
        p=fract(p*vec3(.1031,.1030,.0973));
        p+=dot(p,p.yxz+33.33);
        return fract((p.x+p.y)*p.z);
      }
      ${noiseGLSL}
      float footprint;
      float layers(vec3 p) {
        float value=.5;
        float weight=.55;
        for(int i=0;i<octaveCount;i++){
          value+=weight*(field(p).x-.5);
          p=p.yzx*2.11+vec3(3.7,13.2,4.8);
          weight*=.48;
        }
        return value;
      }
      ${geology}
      vec3 illustrate(vec3 p,vec3 n,vec3 toStar,out float height) {
        height=0.;
        vec3 q=p*regionScale+origin;
        vec4 flow=field(q*1.38);
        vec3 drift=warp*(flow.xyz-.5)+.14*(field(q*4.7).xyz-.5);
        float broad=layers(q+drift*.66);
        if(veil) return tint*(.68+.63*broad);
        if(bands) {
          float lat=p.y+(.034+.15*warmth)*(broad-.5);
          float jets=layers(vec3(q.x*.8,lat*(13.+31.*ruggedness)+seed,q.z*.8));
          float stream=sin(lat*(10.+32.*cloudCover)+seed+1.7*jets);
          vec3 streak=mix(tint*vec3(.7,.56,.53),mix(tint,vec3(1.),.36),
            smoothstep(.19,.82,jets+.17*stream));
          return streak*(.83+.32*broad)+.06*jets;
        }
        vec3 v=q+drift*.56;
        float relief=layers(v*5.2+broad*2.1);
        float detail=1.-smoothstep(.002,.04,footprint);
        float grain=mix(.5,layers(q*24.+relief),detail);
        float ridge=1.-smoothstep(.0,.16,abs(relief-.51));
        float frost=smoothstep(.81+.11*warmth,.98,abs(p.y)+.20*(relief-.5))*step(.1,ice);
        vec3 snow=vec3(.83,.91,.99)*(.86+.22*relief);
        if(terrain==1) {
          height=.009*relief;
          return glacier(p,tint,relief);
        }
        if(terrain==2 || terrain==3){
          float elevation=broad+.23*(relief-.5)+.11*(grain-.5);
          float coast=terrain==2 ? 0. : smoothstep(seaLevel-.004,seaLevel+.004,elevation);
          float shelf=terrain==2 ? smoothstep(.31,.8,elevation) : smoothstep(seaLevel-.13,seaLevel,elevation);
          vec3 deep=mix(vec3(.017,.079,.23),vec3(.012,.25,.29),warmth);
          vec3 sea=mix(deep,vec3(.068,.59,.68),shelf*(terrain==2 ? .64 : .91));
          sea+=vec3(.85,.92,1.)*pow(max(0.,reflect(-toStar,n).z),65.)*(.48+.4*relief);
          vec3 plains=green ? vec3(.19,.39,.17) : vec3(.65,.46,.28);
          vec3 land=mix(vec3(.85,.73,.48),plains,smoothstep(seaLevel,seaLevel+.045,elevation));
          land=mix(land,vec3(.42,.34,.23),.67*ridge)*(.56+.68*relief+.18*grain);
          land=mix(land,snow,smoothstep(.67,.78,elevation+.055*ridge));
          vec3 ground=mix(sea,land,coast);
          float vapour=layers(q*1.98+drift*1.64+vec3(p.y*p.y*3.,1.,7.));
          float cloud=.84*smoothstep(.63-.20*cloudCover,.82-.2*cloudCover,vapour);
          height=.013*coast*(elevation-seaLevel+.11*ridge)*(1.-cloud);
          return mix(mix(ground,snow,frost),vec3(.92,.96,1.),cloud);
        }
        // Ancient impact basins, eroded uplands and younger basalt plains.
        bool volcanic=activity==1 || terrain==5;
        float pits=0.;
        if(!volcanic) {
          pits=basins(q*2.6+.13*relief);
          if(octaveCount>2) pits+=.56*basins(q*7.4+.23*grain)*detail;
          pits*=terrain>=4 ? .85 : .13+.61*ruggedness;
        }
        float strata=broad+.28*(relief-.5)+.1*(grain-.5);
        float shelf=smoothstep(.36,.6,strata);
        float folded=ridge*smoothstep(.32,.69,broad);
        float gorge=(1.-smoothstep(.003,.035,abs(flow.w-.48+.13*(relief-.5))))*
          smoothstep(.33,.63,broad)*(volcanic ? 0. : 1.-ruggedness);
        height=.022*(broad+.17*relief+.21*folded+.55*pits+.06*grain-.38*gorge)*(.46+.75*ruggedness);
        vec3 mineral=mix(vec3(.42,.45,.5),tint,smoothstep(.1,.66,warmth));
        vec3 stone=mix(mineral*vec3(.45,.4,.39),mix(mineral,vec3(.94,.81,.67),.39),shelf);
        if(volcanic) {
          vec3 ash=mix(vec3(.23,.24,.27),tint*.52,warmth);
          stone=mix(ash*.41,ash*1.32,shelf);
        }
        stone*=.55+.47*relief+.37*grain+.19*folded+.84*pits-.32*gorge;
        if(terrain==6) return mix(glacier(p,tint,relief),stone,.64);
        return mix(stone,snow,frost);
      }
      void main() {
        vec3 normalV=normalize(norm);
        vec3 ray=normalize(lightDir*starDistance-offset);
        vec3 toStar=mat3(viewMatrix)*ray;
        vec3 p=normalize(surface);
        footprint=length(fwidth(p));
        float height=0.;
        vec3 albedo=mapped ? texture2D(globeMap,coord).rgb : illustrate(p,normalV,toStar,height);
        // Derivatives give the slope in view space without more terrain samples.
        vec3 raised=normalV*(1.+height);
        vec3 slope=normalize(cross(dFdx(raised),dFdy(raised)));
        float bump=mapped ? 0. : .76*smoothstep(.08,.42,normalV.z)*(1.-smoothstep(.03,.12,footprint));
        if(core>0.) {
          vec3 metal=vec3(.61,.5,.43)*(.6+.7*layers(surface*2.3));
          albedo=mix(albedo,metal+vec3(.85)*pow(max(0.,normalV.z),14.),core);
        }
        float phase=dot(toStar,normalV);
        float direct=sunlight(ray);
        float rim=pow(1.-max(0.,normalV.z),3.);
        float fill=inspecting ? .09+.10*max(0.,normalV.z) : .21;
        float diffuse=sqrt(max(0.,phase+.035))*smoothstep(-.035,.085,phase);
        diffuse*=clamp(1.+bump*(dot(toStar,slope)-phase),.62,1.36);
        vec3 rgb=albedo*(fill+(1.16-fill)*diffuse*direct)+
          mix(tint,vec3(.7,.84,1.),.42)*rim*(.055+direct*haze*smoothstep(-.24,.44,phase));
        rgb *= light;
        rgb += heat*vec3(1.,.32,.055)*(.12+rim*.95+.67*max(0.,phase)+.21*albedo.g);
        if (damage>.45) {
          float scar = layers(surface*5.2+seed);
          float molten = 1.-smoothstep(.0,.055,abs(scar-.5));
          rgb = mix(rgb,rgb*.52+vec3(1.,.21,.04)*molten,damage);
        }
        if (basin>0.) {
          float grit = layers(13.*surface + seed);
          float d = distance(normalize(surface),scar)+.12*(grit-.5);
          float bowl = 1.-smoothstep(.26,.41,d);
          float wall = exp(-340.*(d-.40)*(d-.40));
          float veins = 1.-smoothstep(.0,.042,abs(grit-.48));
          rgb *= 1.-.68*basin*bowl;
          rgb += basin*wall*(.13+.42*grit)*vec3(1.,.77,.53);
          rgb += melt*vec3(1.,.26,.035)*(2.*bowl+wall+veins*(1.-smoothstep(.32,.85,d)));
        }
        gl_FragColor=vec4(eruptions(p,rgb),1.);
      }`,
  })
}

export function createPlanets(detail = true, reduced = false) {
  const object = new T.Group()
  const bodies = []
  const illuminate = createLighting()
  const effects = new Map()
  const radial = new T.Vector3(),
    tangent = new T.Vector3(),
    normal = new T.Vector3()
  const basis = new T.Matrix4()
  const inverse = new T.Quaternion()
  const plumes = new WeakMap()
  function paint(mesh, surface, time, selected, active) {
    const u = mesh.material.uniforms
    u.inspecting.value = !!selected
    u.tint.value.setHex(surface.color).convertLinearToSRGB()
    u.bands.value = surface.style === 'bands'
    u.veil.value = surface.style === 'haze'
    u.terrain.value = terrainCodes[surface.style] ?? 0
    u.green.value = !!surface.green
    if (u.seed.value !== surface.seed) {
      u.seed.value = surface.seed
      const profile = surfaceProfile(surface.seed)
      u.origin.value.fromArray(profile.origin)
      u.regionScale.value = profile.scale
      u.warp.value = profile.warp
      u.ruggedness.value = profile.relief
      u.seaLevel.value = profile.seaLevel
      u.cloudCover.value = profile.cloudCover
      u.warmth.value = profile.warmth
      u.activityLevel.value = profile.activity
    }
    u.ice.value = surface.ice
    u.haze.value = surface.haze * (1 - u.damage.value)
    u.clock.value = reduced ? 0 : time
    u.activity.value = active ? (ventCodes[surface.activity] ?? 0) : 0
    const erupting = !!u.activity.value && !!selected && !reduced
    let plume = plumes.get(mesh)
    if (erupting && !plume) {
      plume = createPlumes(u, detail)
      plumes.set(mesh, plume)
      mesh.add(plume)
    }
    if (plume) {
      plume.visible = erupting
      plume.renderOrder = mesh.renderOrder + 2
    }
  }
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
  function orient(mesh, axes) {
    radial.fromArray(axes.x)
    tangent.fromArray(axes.y)
    normal.crossVectors(radial, tangent)
    mesh.quaternion.setFromRotationMatrix(basis.makeBasis(radial, tangent, normal))
  }
  const axis = new T.Vector3(0, 0, 1)
  const delta = new T.Vector3()
  let encounter
  function encounters(worlds, age, selected) {
    for (const w of worlds) {
      const a = bodies[w.index].planet
      if (selected || w.lost || !a.visible) continue
      // The globes are magnified. Map the final approach onto the distance
      // between their illustrated surfaces, preserving the pair barycentre.
      for (let j = w.index + 1; j < worlds.length; j++) {
        const other = worlds[j],
          b = bodies[j].planet
        if (other.lost || !b.visible) continue
        delta.subVectors(b.position, a.position)
        const d = delta.length()
        const contact = a.scale.x + b.scale.x
        if (d >= contact * 2.2 || !d) continue
        const gap = Math.max(0, d - (w.contactRadius + other.contactRadius))
        const separation = contact + gap / (1 + gap / contact)
        const correction = (separation - d) * (1 - T.MathUtils.smoothstep(d, contact * 1.35, 2.2 * contact))
        const fraction = other.earthMasses / (w.earthMasses + other.earthMasses)
        const pastHit = w.scar?.other === j && age - w.impact < 12
        if (!reduced && !pastHit && gap < 0.6 * contact && age > 28)
          encounter = { a, b, first: w, second: other, caption: 'Close approach' }
        delta.multiplyScalar(correction / d)
        a.position.addScaledVector(delta, -fraction)
        b.position.addScaledVector(delta, 1 - fraction)
      }
    }
    if (reduced) return
    for (const w of worlds) {
      const hit = w.scar,
        since = age - w.impact
      if (!hit || w.lost || since < 0 || since >= 3.5 || (selected && selected !== w)) continue
      const a = bodies[w.index].planet
      const other = worlds[hit.other]
      if (!selected && hit.kind === 'Hit and run' && w.index > hit.other) continue
      delta.fromArray(hit.direction)
      if (!selected && hit.kind === 'Merger' && since < 1.15) {
        // Retain the original impactor's surface while it crumples into
        // the glowing rim. Its centre stays outside the survivor.
        const { planet: b, ring, moon } = bodies[hit.other]
        const remaining = 1 - T.MathUtils.smoothstep(since, 0, 1.15)
        const radius = other.radius * remaining
        const fraction = other.earthMasses / w.earthMasses
        a.position.addScaledVector(delta, -(a.scale.x + radius) * fraction * remaining)
        b.visible = true
        ring.visible = moon.visible = false
        b.scale.setScalar(radius)
        b.position.copy(a.position).addScaledVector(delta, a.scale.x + radius)
        const u = b.material.uniforms
        u.mapped.value = false
        u.lightDir.value.copy(a.material.uniforms.lightDir.value)
        u.light.value = 1
        u.heat.value = 1.2 + since
        u.damage.value = 0.8
        u.basin.value = u.melt.value = u.core.value = 0
        u.extension.value = 1
        paint(b, other.surface, age, false, false)
      }
      const debris = effect('impact' + w.index, () => createImpact(detail))
      debris.object.position.copy(a.position).addScaledVector(delta, a.scale.x)
      debris.object.quaternion.setFromUnitVectors(axis, delta)
      debris.object.scale.setScalar(hit.radius * (0.75 + 0.55 * hit.strength))
      debris.update(since)
      if (!selected)
        encounter = {
          a,
          b: bodies[hit.other].planet,
          first: w,
          second: other,
          caption: hit.kind,
          since,
          debris: debris.object,
        }
    }
  }
  function update(star, planets, time, view, unit, selected, visibility = 1) {
    encounter = null
    const { event } = star
    const age = time - star.start
    const forming = star.mode === 'birth' && formationAt(age)
    object.visible = !!forming || !!planets?.length
    if (!object.visible) return release()
    object.position.copy(star.fx.object.position)
    object.scale.setScalar(0.14 * unit)
    object.rotation.set((star.seed ? diskTilt : -0.63) + view.y, 0, 0.25, 'ZXY')
    object.rotateZ(view.x)
    const disk = forming && !selected && effect('disk', () => createDisk(planets, detail, reduced))
    if (event?.mode === 'nova' && !selected && !reduced) effect('shock', createShock).update(event, time)
    while (bodies.length < planets.length) {
      const planet = new T.Mesh(globe, atmosphere(detail))
      const orbit = new T.LineLoop(path, track.clone())
      const ring = new T.Mesh(band, rings.clone())
      ring.rotation.x = 1.15
      planet.add(ring)
      const moon = new T.Mesh(satellite, atmosphere(detail))
      planet.add(moon)
      object.add(orbit, planet)
      bodies.push({ planet, orbit, ring, moon })
    }
    bodies.forEach(({ planet, orbit, ring, moon }, i) => {
      const spec = planets[i]
      planet.visible = orbit.visible = !!spec
      if (!spec) return
      if (spec.lost) {
        planet.visible = orbit.visible = false
        return
      }
      const inspecting = selected === spec
      const inView = !selected || inspecting
      const { radius, tilt, surface } = spec
      const record = event?.worlds[i]
      const elapsed = time - record?.hit
      const pass = tidalStage(record, time)
      const ready = available(star, spec, time)
      const size = forming ? accretedSize(age, spec) : 1
      const broken = record && record.retire === record.hit && record.hit != null
      const fragments = inView && !reduced && (pass ? pass.shedding : broken && elapsed >= 0 && elapsed < 3.5)
      planet.visible = size > 0 && (!event || ready)
      orbit.visible = (ready || (forming && !reduced && size > 0.3)) && !selected && !spec.escaping
      orbit.material.opacity = 0.21 * visibility * T.MathUtils.smoothstep(size, 0.3, 1)
      if (!planet.visible && !fragments) return
      const e = spec.elements.e
      const clock = event ? eventTime(event, time, spec.rate) : time
      const angle = eccentricAnomaly(orbitalPhase(spec, clock), e)
      // Compress extreme radial excursions, preserving the true direction to the host.
      const visualE = displayEccentricity(spec)
      const cos = Math.cos(angle),
        sin = Math.sin(angle)
      const x = cos - e,
        y = Math.sqrt(1 - e * e) * sin
      const scale = (spec.orbit * (1 - visualE ** 2)) / (1 - e * cos + visualE * x)
      orbit.scale.set(spec.orbit, spec.orbit * Math.sqrt(1 - visualE ** 2), 1)
      orient(orbit, orbitalBasis(spec))
      orbit.position.set(-spec.orbit * visualE, 0, 0).applyQuaternion(orbit.quaternion)
      planet.position.set(x * scale, y * scale, 0).applyQuaternion(orbit.quaternion)
      if (spec.escaping) planet.position.fromArray(spec.escapeState.position).multiplyScalar(spec.scaleAU)
      const changed = changedPosition(event, record, broken ? Math.min(time, record.hit) : time)
      if (changed) {
        planet.position.fromArray(changed).multiplyScalar(record.scale)
        orbit.visible = false
        const path = record.path
        if (pass) {
          // Magnify the inner part of the imposed arc outside the illustrated shadow.
          const apo = path.a * (1 + path.e) * record.scale
          const fraction = planet.position.length() / apo
          const floor = Math.max(0.64, Math.min(0.84, apo * 0.8))
          const intro = T.MathUtils.smoothstep(time - record.pass, 0, 1)
          planet.position.setLength(
            T.MathUtils.lerp(planet.position.length(), floor + (apo - floor) * Math.sqrt(fraction), intro),
          )
        } else if (path.fate === 'Bound' && !selected && ready) {
          const a = path.a * record.scale
          orbit.visible = true
          orient(orbit, path)
          orbit.scale.set(a, a * Math.sqrt(1 - path.e ** 2), 1)
          orbit.position.fromArray(path.x).multiplyScalar(-a * path.e)
        }
      }
      if (fragments) {
        const debris = pass
          ? effect(i, () => createStream(detail, record.gas && !pass.breaking))
          : effect(i, () => createFragments(detail))
        if (pass) debris.update(pass, planet.position.length() / radius)
        else debris.update(elapsed)
        debris.object.position.copy(planet.position)
        debris.object.scale.setScalar(radius)
        radial.copy(planet.position).normalize()
        tangent.crossVectors(normal, radial).normalize()
        debris.object.quaternion.setFromRotationMatrix(basis.makeBasis(radial, tangent, normal))
      }
      const remaining = Math.min(pass?.size ?? 1, record?.remaining ?? 1)
      const loss = remaining < 1
      planet.scale.setScalar(radius * size * remaining * visibility)
      planet.rotation.set(Math.PI / 2 + (spec.rings ? -0.4 : 0.17), spinAngle(spec, time), tilt, 'ZXY')
      const stretch = reduced ? 0 : (pass?.stretch ?? 0)
      const { extension, tidalAxis } = planet.material.uniforms
      extension.value = 1 + 1.25 * stretch
      tidalAxis.value
        .copy(planet.position)
        .normalize()
        .applyQuaternion(inverse.copy(planet.quaternion).invert())
      const since = age - spec.impact
      const settling = inView && !event && !reduced && since >= 0
      ring.visible = !!spec.rings && !loss && !stretch
      ring.scale.setScalar(settling ? T.MathUtils.smoothstep(since, 0.4, 3.5) : 1)
      ring.rotation.set(Math.PI / 2, 0, 0)
      const { lightDir, haze, globeMap, mapped, light, heat, damage } = planet.material.uniforms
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
      damage.value = pass?.breaking
        ? Math.min(1, stretch)
        : elapsed >= 0
          ? (surfaceDamage[record.damage] ?? 0)
          : 0
      planet.material.uniforms.core.value = Math.max(pass?.core ?? 0, record?.exposed ?? 0)
      globeMap.value = surfaceMap(spec.map)
      mapped.value = !!spec.map
      lightDir.value.copy(planet.position).applyQuaternion(object.quaternion).normalize().negate()
      const { scar, basin, melt } = planet.material.uniforms
      basin.value = spec.scar && !event ? (surface.style === 'bands' ? Math.exp(-since) : 1) : 0
      melt.value = settling ? Math.exp(-since * 0.34) : 0
      if (basin.value) {
        // The crater stays fixed in surface coordinates as the planet spins.
        const orientation = new T.Euler(planet.rotation.x, spec.spinPhase, tilt, 'ZXY')
        scar.value.fromArray(spec.scar.direction).applyQuaternion(inverse.setFromEuler(orientation).invert())
        if (settling) {
          planet.scale.setScalar(
            size * T.MathUtils.lerp(spec.scar.radius, radius, T.MathUtils.smoothstep(since, 0, 1.2)),
          )
          heat.value += 0.65 * Math.exp(-since * 1.6)
        }
      }
      orbit.renderOrder = 27
      // Keep the demonstration visible against the magnified, transparent disk.
      planet.renderOrder = !pass && lightDir.value.z > 0 ? 28 : 32
      ring.renderOrder = planet.renderOrder + 1
      paint(planet, surface, time, inspecting, !loss && !stretch && size > 0.9)
      if (spec.map) haze.value = 0.45 * (1 - damage.value)

      const companion = spec.moon
      moon.visible = !!companion && !loss && !stretch && size > 0.7
      if (moon.visible) {
        const distance = spec.rings ? 2.85 : 2.18
        if (companion.position && !event) {
          moon.position.fromArray(companion.position)
          const ratio = T.MathUtils.clamp(moon.position.length() / companion.axisAU, 0.75, 1.45)
          moon.position.setLength(distance * ratio).applyQuaternion(inverse.copy(planet.quaternion).invert())
        } else {
          const angle = companion.seed + (time * 0.76) / Math.sqrt(1 + companion.days) + planet.rotation.y
          moon.position.set(distance * Math.cos(angle), 0, distance * Math.sin(angle))
        }
        moon.rotation.y = -Math.atan2(moon.position.z, moon.position.x)
        const reveal = settling ? T.MathUtils.smoothstep(since, 1.5, 5) : T.MathUtils.smoothstep(size, 0.7, 1)
        moon.scale.setScalar(companion.size * reveal)
        moon.renderOrder = planet.renderOrder
        moon.material.uniforms.light.value = light.value
        paint(moon, companion, time, inspecting, reveal > 0.9)
      }
    })
    if (star.system && !event) encounters(planets, age, selected)
    // Off-camera worlds can still eclipse the planet under inspection.
    illuminate(object, bodies)
    if (selected) {
      for (let i = 0; i < bodies.length; i++) {
        if (planets[i] !== selected) bodies[i].planet.visible = false
      }
    }
    if (disk) disk.update(age, bodies)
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
    const pixels = (innerHeight * camera.projectionMatrix.elements[5]) / 2
    const sun = origin.clone().project(camera)
    const starRadius = (star.fx.object.scale.x * pixels) / (camera.position.z - origin.z)
    const delta = (a, b) => Math.hypot(((a.x - b.x) * innerWidth) / 2, ((a.y - b.y) * innerHeight) / 2)
    let best,
      nearest = Infinity,
      gap = Infinity
    for (const world of worlds) {
      const body = bodies[world.index]
      if (!body?.planet.visible || world.lost) continue
      position(world.index, projected)
      const depth = camera.position.z - projected.z
      const behind = projected.z < origin.z
      projected.project(camera)
      if (depth <= 0 || projected.z > 1 || projected.z < -1) continue
      const radius = (pixels * body.planet.scale.x * object.scale.x) / depth
      if (behind && (delta(pointer, sun) < starRadius || delta(projected, sun) + radius < starRadius))
        continue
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
  return {
    object,
    update,
    position,
    pick,
    release,
    get encounter() {
      return encounter
    },
  }
}

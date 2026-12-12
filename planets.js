import * as T from 'three'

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

// Generate surface detail in body coordinates, but compute the phase from
// the direction to the host star in view space.
function atmosphere() {
  return new T.ShaderMaterial({
    transparent: true,
    uniforms: {
      globeMap: { value: null },
      mapped: { value: false },
      lightDir: { value: new T.Vector3() },
      tint: { value: new T.Color() },
      giant: { value: false },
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
      uniform bool giant, mapped;
      uniform sampler2D globeMap;
      varying vec3 surface, norm;
      varying vec2 coord;
      void main() {
        vec3 p=normalize(surface);
        float cloud=sin(14.*p.x+4.*sin(7.*p.z+2.*p.y))+sin(12.*p.y+sin(14.*p.x)+5.*p.z);
        float stripes=sin(p.y*35.+cloud*.38)+.6*sin(p.y*97.+p.x);
        float fleck=sin(42.*p.x+6.*cloud)*sin(27.*p.z+cloud);
        vec3 albedo=giant ? mix(tint*.56,vec3(1.,.95,.85),smoothstep(-1.6,1.9,stripes))
          : mix(tint*.62,vec3(.74,.67,.54),smoothstep(.45,.65,cloud+.36*fleck));
        if(!giant) albedo+=.5*smoothstep(.78,.96,abs(p.y)+cloud*.05);
        if(mapped) albedo=texture2D(globeMap,coord).rgb;
        vec3 normalV=normalize(norm);
        float light=dot(lightDir,normalV);
        float haze=pow(1.-max(0.,normalV.z),3.);
        vec3 rgb=albedo*(.095+1.06*sqrt(max(0.,light)))+tint*haze*(.12+.53*smoothstep(-.24,.44,light));
        gl_FragColor=vec4(rgb,1.);
      }`,
  })
}

export function createPlanets() {
  const object = new T.Group()
  const bodies = []
  function update(star, time, view, unit, selected) {
    const planets = star?.mode === 'star' ? star.planets : null
    object.visible = !!planets?.length
    if (!object.visible) return
    object.position.copy(star.fx.object.position)
    object.scale.setScalar(0.14 * unit)
    object.rotation.set(0.85 + view.y, 0, 0.25, 'ZXY')
    while (bodies.length < planets.length) {
      const planet = new T.Mesh(globe, atmosphere())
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
      const { radius, phase, tilt, gas, color } = spec
      orbit.scale.setScalar(spec.orbit)
      orbit.rotation.x = tilt
      // The close-up tracks the selected world in a co-rotating frame.
      // Radii and spacing are compressed. Period ratios use archive values.
      const speed = spec.days ? 12 / spec.days : 0
      const angle = selected === spec ? -1.09 : phase + view.x + time * speed
      planet.position
        .set(Math.cos(angle), Math.sin(angle), 0)
        .applyQuaternion(orbit.quaternion)
        .multiplyScalar(spec.orbit)
      planet.scale.setScalar(radius)
      planet.rotation.set(-Math.PI / 2 + (spec.rings ? 0.4 : 0.17), time * 0.1 + phase + view.x, tilt, 'ZXY')
      ring.visible = spec.rings
      ring.rotation.set(Math.PI / 2, 0, 0)
      const { lightDir, tint, giant, globeMap, mapped } = planet.material.uniforms
      globeMap.value = surfaceMap(spec.map)
      mapped.value = !!spec.map
      lightDir.value.copy(planet.position).applyQuaternion(object.quaternion).normalize().negate()
      tint.value.setHex(color).convertLinearToSRGB()
      giant.value = gas
      orbit.visible = !selected
      orbit.renderOrder = 27
      planet.renderOrder = lightDir.value.z > 0 ? 28 : 32
      ring.renderOrder = planet.renderOrder + 1
    })
  }
  function position(index, target) {
    return bodies[index].planet.getWorldPosition(target)
  }
  return { object, update, position }
}

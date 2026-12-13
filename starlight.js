import * as T from 'three'

// Receiver-relative coordinates avoid subtracting two galaxy-scale positions
// in a fragment shader. Cull misses once per body before testing surface rays.
const limit = 8

export function lighting() {
  return {
    lightDir: { value: new T.Vector3() },
    starDistance: { value: 0 },
    blockers: { value: Array.from({ length: limit }, () => new T.Vector4()) },
    blockerCount: { value: 0 },
    ringPlane: { value: new T.Vector3() },
    ringCentre: { value: new T.Vector4(0, 0, 0, 0) },
  }
}

export function createLighting() {
  const bodies = []
  const delta = new T.Vector3()
  const up = new T.Vector3()
  function collect(mesh, position, radius, ring) {
    const u = mesh.material.uniforms
    u.starDistance.value = position.length()
    u.lightDir.value.copy(position).normalize().negate()
    bodies.push({ mesh, position, radius, ring })
  }
  function illuminate(mesh, position, radius) {
    const u = mesh.material.uniforms
    const dir = u.lightDir.value
    let count = 0
    for (const caster of bodies) {
      if (caster.mesh === mesh) continue
      delta.subVectors(caster.position, position)
      const along = delta.dot(dir)
      if (along + caster.radius < -radius || along > u.starDistance.value) continue
      const reach = caster.radius + radius + 0.015 * Math.abs(along)
      if (delta.lengthSq() - along * along > reach * reach) continue
      u.blockers.value[count++].set(delta.x, delta.y, delta.z, caster.radius)
      if (count === limit) break
    }
    u.blockerCount.value = count
  }
  return (group, entries) => {
    bodies.length = 0
    for (const { planet, moon, ring } of entries) {
      if (!planet.visible || !planet.scale.x) continue
      const centre = planet.position.clone().applyQuaternion(group.quaternion).multiplyScalar(group.scale.x)
      const radius = planet.scale.x * group.scale.x
      const u = planet.material.uniforms
      collect(planet, centre, radius, ring)
      const ringRadius = ring.visible ? radius * ring.scale.x : 0
      up.set(0, 1, 0).applyQuaternion(planet.quaternion).applyQuaternion(group.quaternion)
      u.ringPlane.value.copy(up)
      u.ringCentre.value.set(0, 0, 0, ringRadius)
      if (moon.visible && moon.scale.x) {
        const offset = moon.position.clone().applyQuaternion(planet.quaternion)
          .applyQuaternion(group.quaternion).multiplyScalar(radius)
        const m = moon.material.uniforms
        m.ringPlane.value.copy(up)
        m.ringCentre.value.set(-offset.x, -offset.y, -offset.z, ringRadius)
        collect(moon, offset.add(centre), radius * moon.scale.x)
      }
    }
    for (const body of bodies) {
      const { mesh, position, radius, ring } = body
      illuminate(mesh, position, radius)
      if (!ring?.visible) continue
      const u = ring.material.uniforms
      const parent = mesh.material.uniforms
      u.lightDir.value.copy(parent.lightDir.value)
      u.starDistance.value = parent.starDistance.value
      u.ringPlane.value.copy(parent.ringPlane.value)
      u.light.value = parent.light.value
      illuminate(ring, position, 2.26 * radius)
    }
  }
}

export const starlight = `
  varying vec3 offset;
  uniform vec3 lightDir, ringPlane;
  uniform float starDistance;
  uniform vec4 ringCentre;
  uniform int blockerCount;
  uniform vec4 blockers[${limit}];

  float opacityAt(float r) {
    float a=smoothstep(1.21,1.65,r)*(.64+.11*sin(110.*r)+.08*sin(214.*r));
    return a*smoothstep(.015,.045,abs(r-1.94))*(1.-.41*smoothstep(1.93,2.1,r))*(1.-smoothstep(2.25,2.26,r));
  }

  float sunlight(vec3 ray) {
    float visibility=1.;
    for(int i=0;i<${limit};i++){
      if(i>=blockerCount) break;
      vec3 delta=blockers[i].xyz-offset;
      float along=dot(delta,ray);
      if(along<=0.) continue;
      float r=blockers[i].w;
      float miss=length(delta-along*ray);
      // Soften the limb over a small angular width for a finite light source.
      float edge=.012*along+.018*r;
      visibility=min(visibility,smoothstep(r-edge,r+edge,miss));
    }
    float slope=dot(ray,ringPlane);
    if(ringCentre.w>0. && abs(slope)>.001){
      vec3 p=offset-ringCentre.xyz;
      float t=-dot(p,ringPlane)/slope;
      if(t>0.) visibility*=1.-opacityAt(length(p+t*ray)/ringCentre.w);
    }
    return visibility;
  }
`

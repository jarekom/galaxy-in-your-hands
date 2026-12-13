import * as T from 'three'

// A second view of the live meshes keeps contact readable without taking
// over navigation. Look across the collision axis, then into the cooling basin.
export function createEncounterView(renderer, panel) {
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0, 10)
  camera.layers.set(1)
  const centre = new T.Vector3(),
    across = new T.Vector3(),
    up = new T.Vector3()
  const direction = new T.Vector3(),
    light = new T.Vector3()
  const inverse = new T.Quaternion()
  const on = (mesh) => mesh.layers.enable(1)
  const off = (mesh) => mesh.layers.disable(1)
  return function render(group, pair) {
    panel.hidden = !pair
    if (!pair) return
    const { a, b, first, second, caption, debris, since = 0 } = pair
    const label = caption + '  ·  ' + first.name + ' + ' + second.name.slice(-1)
    if (panel.firstElementChild.textContent !== label) panel.firstElementChild.textContent = label
    const box = panel.getBoundingClientRect()
    const w = Math.round(box.width),
      h = Math.round(box.height)
    const x = Math.round(box.left),
      y = Math.round(innerHeight - box.bottom)
    const span = group.scale.x
    const radius = Math.max(a.scale.x, b.visible ? b.scale.x : 0)
    const gap = b.visible ? a.position.distanceTo(b.position) : 0
    const half = span * Math.max(1.72 * radius, ((gap + 2.8 * radius) * h) / (2 * w))
    centre.copy(a.position)
    if (b.visible) centre.lerp(b.position, b.scale.x / (a.scale.x + b.scale.x))
    group.localToWorld(centre)
    if (second.lost && debris) across.fromArray(first.scar.direction)
    else across.subVectors(b.position, a.position).normalize()
    up.set(0, 0, 1)
    if (Math.abs(across.z) > 0.96) up.set(0, 1, 0)
    direction.crossVectors(across, up).normalize()
    if (second.lost) {
      const basin = light.copy(a.material.uniforms.scar.value).applyQuaternion(a.quaternion)
      direction.lerp(basin, T.MathUtils.smoothstep(since, 0.6, 2.6) * 0.85).normalize()
    }
    direction.applyQuaternion(group.quaternion)
    camera.up.copy(up).applyQuaternion(group.quaternion)
    camera.position.copy(centre).addScaledVector(direction, span * 5)
    camera.lookAt(centre)
    camera.left = -(camera.right = (half * w) / h)
    camera.top = half * 1.12
    camera.bottom = -half * 0.88
    camera.far = span * 10
    camera.updateProjectionMatrix()
    inverse.copy(camera.quaternion).invert()
    for (const mesh of [a, b]) {
      on(mesh)
      const u = mesh.material.uniforms
      u.lightDir.value.applyQuaternion(inverse)
      u.inspecting.value = true
    }
    debris?.traverse(on)
    renderer.setScissorTest(true)
    renderer.setScissor(x, y, w, h)
    renderer.setViewport(x, y, w, h)
    renderer.render(group, camera)
    renderer.setViewport(0, 0, innerWidth, innerHeight)
    renderer.setScissorTest(false)
    debris?.traverse(off)
    for (const mesh of [a, b]) {
      off(mesh)
      const u = mesh.material.uniforms
      u.lightDir.value.applyQuaternion(camera.quaternion)
      u.inspecting.value = false
    }
  }
}

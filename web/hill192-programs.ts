import * as THREE from "three";

/**
 * Four variants observed entering view after the initial scene compile.
 * WebGLRenderer.compile submits links without drawing or waiting for logs.
 * Keep a material reference per variant until exit so Three retains the links.
 */
export function warmHillPrograms(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  sun: THREE.DirectionalLight,
  offscreen: () => boolean,
) {
  const target = sun.shadow.map;
  if (
    !(target instanceof THREE.WebGLRenderTarget) ||
    renderer.getRenderTarget() !== null
  )
    return;
  // The geometry and map only select HAS_NORMAL and MAP_UV. No upload.
  const plane = new THREE.PlaneGeometry();
  const map = new THREE.Texture();
  const depth = new THREE.MeshDepthMaterial({ side: THREE.BackSide, map });
  const doubleDepth = new THREE.MeshDepthMaterial({
    side: THREE.DoubleSide,
  });
  const solid = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide });
  const glow = new THREE.SpriteMaterial({
    map,
    transparent: true,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  const materials = [depth, doubleDepth, solid, glow];
  const instance = new THREE.InstancedMesh(plane, depth, 1);
  try {
    // The PCF shadow pass uses a linear target and no scene fog. Copy
    // the light layout only, leaving the live scene graph untouched.
    const shadows = new THREE.Scene();
    for (const light of scene.children)
      if (light instanceof THREE.Light && light.visible)
        shadows.add(light.clone(false));
    shadows.add(instance, new THREE.Mesh(plane, doubleDepth));
    renderer.setRenderTarget(target);
    renderer.compile(shadows, camera);

    // Post-processing also uses a linear target. compile never writes
    // pixels, so reuse the existing target for its output color space.
    if (!offscreen()) renderer.setRenderTarget(null);
    const surfaces = new THREE.Group();
    surfaces.add(new THREE.Mesh(plane, solid), new THREE.Sprite(glow));
    renderer.compile(surfaces, camera, scene);
  } catch (error) {
    console.warn("高地預編譯未完成，將在首次顯示時編譯。", error);
  } finally {
    renderer.setRenderTarget(null);
    instance.dispose();
    plane.dispose();
    map.dispose();
  }

  // Three r187 compileAsync polls isReady(), but defers diagnostic logs
  // and attribute discovery to getUniforms(). Complete those reads before
  // regular rendering fills the command queue. Never wait for a pending link.
  let released = false;
  let pending: number | undefined;
  let attempts = 0;
  const queue = [...materials];
  function finish() {
    pending = undefined;
    if (released) return;
    try {
      for (let i = queue.length - 1; i >= 0; i--) {
        const { currentProgram } = renderer.properties.get(queue[i]) as {
          currentProgram?: { isReady(): boolean; getUniforms(): unknown };
        };
        if (currentProgram && !currentProgram.isReady()) continue;
        currentProgram?.getUniforms();
        queue.splice(i, 1);
      }
      if (
        queue.length &&
        ++attempts < 12 &&
        typeof requestIdleCallback === "function"
      )
        pending = requestIdleCallback(finish);
    } catch (error) {
      console.warn("高地著色器將在首次顯示時檢查。", error);
    }
  }
  return {
    finish,
    dispose() {
      if (released) return;
      released = true;
      if (pending !== undefined) cancelIdleCallback(pending);
      for (const material of materials) material.dispose();
    },
  };
}

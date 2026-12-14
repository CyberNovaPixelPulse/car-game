import * as THREE from "three";
import type { HillInput, simplifyHill } from "./hill192-simplify";

type Output = Awaited<ReturnType<typeof simplifyHill>>;

function classify(mesh: THREE.Mesh): HillInput["kind"] | undefined {
  // Only the static terrain tiles, bank strips, relief and opaque wood.
  // Leave transparent leaves, double-sided cards and authored objects intact.
  const material = mesh.material;
  if (
    !mesh.geometry.index ||
    Array.isArray(material) ||
    material.transparent ||
    material.alphaTest > 0 ||
    material.side !== THREE.FrontSide
  )
    return;
  if (mesh.name === "HillTerrain") return "terrain";
  if (mesh.name === "HedgeBank") return "bank";
  if (mesh.name.includes("FieldRelief")) return "relief";
  if (
    /^SM_(CommonHazel|Eco_(Hazel|Aspen|Rowan|Beech|Birch|OakEdge))/.test(
      mesh.name,
    )
  )
    return "wood";
}

function input(
  geometry: THREE.BufferGeometry,
  kind: HillInput["kind"],
): HillInput {
  // The authored GLB contains normalized interleaved attributes. Decode only
  // positions for the simplifier. Never transfer the renderer's own buffers.
  const attr = geometry.getAttribute("position");
  let positions: Float32Array;
  if (
    attr instanceof THREE.BufferAttribute &&
    attr.array instanceof Float32Array &&
    attr.itemSize === 3
  ) {
    positions = attr.array.slice();
  } else {
    positions = new Float32Array(attr.count * 3);
    for (let i = 0; i < attr.count; i++) {
      positions[i * 3] = attr.getX(i);
      positions[i * 3 + 1] = attr.getY(i);
      positions[i * 3 + 2] = attr.getZ(i);
    }
  }
  const source = geometry.index!.array;
  const indices =
    source instanceof Uint16Array ? source.slice() : new Uint32Array(source);
  return { kind, positions, indices };
}

interface Batch {
  mesh: THREE.Mesh;
  full: THREE.BufferGeometry;
  bounds: THREE.Box3;
}

/** Static batches in world coordinates. The scene and group both have identity
 * transforms. Switching the triangle list keeps the original vertices, normals,
 * colours, UVs and materials. An unsupported worker leaves full detail active. */
export function hillDetail(group: THREE.Group) {
  const batches: Batch[] = [];
  const reduced = new Map<THREE.BufferGeometry, THREE.BufferGeometry>();
  const lastEye = new THREE.Vector3();
  let nextCheckSquared = 0;
  let pendingIdle: number | undefined;
  let worker: Worker | undefined;

  function stop() {
    if (pendingIdle !== undefined) {
      cancelIdleCallback(pendingIdle);
      pendingIdle = undefined;
    }
    worker?.terminate();
    worker = undefined;
  }

  function prepare() {
    if (typeof Worker === "undefined") return;
    const jobs = new Map<THREE.BufferGeometry, HillInput>();
    let next = 0;
    function schedule() {
      if (typeof requestIdleCallback === "function")
        pendingIdle = requestIdleCallback(collect, { timeout: 700 });
      else collect();
    }
    // Yield between short slices rather than preparing the whole terrain and
    // all world-space bounds synchronously on the level loading path.
    function collect(idle?: IdleDeadline) {
      pendingIdle = undefined;
      const until = idle
        ? performance.now() + Math.min(3, Math.max(1, idle.timeRemaining()))
        : Infinity;
      try {
        while (next < group.children.length) {
          const mesh = group.children[next++];
          if (!(mesh instanceof THREE.Mesh)) continue;
          const kind = classify(mesh);
          if (!kind) continue;
          const full = mesh.geometry;
          if (!jobs.has(full)) jobs.set(full, input(full, kind));
          const source = mesh instanceof THREE.InstancedMesh ? mesh : full;
          if (!source.boundingBox) source.computeBoundingBox();
          batches.push({ mesh, full, bounds: source.boundingBox! });
          if (idle && performance.now() >= until) return schedule();
        }
        start(jobs);
      } catch {
        stop();
      }
    }
    schedule();
  }

  function start(jobs: Map<THREE.BufferGeometry, HillInput>) {
    const thread = new Worker(
      new URL("./hill192-lod.worker.ts", import.meta.url),
      { type: "module" },
    );
    worker = thread;
    const originals = [...jobs.keys()];
    thread.onmessage = ({ data }: MessageEvent<Output | null>) => {
      if (thread !== worker) return;
      stop();
      if (!data) return;
      data.forEach((indices, i) => {
        if (!indices) return;
        const full = originals[i];
        const far = new THREE.BufferGeometry();
        for (const [key, attribute] of Object.entries(full.attributes))
          far.setAttribute(key, attribute);
        far.setIndex(new THREE.BufferAttribute(indices, 1));
        if (!full.boundingSphere) full.computeBoundingSphere();
        far.boundingSphere = full.boundingSphere;
        far.boundingBox = full.boundingBox;
        reduced.set(full, far);
      });
      restore();
    };
    thread.onerror = thread.onmessageerror = stop;
    const inputs = [...jobs.values()];
    thread.postMessage(
      inputs,
      inputs.flatMap((item) => [item.positions.buffer, item.indices.buffer]),
    );
  }

  // The terrain controller invalidates this before applying a new set of
  // distance bands or shadow flags, including quality changes.
  function restore() {
    nextCheckSquared = 0;
  }

  function cull(camera: THREE.PerspectiveCamera) {
    const eye = camera.position;
    if (!reduced.size || lastEye.distanceToSquared(eye) < nextCheckSquared)
      return;
    // Three already culls each cell against the actual render camera. LOD only
    // depends on eye position. Distance to a box changes by at most the distance
    // travelled, so skip the entire scan until a threshold could be crossed.
    let margin = Infinity;
    for (const { mesh, full, bounds } of batches) {
      if (!mesh.visible) continue;
      if (mesh.castShadow) {
        if (mesh.geometry !== full) mesh.geometry = full;
        continue;
      }
      const far = reduced.get(full);
      if (!far) continue;
      const distance = bounds.distanceToPoint(eye);
      const threshold = mesh.geometry === full ? 84 : 76;
      const next = distance > threshold ? far : full;
      if (mesh.geometry !== next) mesh.geometry = next;
      margin = Math.min(margin, next === full ? 84 - distance : distance - 76);
    }
    lastEye.copy(eye);
    nextCheckSquared = margin * margin;
  }

  function dispose() {
    stop();
    restore();
    for (const { mesh, full } of batches) mesh.geometry = full;
    batches.length = 0;
    for (const geometry of reduced.values()) geometry.dispose();
    reduced.clear();
  }

  return { prepare, cull, restore, dispose };
}

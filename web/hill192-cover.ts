/**
 * Hill 192 cover art at runtime: earth banks bent along the hedges, the
 * hedge shrubs and trees (existing world prototypes), drystone walls,
 * ruins, undergrowth and burnt-out tanks. Placement comes from
 * hill192-cover-layout.ts; art from public/art/hill192/cover.glb.
 */
import * as THREE from "three";
import {
  BANK_END,
  BANK_SEGMENT,
  HEDGE_SIZED_PROTOTYPES,
  HILL_192_HEDGE_CURVES,
  bankPieces,
  curveFrame,
  hedgePlanting,
  wreckPlacements,
  type Placement,
  type PrototypeSize,
} from "./hill192-cover-layout";
import { HILL_192_TERRAIN } from "./hill192-level";
import type { SceneQuality } from "./tank-scene-quality";
import { terrainHeightAt } from "./tank-terrain";
import { VehicleModel } from "./tank-vehicle-model";

/** Every node cover.glb must ship (the art test checks the same list). */
export const COVER_PROTOTYPES = [
  "Bank_A",
  "Bank_B",
  "Bank_C",
  "Bank_End",
  "Wall_Intact",
  "Wall_Broken",
  "Ruin_Farm",
  "Ruin_Barn",
  "Ruin_Farmhouse",
  "Rubble_Heap",
  "Rubble_Spill",
  "Beam_Charred",
  "Fern_A",
  "Fern_B",
  "Nettle",
  "Roots",
  "DeadTrunk",
] as const;

/** Cover draw distances per quality tier (multipliers). */
interface CoverDetail {
  /** Full-detail shrubs and undergrowth. */
  near: number;
  /** Light shrubs and trees. */
  reach: number;
  /** Merged earth-bank stretches. */
  banks: number;
}
const COVER_DETAIL: Record<SceneQuality, CoverDetail> = {
  low: { near: 0.5, reach: 0.6, banks: 0.6 },
  medium: { near: 1, reach: 1, banks: 1 },
  high: { near: 1.4, reach: 1.15, banks: 1.15 },
};

/** How far the merged hedge banks stay drawn, metres. */
export function bankRange(quality: SceneQuality) {
  return 300 * COVER_DETAIL[quality].banks;
}

/** How far each cover.glb prototype stays drawn, metres. */
export function coverRange(name: string, quality: SceneQuality = "medium") {
  // Undergrowth and rubble follow the tier; walls and ruins stay in view.
  if (/^(Fern|Nettle)/.test(name)) return 50 * COVER_DETAIL[quality].near;
  if (name === "Roots" || name.startsWith("Rubble"))
    return 120 * COVER_DETAIL[quality].near;
  return 420;
}

/** Toe growth and grass along a hedge: low, short-ranged, no shadow. */
export function lowHedgeGrowth(name: string) {
  return /IvyToe|GrassShoulder|Laid|Regrowth/.test(name);
}

/**
 * Distance bands of a hedge shrub or tree from the world prototypes: the
 * detailed model close up, then its light `_far` version when it has one
 * (`layered`). Toe growth and grass are low and stop sooner.
 */
export function hedgeBands(
  name: string,
  layered: boolean,
  quality: SceneQuality,
) {
  const detail = COVER_DETAIL[quality];
  const low = lowHedgeGrowth(name);
  if (!layered) return [{ near: 0, far: (low ? 50 : 150) * detail.reach }];
  const near = (low ? 30 : 42) * detail.near;
  return [
    { near: 0, far: near },
    { near, far: (low ? 100 : 210) * detail.reach },
  ];
}

const matrix = new THREE.Matrix4();
const quaternion = new THREE.Quaternion();
const euler = new THREE.Euler(0, 0, 0, "YXZ");
const position = new THREE.Vector3();
const scale = new THREE.Vector3();

export function placementMatrix(p: Placement, target = matrix) {
  euler.set(p.tiltX ?? 0, p.yaw, p.tiltZ ?? 0, "YXZ");
  return target.compose(
    position.set(p.x, p.y, p.z),
    quaternion.setFromEuler(euler),
    scale.setScalar(p.scale),
  );
}

/** The 12-number world.json pose (three basis columns, then the origin). */
export function worldPose(p: Placement) {
  const e = placementMatrix(p).elements;
  return [
    e[0],
    e[1],
    e[2],
    e[4],
    e[5],
    e[6],
    e[8],
    e[9],
    e[10],
    e[12],
    e[13],
    e[14],
  ];
}

/** Height and spread of a world prototype, from its bounds. */
export function prototypeSizes(
  library: THREE.Object3D,
  names: Iterable<string>,
) {
  const sizes: Record<string, PrototypeSize> = {};
  const box = new THREE.Box3();
  library.updateMatrixWorld(true);
  for (const name of names) {
    const node = library.getObjectByName(name);
    if (!node) continue;
    box.setFromObject(node);
    sizes[name] = {
      top: box.max.y - node.getWorldPosition(position).y,
      radius: Math.max(-box.min.x, box.max.x, -box.min.z, box.max.z),
    };
  }
  return sizes;
}

export function hedgeWorldPlanting(library: THREE.Object3D) {
  return hedgePlanting(
    HILL_192_HEDGE_CURVES,
    prototypeSizes(library, HEDGE_SIZED_PROTOTYPES),
  );
}

interface Accumulator {
  material: THREE.Material;
  positions: number[];
  normals: number[];
  uvs: number[];
  colors: number[];
  indices: number[];
}

/** One mesh of a bank prototype, with its transform in the prototype. */
interface BankPart {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  matrix: THREE.Matrix4;
}

const ground = (x: number, z: number) =>
  terrainHeightAt(HILL_192_TERRAIN, x, z);

/**
 * Bank segments bent along every hedge curve and laid on the ground, merged
 * into one mesh per material and per stretch of about `chunk` metres.
 */
export function buildBanks(library: THREE.Object3D, chunk = 48) {
  library.updateMatrixWorld(true);
  const parts = new Map<string, BankPart[]>();
  for (const name of ["Bank_A", "Bank_B", "Bank_C", "Bank_End"]) {
    const node = library.getObjectByName(name);
    if (!node) throw new Error(`缺少 192 高地掩體 ${name}。`);
    const inverse = node.matrixWorld.clone().invert();
    const meshes: BankPart[] = [];
    node.traverse((mesh) => {
      if (mesh instanceof THREE.Mesh)
        meshes.push({
          geometry: mesh.geometry,
          material: mesh.material as THREE.Material,
          matrix: inverse.clone().multiply(mesh.matrixWorld),
        });
    });
    parts.set(name, meshes);
  }
  const groups = new Map<string, Map<THREE.Material, Accumulator>>();
  const local = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const normalMatrix = new THREE.Matrix3();
  for (const piece of bankPieces(HILL_192_HEDGE_CURVES)) {
    const curve = HILL_192_HEDGE_CURVES[piece.curve];
    const anchor = curveFrame(
      curve,
      Math.min(curve.length, Math.max(0, piece.start)),
    );
    const key = `${Math.floor(anchor.x / chunk)}:${Math.floor(anchor.z / chunk)}`;
    let byMaterial = groups.get(key);
    if (!byMaterial) groups.set(key, (byMaterial = new Map()));
    for (const part of parts.get(piece.prototype)!) {
      let acc = byMaterial.get(part.material);
      if (!acc)
        byMaterial.set(
          part.material,
          (acc = {
            material: part.material,
            positions: [],
            normals: [],
            uvs: [],
            colors: [],
            indices: [],
          }),
        );
      const g = part.geometry;
      const pos = g.getAttribute("position");
      const nor = g.getAttribute("normal");
      const uv = g.getAttribute("uv");
      const col = g.getAttribute("color");
      normalMatrix.getNormalMatrix(part.matrix);
      const first = acc.positions.length / 3;
      for (let i = 0; i < pos.count; i++) {
        local.fromBufferAttribute(pos, i).applyMatrix4(part.matrix);
        normal
          .fromBufferAttribute(nor, i)
          .applyMatrix3(normalMatrix)
          .normalize();
        // Along the curve: segments stretch to fit; ends run outward.
        let s: number, flip: number;
        if (piece.end) {
          flip = piece.end;
          // The end tapers within the box's 1.5 m overhang.
          s = piece.start + piece.end * Math.min(local.x, BANK_END) * 0.75;
        } else {
          flip = 1;
          s = piece.start + (local.x + BANK_SEGMENT / 2) * piece.stretch;
        }
        const f = curveFrame(curve, s);
        // Beyond the ends keep going straight.
        let { x, z } = f;
        if (s < 0) {
          x += f.tx * s;
          z += f.tz * s;
        } else if (s > curve.length) {
          x += f.tx * (s - curve.length);
          z += f.tz * (s - curve.length);
        }
        const tx = f.tx * flip,
          tz = f.tz * flip;
        // Local +z is the curve's left normal N = (-tz, tx).
        const wx = x - tz * local.z;
        const wz = z + tx * local.z;
        acc.positions.push(wx, ground(wx, wz) + local.y, wz);
        acc.normals.push(
          tx * normal.x - tz * normal.z,
          normal.y,
          tz * normal.x + tx * normal.z,
        );
        if (uv) acc.uvs.push(uv.getX(i), uv.getY(i));
        if (col) acc.colors.push(col.getX(i), col.getY(i), col.getZ(i));
        else acc.colors.push(1, 1, 1);
      }
      const index = g.getIndex();
      if (index)
        for (let i = 0; i < index.count; i++)
          acc.indices.push(first + index.getX(i));
      else for (let i = 0; i < pos.count; i++) acc.indices.push(first + i);
    }
  }
  const meshes: THREE.Mesh[] = [];
  for (const byMaterial of groups.values())
    for (const acc of byMaterial.values()) {
      const geometry = new THREE.BufferGeometry()
        .setAttribute(
          "position",
          new THREE.Float32BufferAttribute(acc.positions, 3),
        )
        .setAttribute(
          "normal",
          new THREE.Float32BufferAttribute(acc.normals, 3),
        )
        .setAttribute("color", new THREE.Float32BufferAttribute(acc.colors, 3))
        .setIndex(acc.indices);
      if (acc.uvs.length)
        geometry.setAttribute(
          "uv",
          new THREE.Float32BufferAttribute(acc.uvs, 2),
        );
      geometry.computeBoundingSphere();
      const mesh = new THREE.Mesh(geometry, acc.material);
      mesh.name = "HedgeBank";
      mesh.receiveShadow = true;
      meshes.push(mesh);
    }
  return meshes;
}

/** Burnt-out tanks reuse the vehicle art, darkened and settled askew. */
export function buildWrecks(manager: THREE.LoadingManager) {
  const group = new THREE.Group();
  group.name = "Hill192Wrecks";
  const models = wreckPlacements().map((wreck) => {
    const model = new VehicleModel(wreck.kind, manager);
    model.setCondition(false, false);
    model.root.position.set(wreck.x, wreck.y, wreck.z);
    model.root.rotation.set(wreck.pitch, wreck.yaw, wreck.roll, "YXZ");
    model.turret.rotation.y = wreck.turret;
    model.elevation.rotation.x = -0.06;
    group.add(model.root);
    return { model, x: wreck.x, z: wreck.z };
  });
  return {
    group,
    update(x: number, z: number) {
      for (const wreck of models)
        wreck.model.setDetail(Math.hypot(wreck.x - x, wreck.z - z) < 70);
    },
    dispose() {
      group.removeFromParent();
      for (const { model } of models) model.dispose();
    },
  };
}

import { structureName } from "./tank-rubble";
import * as THREE from "three";
import {
  BOCAGE_COVER,
  BOCAGE_FIELDS,
  BOCAGE_LEVEL,
  BOCAGE_LIMIT,
  BOCAGE_ROADS,
  bocageHeight,
} from "./bocage-level";
import { roadDistance } from "./road-distance";
import { disposeArt } from "./tank-art-materials";

/** Afternoon sun as east, up, south; light from the south-west. */
export const BOCAGE_LIGHT = {
  sun: [-0.42, 0.79, 0.45] as [number, number, number],
  skyYaw: -0.4,
};

/** Visible land extends past the battlefield; it shares the battlefield's grid
 * so every in-bounds triangle is exactly the one the simulation drives on. */
const SPACING = 3;
const VISIBLE = BOCAGE_LIMIT + 40 * SPACING;
const TERRAIN_TILE = 50;

const FIELD_TINT = {
  plough: [0.86, 0.74, 0.6, 0.85],
  stubble: [1.02, 0.93, 0.66, 0.45],
  pasture: [0.92, 1.0, 0.86, 0],
} as const;

/** Deterministic scatter, so every crew sees the same countryside. */
function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

function groundTone(x: number, z: number) {
  let tint: readonly number[] = [0.9, 0.98, 0.84, 0.08];
  for (const field of BOCAGE_FIELDS)
    if (
      Math.abs(x - field.x) < field.width / 2 &&
      Math.abs(z - field.z) < field.depth / 2
    )
      tint = FIELD_TINT[field.kind];
  let [r, g, b, soil] = tint;
  // Low-frequency mottling keeps large fields from reading as flat paint.
  const mottle =
    0.06 * Math.sin(x * 0.13 + z * 0.07) + 0.05 * Math.cos(x * 0.05 - z * 0.11);
  r += mottle;
  g += mottle;
  b += mottle * 0.6;
  let mud = 0;
  for (const road of BOCAGE_ROADS) {
    const edge = roadDistance(x, z, road) - road.width / 2;
    mud = Math.max(mud, Math.min(1, Math.max(0, 1 - edge / 1.6)));
  }
  return { r, g, b, soil, mud };
}

function terrainTile(minColumn: number, minRow: number, samples: number) {
  const maxColumn = Math.min(samples - 1, minColumn + TERRAIN_TILE);
  const maxRow = Math.min(samples - 1, minRow + TERRAIN_TILE);
  const stride = maxColumn - minColumn + 1;
  const positions: number[] = [];
  const colors: number[] = [];
  const surface: number[] = [];
  const indices: number[] = [];
  for (let row = minRow; row <= maxRow; row++)
    for (let column = minColumn; column <= maxColumn; column++) {
      const x = -VISIBLE + column * SPACING;
      const z = -VISIBLE + row * SPACING;
      positions.push(x, bocageHeight(x, z), z);
      const tone = groundTone(x, z);
      colors.push(tone.r, tone.g, tone.b);
      surface.push(tone.soil, tone.mud);
      if (column === maxColumn || row === maxRow) continue;
      const nw = (row - minRow) * stride + column - minColumn;
      // Same NE–SW diagonal as terrainHeightAt.
      indices.push(
        nw,
        nw + stride,
        nw + 1,
        nw + 1,
        nw + stride,
        nw + stride + 1,
      );
    }
  const geometry = new THREE.BufferGeometry()
    .setAttribute("position", new THREE.Float32BufferAttribute(positions, 3))
    .setAttribute("color", new THREE.Float32BufferAttribute(colors, 3))
    .setAttribute("surface", new THREE.Float32BufferAttribute(surface, 2))
    .setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function groundMaterial(
  grass: THREE.Texture,
  soil: THREE.Texture,
  mud: THREE.Texture,
) {
  const material = new THREE.MeshStandardMaterial({
    map: grass,
    vertexColors: true,
    roughness: 1,
  });
  material.customProgramCacheKey = () => "bocage-ground";
  material.onBeforeCompile = (shader) => {
    shader.uniforms.soilMap = { value: soil };
    shader.uniforms.mudMap = { value: mud };
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        "#include <common>\nattribute vec2 surface;\nvarying vec2 vSurface;\nvarying vec2 vLand;",
      )
      .replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvSurface = surface;\nvLand = position.xz;",
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        "#include <common>\nuniform sampler2D soilMap;\nuniform sampler2D mudMap;\nvarying vec2 vSurface;\nvarying vec2 vLand;",
      )
      .replace(
        "#include <map_fragment>",
        `
        vec3 grassTone = texture2D(map, vLand / 7.0).rgb;
        vec3 soilTone = texture2D(soilMap, vLand / 6.0).rgb;
        vec3 mudTone = texture2D(mudMap, vLand / 5.0).rgb;
        vec3 ground = mix(grassTone, soilTone, vSurface.x);
        ground = mix(ground, mudTone * vec3(1.05, 0.98, 0.9), vSurface.y);
        diffuseColor.rgb *= ground;`,
      );
  };
  return material;
}

/** A triangular prism roof spanning x, ridge along z, eaves at y = 0. */
function gableRoof(width: number, depth: number, rise: number) {
  const w = width / 2 + 0.35;
  const d = depth / 2 + 0.35;
  const p = [
    [-w, 0, -d],
    [w, 0, -d],
    [0, rise, -d],
    [-w, 0, d],
    [w, 0, d],
    [0, rise, d],
  ];
  const faces = [
    [0, 2, 1],
    [3, 4, 5],
    [0, 3, 5],
    [0, 5, 2],
    [1, 2, 5],
    [1, 5, 4],
  ];
  const geometry = new THREE.BufferGeometry().setAttribute(
    "position",
    new THREE.Float32BufferAttribute(
      faces.flatMap((face) => face.flatMap((i) => p[i])),
      3,
    ),
  );
  geometry.computeVertexNormals();
  return geometry;
}

function worldUv(geometry: THREE.BufferGeometry, scale: number) {
  const positions = geometry.getAttribute("position");
  const normals = geometry.getAttribute("normal");
  const uv = geometry.getAttribute("uv");
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i),
      y = positions.getY(i),
      z = positions.getZ(i);
    uv.setXY(
      i,
      (Math.abs(normals.getX(i)) > 0.5 ? z : x) / scale,
      (Math.abs(normals.getY(i)) > 0.5 ? z : y) / scale,
    );
  }
  return geometry;
}

interface Materials {
  stone: THREE.Material;
  plaster: THREE.Material;
  slate: THREE.Material;
  thatch: THREE.Material;
  timber: THREE.Material;
  dark: THREE.Material;
  bank: THREE.Material;
  foliage: THREE.Material;
  bark: THREE.Material;
}

function addBuilding(
  group: THREE.Group,
  cover: (typeof BOCAGE_COVER)[number],
  m: Materials,
) {
  const base = cover.y;
  const along = cover.depth >= cover.width;
  const roofRise =
    cover.kind === "tower" ? 4 : cover.kind === "church" ? 3.4 : 2.6;
  const wallHeight = cover.height - roofRise;
  const walls = new THREE.Mesh(
    worldUv(
      new THREE.BoxGeometry(cover.width, wallHeight + 1.5, cover.depth),
      3,
    ),
    cover.kind === "barn"
      ? m.timber
      : cover.kind === "house"
        ? m.plaster
        : m.stone,
  );
  // Sunk below the lowest corner, so a slope never shows a gap.
  walls.position.set(cover.x, base + (wallHeight - 1.5) / 2, cover.z);
  group.add(walls);

  if (cover.kind === "tower") {
    const spire = new THREE.Mesh(
      new THREE.ConeGeometry(cover.width * 0.74, roofRise, 4),
      m.slate,
    );
    spire.rotation.y = Math.PI / 4;
    spire.position.set(cover.x, base + wallHeight + roofRise / 2, cover.z);
    group.add(spire);
    for (const [dx, dz, rot] of [
      [0, -cover.depth / 2, 0],
      [0, cover.depth / 2, 0],
      [-cover.width / 2, 0, Math.PI / 2],
      [cover.width / 2, 0, Math.PI / 2],
    ]) {
      const louvre = new THREE.Mesh(
        new THREE.BoxGeometry(1.4, 2.4, 0.3),
        m.dark,
      );
      louvre.rotation.y = rot;
      louvre.position.set(cover.x + dx, base + wallHeight - 2.4, cover.z + dz);
      group.add(louvre);
    }
  } else {
    const roof = new THREE.Mesh(
      gableRoof(
        along ? cover.width : cover.depth,
        along ? cover.depth : cover.width,
        roofRise,
      ),
      cover.kind === "barn" ? m.thatch : m.slate,
    );
    if (!along) roof.rotation.y = Math.PI / 2;
    roof.position.set(cover.x, base + wallHeight, cover.z);
    group.add(roof);
  }

  // Doors and windows on the long faces.
  const long = along ? cover.depth : cover.width;
  const count = Math.max(1, Math.floor(long / 4.5));
  for (const side of [-1, 1]) {
    for (let i = 0; i < count; i++) {
      const offset = (i - (count - 1) / 2) * (long / count);
      const door =
        cover.kind === "barn"
          ? i === Math.floor(count / 2)
          : i === 0 && side === 1;
      const height = door ? (cover.kind === "barn" ? 3.6 : 2.2) : 1.3;
      const width = door ? (cover.kind === "barn" ? 3.4 : 1.1) : 0.9;
      const y = base + (door ? height / 2 : Math.min(wallHeight - 1.2, 3.4));
      const opening = new THREE.Mesh(
        new THREE.BoxGeometry(along ? 0.2 : width, height, along ? width : 0.2),
        m.dark,
      );
      opening.position.set(
        cover.x + (along ? side * (cover.width / 2 + 0.05) : offset),
        y,
        cover.z + (along ? offset : side * (cover.depth / 2 + 0.05)),
      );
      group.add(opening);
    }
  }
}

function addHedges(group: THREE.Group, m: Materials) {
  const hedges = BOCAGE_COVER.filter((cover) => cover.kind === "hedge");
  const bushes: THREE.Matrix4[] = [];
  const trunks: THREE.Matrix4[] = [];
  const crowns: THREE.Matrix4[] = [];
  const next = random(192);
  const matrix = (
    x: number,
    y: number,
    z: number,
    sx: number,
    sy: number,
    sz: number,
    yaw = 0,
  ) =>
    new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw),
      new THREE.Vector3(sx, sy, sz),
    );
  for (const cover of hedges) {
    const bankHeight = 1.1;
    const bank = new THREE.Mesh(
      worldUv(
        new THREE.BoxGeometry(
          cover.width + 0.6,
          bankHeight + 1.5,
          cover.depth + 0.6,
        ),
        2.5,
      ),
      m.bank,
    );
    bank.position.set(cover.x, cover.y + (bankHeight - 1.5) / 2, cover.z);
    bank.receiveShadow = true;
    group.add(bank);
    const body = new THREE.Mesh(
      worldUv(
        new THREE.BoxGeometry(
          cover.width * 0.98,
          cover.height - bankHeight,
          cover.depth * 0.9,
        ),
        2,
      ),
      m.foliage,
    );
    body.position.set(
      cover.x,
      cover.y + bankHeight + (cover.height - bankHeight) / 2,
      cover.z,
    );
    body.castShadow = body.receiveShadow = true;
    group.add(body);
    // Rounded shrub masses break the box silhouette along its crest and sides.
    const along = cover.width >= cover.depth;
    const length = along ? cover.width : cover.depth;
    const thick = along ? cover.depth : cover.width;
    for (let s = -length / 2 + 1.2; s <= length / 2 - 1.2; s += 1.9) {
      const lateral = (next() - 0.5) * thick * 0.4;
      const size = 1.1 + next() * 0.6;
      bushes.push(
        matrix(
          cover.x + (along ? s : lateral),
          cover.y + cover.height - 0.5 + next() * 0.3,
          cover.z + (along ? lateral : s),
          size * (along ? 1.3 : 0.9),
          size * 0.75,
          size * (along ? 0.9 : 1.3),
          next() * Math.PI,
        ),
      );
    }
    // Pollarded oaks stand in the hedge line, as in Norman bocage.
    for (
      let s = -length / 2 + 6 + next() * 6;
      s < length / 2 - 4;
      s += 14 + next() * 10
    ) {
      const x = cover.x + (along ? s : 0);
      const z = cover.z + (along ? 0 : s);
      const height = 7 + next() * 4;
      trunks.push(matrix(x, cover.y + height / 2, z, 1, height, 1));
      const crown = 3 + next() * 1.6;
      crowns.push(
        matrix(
          x,
          cover.y + height + crown * 0.4,
          z,
          crown,
          crown * 0.85,
          crown,
          next() * 6,
        ),
      );
    }
  }
  return { bushes, trunks, crowns };
}

function addCountryside(trunks: THREE.Matrix4[], crowns: THREE.Matrix4[]) {
  // Woods and orchards beyond the boundary give the horizon depth. None of
  // them stands inside the battlefield pretending to be cover.
  const next = random(1944);
  for (let i = 0; trunks.length < 900 && i < 6000; i++) {
    const x = (next() * 2 - 1) * (VISIBLE - 6);
    const z = (next() * 2 - 1) * (VISIBLE - 6);
    const edge = Math.max(Math.abs(x), Math.abs(z));
    if (edge < BOCAGE_LIMIT + 8) continue;
    // Denser woods further out.
    if (
      next() >
      0.35 + ((edge - BOCAGE_LIMIT) / (VISIBLE - BOCAGE_LIMIT)) * 0.65
    )
      continue;
    if (BOCAGE_ROADS.some((road) => roadDistance(x, z, road) < road.width + 3))
      continue;
    const y = bocageHeight(x, z);
    const height = 6 + next() * 6;
    trunks.push(
      new THREE.Matrix4().compose(
        new THREE.Vector3(x, y + height / 2, z),
        new THREE.Quaternion(),
        new THREE.Vector3(1.1, height, 1.1),
      ),
    );
    const crown = 3.2 + next() * 2.4;
    crowns.push(
      new THREE.Matrix4().compose(
        new THREE.Vector3(x, y + height + crown * 0.35, z),
        new THREE.Quaternion().setFromAxisAngle(
          new THREE.Vector3(0, 1, 0),
          next() * 6,
        ),
        new THREE.Vector3(crown, crown * 0.9, crown),
      ),
    );
  }
}

function instanced(
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  matrices: THREE.Matrix4[],
  shadow: boolean,
) {
  const mesh = new THREE.InstancedMesh(geometry, material, matrices.length);
  matrices.forEach((matrix, i) => mesh.setMatrixAt(i, matrix));
  mesh.computeBoundingSphere();
  mesh.castShadow = shadow;
  mesh.receiveShadow = true;
  return mesh;
}

/** Distant trees cast no shadows. Compact their visible transforms in place
 * before WebGL uploads the buffers, keeping two draw calls for the whole ring. */
function woodsCuller(
  trunks: THREE.InstancedMesh,
  crowns: THREE.InstancedMesh,
  tiles: THREE.Mesh[],
) {
  const meshes = [trunks, crowns];
  for (const tile of tiles) tile.geometry.computeBoundingBox();
  const boxes = Array.from({ length: trunks.count }, () => new THREE.Box3());
  const matrix = new THREE.Matrix4();
  const sources = meshes.map((mesh) => {
    mesh.geometry.computeBoundingBox();
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, matrix);
      boxes[i].union(mesh.geometry.boundingBox!.clone().applyMatrix4(matrix));
    }
    return mesh.instanceMatrix.array.slice();
  });
  // Allow for Float32 rounding between the CPU transform and the shader.
  for (const box of boxes) box.expandByScalar(0.01);
  const frustum = new THREE.Frustum();
  const slots = Uint32Array.from(boxes, (_, i) => i);
  const lastProjection = new THREE.Matrix4();
  return (camera: THREE.PerspectiveCamera) => {
    camera.updateWorldMatrix(true, false);
    trunks.updateWorldMatrix(true, false);
    // Bounds are in the common local frame of the two meshes.
    matrix
      .multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
      .multiply(trunks.matrixWorld);
    if (matrix.equals(lastProjection)) return;
    lastProjection.copy(matrix);
    frustum.setFromProjectionMatrix(
      matrix,
      camera.coordinateSystem,
      camera.reversedDepth,
    );
    // Ground tiles receive but never cast shadows. Their flat boxes fit much
    // more tightly than Three's default spheres at the edge of the frame.
    for (const tile of tiles)
      tile.visible = frustum.intersectsBox(tile.geometry.boundingBox!);
    let count = 0,
      changed = false;
    for (let i = 0; i < boxes.length; i++) {
      if (!frustum.intersectsBox(boxes[i])) continue;
      if (slots[count] !== i) {
        slots[count] = i;
        for (let part = 0; part < meshes.length; part++) {
          matrix.fromArray(sources[part], i * 16);
          meshes[part].setMatrixAt(count, matrix);
        }
        changed = true;
      }
      count++;
    }
    for (const mesh of meshes) {
      mesh.count = count;
      if (changed) mesh.instanceMatrix.needsUpdate = true;
    }
  };
}

function addObjective(group: THREE.Group) {
  const { x, z, radius } = BOCAGE_LEVEL.zone;
  const marks = Array.from({ length: 96 }, (_, i) => {
    const angle = (i * Math.PI) / 48;
    const east = x + Math.cos(angle) * radius;
    const south = z + Math.sin(angle) * radius;
    return new THREE.Vector3(east, bocageHeight(east, south) + 0.15, south);
  });
  group.add(
    new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints(marks),
      new THREE.LineBasicMaterial({ color: 0xe7c574 }),
    ),
  );
}

export function buildBocage(
  scene: THREE.Scene,
  signal: AbortSignal,
  manager: THREE.LoadingManager,
) {
  const group = new THREE.Group();
  group.name = "BocageVillage";
  const textures: THREE.Texture[] = [];
  const materials: THREE.Material[] = [];
  let cull: ReturnType<typeof woodsCuller> | undefined;
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    signal.removeEventListener("abort", release);
    cull = undefined;
    group.removeFromParent();
    disposeArt(group, { materials, textures });
    textures.length = materials.length = 0;
  };
  if (signal.aborted) release();
  else signal.addEventListener("abort", release, { once: true });

  const loader = new THREE.TextureLoader();
  const texture = async (path: string) => {
    const image = await loader.loadAsync(path);
    if (released) image.dispose();
    else textures.push(image);
    image.colorSpace = THREE.SRGBColorSpace;
    image.wrapS = image.wrapT = THREE.RepeatWrapping;
    image.anisotropy = 4;
    return image;
  };
  const key = "bocage-village";
  const requests = () =>
    [
      texture("/art/terrain/leafy_grass_diff_1k.jpg"),
      texture("/art/terrain/farm_soil_diff_1k.jpg"),
      texture("/art/terrain/muddy_tracks_diff_1k.jpg"),
      texture("/art/terrain/old_stone_wall_02_diff_1k.jpg"),
      texture("/art/terrain/brown_mud_leaves_01_diff_1k.jpg"),
    ] as const;
  if (!released) manager.itemStart(key);
  const downloads = released ? undefined : Promise.all(requests());
  const ready = downloads
    ?.then(([grass, soil, mud, stoneMap, leaves]) => {
      if (released) return false;
      const ground = groundMaterial(grass, soil, mud);
      const m: Materials = {
        stone: new THREE.MeshStandardMaterial({
          map: stoneMap,
          color: 0xd6ccb6,
          roughness: 1,
        }),
        plaster: new THREE.MeshStandardMaterial({
          map: stoneMap,
          color: 0xf0e6d0,
          roughness: 0.95,
        }),
        slate: new THREE.MeshStandardMaterial({
          color: 0x4a4f55,
          roughness: 0.8,
          side: THREE.DoubleSide,
        }),
        thatch: new THREE.MeshStandardMaterial({
          map: leaves,
          color: 0xb79a63,
          roughness: 1,
          side: THREE.DoubleSide,
        }),
        timber: new THREE.MeshStandardMaterial({
          map: stoneMap,
          color: 0xa88f73,
          roughness: 1,
        }),
        dark: new THREE.MeshStandardMaterial({
          color: 0x2a2826,
          roughness: 0.9,
        }),
        bank: new THREE.MeshStandardMaterial({
          map: soil,
          color: 0xa59a80,
          roughness: 1,
        }),
        foliage: new THREE.MeshStandardMaterial({
          map: grass,
          color: 0x6f8a4c,
          roughness: 1,
        }),
        bark: new THREE.MeshStandardMaterial({ color: 0x5a4a3b, roughness: 1 }),
      };
      materials.push(ground, ...Object.values(m));

      const tiles: THREE.Mesh[] = [];
      const samples = (2 * VISIBLE) / SPACING + 1;
      for (let row = 0; row < samples - 1; row += TERRAIN_TILE)
        for (let column = 0; column < samples - 1; column += TERRAIN_TILE) {
          const tile = new THREE.Mesh(
            terrainTile(column, row, samples),
            ground,
          );
          tile.receiveShadow = true;
          tiles.push(tile);
          group.add(tile);
        }

      const village = new THREE.Group();
      for (const [id, cover] of BOCAGE_COVER.entries()) {
        if (cover.kind === "hedge") continue;
        const building = new THREE.Group();
        building.name = structureName(id);
        addBuilding(building, cover, m);
        village.add(building);
      }
      village.traverse((object) => {
        object.castShadow = object.receiveShadow = true;
      });
      group.add(village);
      const { bushes, trunks, crowns } = addHedges(group, m);
      const hedgeTrees = trunks.length;
      addCountryside(trunks, crowns);
      const woodTrunks = instanced(
        new THREE.CylinderGeometry(0.22, 0.32, 1, 5),
        m.bark,
        trunks.slice(hedgeTrees),
        false,
      );
      const woodCrowns = instanced(
        new THREE.IcosahedronGeometry(1, 0),
        m.foliage,
        crowns.slice(hedgeTrees),
        false,
      );
      cull = woodsCuller(woodTrunks, woodCrowns, tiles);
      const foliage = new THREE.IcosahedronGeometry(1, 1);
      group.add(
        instanced(foliage, m.foliage, bushes, true),
        instanced(
          new THREE.CylinderGeometry(0.22, 0.32, 1, 6),
          m.bark,
          trunks.slice(0, hedgeTrees),
          true,
        ),
        instanced(foliage, m.foliage, crowns.slice(0, hedgeTrees), true),
        woodTrunks,
        woodCrowns,
      );
      addObjective(group);
      scene.add(group);
      return true;
    })
    .catch((error: unknown) => {
      release();
      if (!signal.aborted) console.warn("樹籬村莊場景載入失敗。", error);
      return false;
    })
    .finally(() => manager.itemEnd(key));

  return {
    ready: ready ?? Promise.resolve(false),
    sun: BOCAGE_LIGHT.sun,
    update(_x: number, _z: number) {},
    cull(camera: THREE.PerspectiveCamera) {
      cull?.(camera);
    },
  };
}

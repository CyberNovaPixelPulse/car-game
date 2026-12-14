import { roadDistance } from "./road-distance";
import type { OccupationLevel } from "./tank-occupation";
import { terrainHeightAt, type TerrainHeightGrid } from "./tank-terrain";

/** A compact Norman bocage village: sunken lanes, hedgerow fields and a stone
 * church at the crossroads. Invented for play, not a named engagement. */

type MapPoint = readonly [x: number, z: number];

interface Road {
  readonly width: number;
  readonly cut: number;
  readonly points: readonly MapPoint[];
}

export const BOCAGE_LIMIT = 180;
const SPACING = 3;
/** Village crossroads, the capture objective. North is -z. */
export const BOCAGE_CROSSROADS = { x: 0, z: -55 } as const;

export const BOCAGE_ROADS: readonly Road[] = [
  // Main lane, south to north through the village.
  {
    width: 7,
    cut: 0.6,
    points: [
      [4, 200],
      [6, 150],
      [2, 90],
      [-4, 30],
      [0, -30],
      [0, -55],
      [6, -120],
      [10, -200],
    ],
  },
  // Village street, west to east.
  {
    width: 7,
    cut: 0.5,
    points: [
      [-200, -48],
      [-90, -52],
      [-30, -55],
      [0, -55],
      [40, -60],
      [110, -72],
      [200, -80],
    ],
  },
  // Sunken farm track to the west.
  {
    width: 5,
    cut: 0.6,
    points: [
      [-4, 30],
      [-60, 40],
      [-120, 30],
      [-200, 36],
    ],
  },
  // Eastern flanking track, looping up to the village street.
  {
    width: 5,
    cut: 0.55,
    points: [
      [2, 90],
      [60, 96],
      [120, 80],
      [150, 20],
      [110, -72],
    ],
  },
];

export const BOCAGE_FIELDS = [
  { x: -95, z: 140, width: 150, depth: 76, kind: "pasture" },
  { x: -95, z: 65, width: 150, depth: 66, kind: "plough" },
  { x: -120, z: -10, width: 120, depth: 70, kind: "stubble" },
  { x: -30, z: 0, width: 50, depth: 50, kind: "pasture" },
  { x: 70, z: 125, width: 120, depth: 60, kind: "stubble" },
  { x: 90, z: 20, width: 100, depth: 70, kind: "plough" },
  { x: 40, z: 5, width: 50, depth: 60, kind: "pasture" },
  { x: -100, z: -150, width: 150, depth: 56, kind: "plough" },
  { x: 90, z: -145, width: 150, depth: 66, kind: "pasture" },
  { x: 120, z: -40, width: 70, depth: 40, kind: "stubble" },
] as const;

export type BocageCoverKind = "hedge" | "house" | "church" | "tower" | "barn";
interface CoverPlan {
  readonly kind: BocageCoverKind;
  readonly x: number;
  readonly z: number;
  readonly width: number;
  readonly depth: number;
  readonly height: number;
}

const hedge = (x: number, z: number, width: number, depth: number) =>
  ({ kind: "hedge", x, z, width, depth, height: 2.6 }) as const;

/** Solid cover: hedgerow banks and stone buildings. Kept short, because the
 * enemy navigator plans around every corner of every box. */
export const BOCAGE_COVER_PLAN: readonly CoverPlan[] = [
  hedge(-64, 100, 112, 2.2),
  hedge(63.5, 60, 103, 2.2),
  hedge(-60, 0, 2.2, 40),
  hedge(70, 5, 2.2, 70),
  hedge(-81, -120, 138, 2.2),
  hedge(80, -110, 120, 2.2),
  hedge(-80, -76, 2.2, 28),
  hedge(40, 20, 2.2, 50),
  hedge(-35, 70, 50, 2.2),
  { kind: "house", x: -18, z: -72, width: 12, depth: 10, height: 7 },
  { kind: "church", x: 22, z: -80, width: 12, depth: 22, height: 9 },
  { kind: "tower", x: 22, z: -96, width: 6, depth: 6, height: 17 },
  { kind: "house", x: -20, z: -36, width: 14, depth: 9, height: 6.5 },
  { kind: "barn", x: 22, z: -34, width: 12, depth: 12, height: 7 },
  { kind: "house", x: -46, z: -66, width: 10, depth: 8, height: 6 },
  { kind: "house", x: 52, z: -48, width: 10, depth: 8, height: 6 },
];

const smoothstep = (edge0: number, edge1: number, value: number) => {
  const t = Math.max(0, Math.min(1, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

/** Natural ground before lanes are cut, in metres above the spawn valley. The
 * village sits on a low rise; the countryside rolls gently beyond it. */
function naturalHeight(x: number, z: number) {
  const dx = x - BOCAGE_CROSSROADS.x;
  const dz = z - BOCAGE_CROSSROADS.z;
  const rise = 6 * Math.exp(-(dx * dx + dz * dz) / (2 * 75 * 75));
  const rolling =
    2.4 * Math.sin(x / 37 + 0.6) * Math.cos(z / 53 - 0.3) +
    1.6 * Math.sin((x + z) / 61 + 1.1) +
    0.7 * Math.cos((x - 2 * z) / 29);
  // The village plateau stays nearly level so its buildings sit square.
  const settle = 0.25 + 0.75 * smoothstep(35, 70, Math.hypot(dx, dz));
  return 4 + rise + rolling * settle - z * 0.018;
}

/** Ground height including sunken lanes. Continues beyond the battlefield so
 * scenery can extend the same land to the horizon. */
export function bocageHeight(x: number, z: number) {
  let cut = 0;
  for (const road of BOCAGE_ROADS) {
    const shoulder = Math.min(1, roadDistance(x, z, road) / road.width);
    cut = Math.max(cut, road.cut * (1 - shoulder * shoulder));
  }
  return naturalHeight(x, z) - cut;
}

export function bocageGrid(
  minX: number,
  minZ: number,
  spacing: number,
  samples: number,
): TerrainHeightGrid {
  return {
    minX,
    minZ,
    spacing,
    elevations: Array.from({ length: samples }, (_, row) =>
      Array.from({ length: samples }, (_, column) =>
        bocageHeight(minX + column * spacing, minZ + row * spacing),
      ),
    ),
  };
}

export const BOCAGE_TERRAIN = bocageGrid(
  -BOCAGE_LIMIT,
  -BOCAGE_LIMIT,
  SPACING,
  (2 * BOCAGE_LIMIT) / SPACING + 1,
);

function coverBase(terrain: TerrainHeightGrid, box: CoverPlan) {
  const heights: number[] = [];
  for (const u of [-0.5, -0.25, 0, 0.25, 0.5])
    for (const v of [-0.5, -0.25, 0, 0.25, 0.5])
      heights.push(
        terrainHeightAt(terrain, box.x + box.width * u, box.z + box.depth * v),
      );
  return Math.min(...heights);
}

export const BOCAGE_COVER = BOCAGE_COVER_PLAN.map((box) => ({
  ...box,
  y: coverBase(BOCAGE_TERRAIN, box),
}));

export const BOCAGE_LEVEL: OccupationLevel = {
  id: "bocage-village",
  battlefield: {
    limit: BOCAGE_LIMIT,
    tankRadius: 3.4,
    terrain: BOCAGE_TERRAIN,
    cover: BOCAGE_COVER.map(({ kind, x, y, z, width, depth, height }, id) => ({
      structure: kind === "hedge" ? undefined : { id, durability: 180 },
      x,
      y,
      z,
      width,
      depth,
      height,
    })),
  },
  spawn: { x: 6, z: 150, yaw: 0 },
  zone: { ...BOCAGE_CROSSROADS, radius: 16 },
  captureSeconds: 14,
  decayPerSecond: 0.12,
  enemies: [
    // Tiger waits in the churchyard, covering the crossroads.
    {
      kind: "tiger",
      x: 40,
      z: -86,
      yaw: Math.PI,
      deployment: { mode: "guard" },
    },
    {
      kind: "panzer",
      x: -30,
      z: -92,
      yaw: Math.PI,
      deployment: { mode: "guard" },
    },
    {
      kind: "panzer",
      x: -60,
      z: -40,
      yaw: Math.PI,
      deployment: { mode: "guard" },
    },
    {
      kind: "panzer",
      x: 110,
      z: -20,
      yaw: Math.PI,
      deployment: {
        mode: "patrol",
        points: [
          { x: 150, z: 20 },
          { x: 120, z: 80 },
          { x: 60, z: 96 },
          { x: 120, z: 80 },
          { x: 150, z: 20 },
          { x: 110, z: -60 },
        ],
      },
    },
  ],
};

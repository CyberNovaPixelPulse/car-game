import pasture from "./levels/hill192-pasture-height.json" with { type: "json" };
import dem from "./levels/hill192-dem.json" with { type: "json" };
import type { OccupationLevel } from "./tank-occupation";
import { terrainHeightAt, type TerrainHeightGrid } from "./tank-terrain";

type MapPoint = readonly [x: number, z: number];

interface Road {
  readonly width: number;
  readonly cut: number;
  readonly points: readonly MapPoint[];
}

export const HILL_192_LIMIT = (dem.spacing * (dem.size - 1)) / 2;
export const HILL_192_DATUM = 167;

export const HILL_192_ROADS: readonly Road[] = [
  {
    width: 8,
    cut: 0.55,
    points: [
      [-117, -300],
      [-112, -180],
      [-110, -75],
      [-110, 95],
      [-106, 180],
      [-96, 300],
    ],
  },
  {
    width: 7.5,
    cut: 0.72,
    points: [
      [-110, -75],
      [-176, -107],
      [-228, -69],
      [-239, -18],
      [-229, 37],
      [-190, 92],
      [-110, 95],
    ],
  },
  {
    width: 7,
    cut: 0.4,
    points: [
      [-229, 37],
      [-262, 55],
      [-300, 71],
    ],
  },
  {
    width: 8,
    cut: 0.42,
    points: [
      [-110, 95],
      [-53, 108],
      [50, 90],
      [153, 114],
      [234, 153],
      [300, 172],
    ],
  },
  {
    width: 7,
    cut: 0.45,
    points: [
      [-110, -75],
      [-58, -112],
      [22, -130],
      [109, -129],
      [151, -87],
      [159, 29],
      [153, 114],
    ],
  },
];

export const HILL_192_FIELDS = [
  { x: -218, z: -187, width: 102, depth: 130, kind: "plough" },
  { x: -294, z: -60, width: 65, depth: 80, kind: "pasture" },
  { x: -207, z: -58, width: 88, depth: 89, kind: "stubble" },
  { x: -206, z: 40, width: 88, depth: 45, kind: "pasture" },
  { x: -211, z: 119, width: 95, depth: 142, kind: "plough" },
  { x: -92, z: -50, width: 113, depth: 128, kind: "stubble" },
  { x: -77, z: 128, width: 119, depth: 100, kind: "pasture" },
  { x: 35, z: -102, width: 111, depth: 121, kind: "plough" },
  { x: 70, z: 130, width: 100, depth: 90, kind: "stubble" },
  { x: 180, z: 45, width: 98, depth: 94, kind: "pasture" },
] as const;

export function roadDistance(x: number, z: number, road: Road) {
  let nearest = Infinity;
  for (let i = 1; i < road.points.length; i++) {
    const [ax, az] = road.points[i - 1];
    const [bx, bz] = road.points[i];
    const dx = bx - ax;
    const dz = bz - az;
    const fraction = Math.max(
      0,
      Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)),
    );
    const offX = x - ax - fraction * dx;
    const offZ = z - az - fraction * dz;
    nearest = Math.min(nearest, offX * offX + offZ * offZ);
  }
  return Math.sqrt(nearest);
}

const survey: TerrainHeightGrid = {
  minX: -HILL_192_LIMIT,
  minZ: -HILL_192_LIMIT,
  spacing: dem.spacing,
  elevations: dem.elevations,
};

// Keep the measured slopes and form shallow farm-road cuts down to the same
// triangles used by simulation. The editable survey remains in metres ASL.
const spacing = dem.spacing / 2;
const size = 2 * (dem.size - 1) + 1;
export const HILL_192_SURVEY_TERRAIN: TerrainHeightGrid = {
  minX: survey.minX,
  minZ: survey.minZ,
  spacing,
  elevations: Array.from({ length: size }, (_, row) =>
    Array.from({ length: size }, (_, column) => {
      const x = survey.minX + column * spacing;
      const z = survey.minZ + row * spacing;
      let cut = 0;
      for (const road of HILL_192_ROADS) {
        const shoulder = Math.min(1, roadDistance(x, z, road) / road.width);
        cut = Math.max(cut, road.cut * (1 - shoulder * shoulder));
      }
      return terrainHeightAt(survey, x, z) - HILL_192_DATUM - cut;
    }),
  ),
};

// Unreal Landscape vertices are exported as north-up little-endian G16.
// UE uses (sample - 32768) * 16 / 128 centimetres for this Landscape.
const nativeHeights = Uint8Array.from(atob(pasture.data), (value) =>
  value.charCodeAt(0),
);
const nativeSamples = new DataView(nativeHeights.buffer);
export const HILL_192_TERRAIN: TerrainHeightGrid = {
  minX: -HILL_192_LIMIT,
  minZ: -HILL_192_LIMIT,
  spacing: (2 * HILL_192_LIMIT) / (pasture.side - 1),
  elevations: Array.from({ length: pasture.side }, (_, row) =>
    Array.from(
      { length: pasture.side },
      (_, column) =>
        (nativeSamples.getUint16(2 * (row * pasture.side + column), true) -
          32768) /
        800,
    ),
  ),
};

// ---------------------------------------------------------------------------
// Battle layout. North is -z; yaw = atan2(dx, -dz), so yaw 0 faces north.
// The authored shapes below (hedge polylines, walls, ruins, wrecks) are what
// the art pass places models on; collision only ever sees the boxes derived
// from them.

type Polyline = readonly MapPoint[];

/** Hedgerow bank: earth bank, hazel and bramble, too tall to see over. */
export const HILL_192_HEDGE = { thickness: 3, height: 3.5 } as const;

/**
 * Hedgerows, following the existing hazel lines and the field edges. A break
 * between two polylines is a gate or a gap a tank can drive through.
 */
export const HILL_192_HEDGES: readonly Polyline[] = [
  // H1, west of the main road; the gate at z -186..-172 opens to the field.
  [
    [-128, -268],
    [-126, -186],
  ],
  [
    [-125.5, -172],
    [-124, -112],
  ],
  // H2, east of the main road, running on into the east barrier.
  [
    [-99, -300],
    [-97, -128],
    [-40, -128],
    [-40, -125],
  ],
  // HW, the plough field's east edge, turning onto the loop road's outer side
  // and on round the bend to the western spur.
  [
    [-167, -252],
    [-167, -118],
    [-177.2, -119.8],
    [-237.9, -75.4],
    [-250.2, -18.2],
    [-242.5, 26],
  ],
  // Loop road, outer side beyond the spur, up to the summit farm.
  [
    [-233.5, 49.7],
    [-195.8, 102.8],
    [-135, 105.5],
  ],
  // Ambush corner on the west field (P2 waits behind it).
  [
    [-167, -158],
    [-146, -158],
  ],
  // Loop road, inner side, with two gaps into the fields.
  [
    [-150, -82.2],
    [-174.8, -94.2],
    [-218.1, -62.6],
    [-219.1, -58.1],
  ],
  [
    [-221.6, -46.5],
    [-227.8, -17.8],
    [-218.6, 32.6],
    [-206.6, 49.6],
  ],
  [
    [-197.3, 62.7],
    [-184.2, 81.2],
    [-132, 83],
  ],
  // Central lane, west side, two gates.
  [
    [-124, -58],
    [-124, -30],
  ],
  [
    [-124, -18],
    [-124, 30],
  ],
  [
    [-124, 42],
    [-124, 78],
  ],
  // Central lane, east side, two gates staggered against the west ones.
  [
    [-97, -58],
    [-97, -5],
  ],
  [
    [-97, 7],
    [-97, 50],
  ],
  [
    [-97, 62],
    [-97, 78],
  ],
  // East barrier, broken only by the two wreck roadblocks.
  [
    [-40, -112],
    [-38, -80],
    [-37, -40],
    [-36, 0],
    [-32, 30],
    [-22, 60],
    [-19, 96],
  ],
  [
    [-19, 107],
    [-20, 130],
    [-24, 170],
    [-26, 300],
  ],
  // Behind the summit, leaving the main road open for the counterattack.
  [
    [-115, 158],
    [-152, 158],
  ],
  [
    [-99, 158],
    [-22, 158],
  ],
];

/** Low stone walls, waist high: hull down behind them, the turret shows. */
export const HILL_192_WALL = {
  length: 7,
  thickness: 1.2,
  height: 1.5,
} as const;
export const HILL_192_WALLS: readonly {
  readonly x: number;
  readonly z: number;
  /** 0: the wall runs east-west; π/2: north-south. */
  readonly yaw: number;
}[] = [
  // P1's wall north of the A junction.
  { x: -103, z: -106, yaw: 0 },
  // Staggered up the central lane, against the hedges, clear of the road.
  { x: -101.5, z: -35, yaw: 0 },
  { x: -119.5, z: -12, yaw: 0 },
  { x: -101.5, z: 12, yaw: 0 },
  { x: -119.5, z: 35, yaw: 0 },
  { x: -101.5, z: 58, yaw: 0 },
];

export type Hill192RuinKind = "farm" | "barn" | "farmhouse";
export const HILL_192_RUINS: readonly {
  readonly kind: Hill192RuinKind;
  readonly x: number;
  readonly z: number;
  readonly yaw: number;
  readonly width: number;
  readonly depth: number;
  readonly height: number;
}[] = [
  // The farm at the A crossroads, east of the zone, and its barn to the west.
  { kind: "farm", x: -83, z: -72, yaw: 0, width: 10, depth: 14, height: 6 },
  { kind: "barn", x: -134, z: -60, yaw: 0, width: 8, depth: 12, height: 5 },
  // Farmhouse ruin on the summit, west of B.
  {
    kind: "farmhouse",
    x: -140,
    z: 112,
    yaw: 0,
    width: 12,
    depth: 9,
    height: 5.5,
  },
];

export type Hill192WreckKind = "sherman" | "panzer";
/** Burnt-out hull footprint (width across, depth along the hull) at yaw 0. */
export const HILL_192_WRECK_SIZE: Record<
  Hill192WreckKind,
  { readonly width: number; readonly depth: number; readonly height: number }
> = {
  sherman: { width: 3, depth: 6, height: 2.7 },
  panzer: { width: 3.2, depth: 5.9, height: 2.6 },
};
export const HILL_192_WRECKS: readonly {
  readonly kind: Hill192WreckKind;
  readonly x: number;
  readonly z: number;
  /** Axis-aligned (0, ±π/2, π) so the collision box matches the hull. */
  readonly yaw: number;
  /** Part of a roadblock closing an east road. */
  readonly roadblock?: true;
}[] = [
  // A Sherman knocked out on the way down the main road.
  { kind: "sherman", x: -112, z: -160, yaw: Math.PI },
  // Another nosed into the hedge on the west loop's outer verge.
  { kind: "sherman", x: -243.5, z: -5, yaw: Math.PI },
  // A Panzer IV that died holding the central lane.
  { kind: "panzer", x: -117, z: 68, yaw: 0 },
  // Roadblock on the east road out of A.
  { kind: "sherman", x: -40, z: -121.5, yaw: 0, roadblock: true },
  { kind: "panzer", x: -40, z: -115, yaw: Math.PI, roadblock: true },
  // Roadblock on the east road out of B.
  { kind: "sherman", x: -19, z: 98.5, yaw: 0, roadblock: true },
  { kind: "panzer", x: -19, z: 104.5, yaw: Math.PI, roadblock: true },
];

export type Hill192CoverKind = "hedge" | "wall" | "ruin" | "wreck";
interface CoverPlan {
  readonly kind: Hill192CoverKind;
  readonly x: number;
  readonly z: number;
  readonly width: number;
  readonly depth: number;
  readonly height: number;
}
interface Bounds {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

/** Most a near-axis run may drift sideways and still be one straight box. */
const HEDGE_DRIFT = 4;
/** Sideways drift per box where a hedge runs diagonally. */
const HEDGE_STEP = 3.5;
/** Sideways mismatch tolerated when two runs merge into one box. */
const MERGE_SLACK = 1.5;

/**
 * Axis-aligned collision boxes for hedge polylines. A near-axis segment is one
 * box over its extent; a diagonal one is a staircase of overlapping boxes.
 * Touching runs that line up merge into long boxes, keeping the navigator's
 * visibility graph small.
 */
export function hedgeBoxes(
  lines: readonly Polyline[],
  thickness: number = HILL_192_HEDGE.thickness,
  height: number = HILL_192_HEDGE.height,
): CoverPlan[] {
  const half = thickness / 2;
  const boxes: Bounds[] = [];
  for (const line of lines)
    for (let i = 1; i < line.length; i++) {
      const [ax, az] = line[i - 1];
      const [bx, bz] = line[i];
      const drift = Math.min(Math.abs(bx - ax), Math.abs(bz - az));
      const pieces = drift <= HEDGE_DRIFT ? 1 : Math.ceil(drift / HEDGE_STEP);
      for (let k = 0; k < pieces; k++) {
        const px = ax + ((bx - ax) * k) / pieces,
          pz = az + ((bz - az) * k) / pieces,
          qx = ax + ((bx - ax) * (k + 1)) / pieces,
          qz = az + ((bz - az) * (k + 1)) / pieces;
        boxes.push({
          x0: Math.min(px, qx) - half,
          x1: Math.max(px, qx) + half,
          z0: Math.min(pz, qz) - half,
          z1: Math.max(pz, qz) + half,
        });
      }
    }
  const contains = (a: Bounds, b: Bounds) =>
    a.x0 <= b.x0 && a.x1 >= b.x1 && a.z0 <= b.z0 && a.z1 >= b.z1;
  const mergeable = (a: Bounds, b: Bounds) =>
    contains(a, b) ||
    contains(b, a) ||
    // Same row, touching end to end.
    (Math.abs(a.z0 - b.z0) <= MERGE_SLACK &&
      Math.abs(a.z1 - b.z1) <= MERGE_SLACK &&
      a.x0 <= b.x1 &&
      b.x0 <= a.x1 &&
      Math.max(a.x1, b.x1) - Math.min(a.x0, b.x0) >
        Math.max(a.z1, b.z1) - Math.min(a.z0, b.z0)) ||
    // Same column, touching end to end.
    (Math.abs(a.x0 - b.x0) <= MERGE_SLACK &&
      Math.abs(a.x1 - b.x1) <= MERGE_SLACK &&
      a.z0 <= b.z1 &&
      b.z0 <= a.z1 &&
      Math.max(a.z1, b.z1) - Math.min(a.z0, b.z0) >
        Math.max(a.x1, b.x1) - Math.min(a.x0, b.x0));
  for (let merged = true; merged;) {
    merged = false;
    for (let i = 0; i < boxes.length && !merged; i++)
      for (let j = i + 1; j < boxes.length; j++)
        if (mergeable(boxes[i], boxes[j])) {
          const a = boxes[i],
            b = boxes[j];
          boxes[i] = {
            x0: Math.min(a.x0, b.x0),
            x1: Math.max(a.x1, b.x1),
            z0: Math.min(a.z0, b.z0),
            z1: Math.max(a.z1, b.z1),
          };
          boxes.splice(j, 1);
          merged = true;
          break;
        }
  }
  const round = (value: number) => Math.round(value * 100) / 100;
  return boxes.map((b) => ({
    kind: "hedge",
    x: round((b.x0 + b.x1) / 2),
    z: round((b.z0 + b.z1) / 2),
    width: round(b.x1 - b.x0),
    depth: round(b.z1 - b.z0),
    height,
  }));
}

/** A footprint turned a quarter turn swaps its width and depth. */
const quarterTurned = (yaw: number) => Math.abs(Math.sin(yaw)) > Math.SQRT1_2;

/** Every solid box on the field, tagged with what it stands for. */
export const HILL_192_COVER_PLAN: readonly CoverPlan[] = [
  ...hedgeBoxes(HILL_192_HEDGES),
  ...HILL_192_WALLS.map(({ x, z, yaw }) => {
    const { length, thickness, height } = HILL_192_WALL;
    const turned = quarterTurned(yaw);
    return {
      kind: "wall" as const,
      x,
      z,
      width: turned ? thickness : length,
      depth: turned ? length : thickness,
      height,
    };
  }),
  ...HILL_192_RUINS.map(({ x, z, yaw, width, depth, height }) => {
    const turned = quarterTurned(yaw);
    return {
      kind: "ruin" as const,
      x,
      z,
      width: turned ? depth : width,
      depth: turned ? width : depth,
      height,
    };
  }),
  ...HILL_192_WRECKS.map(({ kind, x, z, yaw }) => {
    const { width, depth, height } = HILL_192_WRECK_SIZE[kind];
    const turned = quarterTurned(yaw);
    return {
      kind: "wreck" as const,
      x,
      z,
      width: turned ? depth : width,
      depth: turned ? width : depth,
      height,
    };
  }),
];

function groundRange(terrain: TerrainHeightGrid, box: CoverPlan) {
  const heights: number[] = [];
  for (const u of [-0.5, -0.25, 0, 0.25, 0.5])
    for (const v of [-0.5, -0.25, 0, 0.25, 0.5])
      heights.push(
        terrainHeightAt(terrain, box.x + box.width * u, box.z + box.depth * v),
      );
  return { low: Math.min(...heights), high: Math.max(...heights) };
}

/** Most ground relief under one hedge box before it is cut in two. */
const HEDGE_RELIEF = 1.5;

/**
 * Cut a long hedge box where the ground under it rises, so its bank stands
 * about its full height above every part of the slope it runs along.
 */
function followGround(terrain: TerrainHeightGrid, box: CoverPlan): CoverPlan[] {
  const { low, high } = groundRange(terrain, box);
  const length = Math.max(box.width, box.depth);
  if (box.kind !== "hedge" || high - low <= HEDGE_RELIEF || length < 8)
    return [box];
  const alongX = box.width >= box.depth;
  const piece = (from: number, to: number): CoverPlan => {
    const start =
      (alongX ? box.x - box.width / 2 : box.z - box.depth / 2) + from;
    const centre = start + (to - from) / 2;
    return alongX
      ? { ...box, x: centre, width: to - from }
      : { ...box, z: centre, depth: to - from };
  };
  // Grow each piece in 4 m steps while the ground under it stays even.
  const pieces: CoverPlan[] = [];
  const step = 4;
  let from = 0;
  while (from < length - 1e-6) {
    let to = Math.min(length, from + step);
    while (to < length) {
      const next = Math.min(length, to + step);
      const range = groundRange(terrain, piece(from, next));
      if (range.high - range.low > HEDGE_RELIEF) break;
      to = next;
    }
    pieces.push(piece(from, to));
    from = to;
  }
  return pieces;
}

/**
 * The cover plan standing on `terrain`: each box's base on the lowest ground
 * under it, and hedges cut to follow slopes and raised by the relief left.
 */
export function hill192Cover(terrain: TerrainHeightGrid) {
  return HILL_192_COVER_PLAN.flatMap((box) => followGround(terrain, box)).map(
    (box) => {
      const { low, high } = groundRange(terrain, box);
      return {
        ...box,
        y: low,
        height: box.kind === "hedge" ? box.height + (high - low) : box.height,
      };
    },
  );
}

export const HILL_192_COVER = hill192Cover(HILL_192_TERRAIN);

/** The counterattack's road from behind the summit down to A. */
const RESERVE_ROUTE = [
  { x: -108, z: 120 },
  { x: -110, z: 60 },
  { x: -110, z: 0 },
  { x: -110, z: -60 },
] as const;

export const HILL_192_LEVEL: OccupationLevel = {
  id: "hill-192",
  battlefield: {
    limit: HILL_192_LIMIT,
    tankRadius: 3.4,
    terrain: HILL_192_TERRAIN,
    cover: HILL_192_COVER.map(({ x, y, z, width, depth, height }) => ({
      x,
      y,
      z,
      width,
      depth,
      height,
    })),
  },
  // On the northern road, facing south down it toward A and the summit.
  spawn: { x: -117, z: -280, yaw: Math.PI },
  // A: the farm crossroads south of the hill. B, the summit, opens once A holds.
  checkpoint: { x: -110, z: -75, radius: 18, captureSeconds: 10 },
  zone: { x: -110, z: 95, radius: 18 },
  captureSeconds: 15,
  decayPerSecond: 0.12,
  enemies: [
    // P1: the A junction, behind its low wall.
    {
      kind: "panzer",
      x: -103,
      z: -100,
      yaw: 0,
      beforeCheckpoint: true,
      deployment: { mode: "guard", leash: 30 },
    },
    // P2: round the hedge corner on the west field flank.
    {
      kind: "panzer",
      x: -150,
      z: -150,
      yaw: 0,
      beforeCheckpoint: true,
      deployment: { mode: "guard", leash: 30 },
    },
    // P3: the central lane, behind a low wall.
    {
      kind: "panzer",
      x: -118,
      z: -5,
      yaw: 0,
      deployment: { mode: "guard", leash: 35 },
    },
    // P4: the west loop bend.
    {
      kind: "panzer",
      x: -234,
      z: -40,
      yaw: 0,
      deployment: { mode: "guard", leash: 35 },
    },
    // P5: the west entrance to B, facing back up the loop.
    {
      kind: "panzer",
      x: -199,
      z: 80,
      yaw: Math.atan2(-33, 43),
      deployment: { mode: "guard", leash: 35 },
    },
    // The Tiger holds the summit and covers the central lane.
    {
      kind: "tiger",
      x: -110,
      z: 126,
      yaw: 0,
      range: 150,
      deployment: { mode: "guard", leash: 15 },
    },
    // R1, R2: the counterattack once A falls, up the main road to A.
    {
      kind: "panzer",
      x: -104,
      z: 170,
      yaw: 0,
      readyAfter: 4,
      deployment: { mode: "reserve", points: RESERVE_ROUTE },
    },
    {
      kind: "panzer",
      x: -116,
      z: 176,
      yaw: 0,
      readyAfter: 4,
      deployment: { mode: "reserve", points: RESERVE_ROUTE },
    },
  ],
};

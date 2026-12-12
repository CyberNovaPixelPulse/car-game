/**
 * Where the Hill 192 cover art goes: earth banks bent along the hedge
 * polylines, hedge shrubs and trees on them, drystone walls, ruins and wrecks
 * on their collision boxes. Pure data so the art test can check coverage;
 * hill192-environment.ts turns it into meshes.
 *
 * North is -z. A curve's left normal N = (-tz, tx) points to +z when the
 * curve runs east, matching the cover.glb prototypes' local +z.
 */
import {
  HILL_192_COVER,
  HILL_192_HEDGES,
  HILL_192_RUINS,
  HILL_192_TERRAIN,
  HILL_192_WALL,
  HILL_192_WALLS,
  HILL_192_WRECKS,
  type Hill192RuinKind,
} from "./hill192-level";
import { terrainHeightAt } from "./tank-terrain";

type MapPoint = readonly [x: number, z: number];

/** One instance of a prototype: position, heading and size. */
export interface Placement {
  x: number;
  y: number;
  z: number;
  /** Rotation about +y, radians (three.js convention). */
  yaw: number;
  scale: number;
  /** Lean, radians, about the instance's own x and z axes. */
  tiltX?: number;
  tiltZ?: number;
}

/** A prototype's height above its origin and its spread, at scale 1. */
export interface PrototypeSize {
  top: number;
  radius: number;
}

export interface HedgeCurve {
  /** Resampled centre line, every `step` metres along it. */
  points: [number, number][];
  /** Unit tangents at each point. */
  tangents: [number, number][];
  length: number;
  step: number;
}

export interface BankPiece {
  prototype: "Bank_A" | "Bank_B" | "Bank_C" | "Bank_End";
  curve: number;
  /** Arc length where the piece starts; ends run outward from the curve. */
  start: number;
  /** Arc length per prototype metre (stretches segments to fit the curve). */
  stretch: number;
  /** An end piece: -1 at the curve's start, +1 at its end. */
  end?: -1 | 1;
}

/** Bank segment length in cover.glb and the end piece's reach. */
export const BANK_SEGMENT = 4;
export const BANK_END = 2;
/** Half-width of the bank at its toe and its crest height. */
export const BANK_HALF_WIDTH = 1.7;
export const BANK_CREST = 1.1;
const FILLET = 3.2;
const STEP = 0.5;

/** Small deterministic generator so the layout is the same on every client. */
export function random(seed: number) {
  let state = seed >>> 0 || 1;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
}

/** Round the polyline's corners so banks bend instead of folding. */
function fillet(line: readonly MapPoint[]): [number, number][] {
  if (line.length < 3) return line.map(([x, z]) => [x, z]);
  const out: [number, number][] = [[line[0][0], line[0][1]]];
  for (let i = 1; i < line.length - 1; i++) {
    const [px, pz] = line[i - 1];
    const [cx, cz] = line[i];
    const [nx, nz] = line[i + 1];
    const a = Math.hypot(cx - px, cz - pz);
    const b = Math.hypot(nx - cx, nz - cz);
    const r = Math.min(FILLET, a / 2, b / 2);
    const p0: [number, number] = [
      cx - ((cx - px) / a) * r,
      cz - ((cz - pz) / a) * r,
    ];
    const p1: [number, number] = [
      cx + ((nx - cx) / b) * r,
      cz + ((nz - cz) / b) * r,
    ];
    // Quadratic Bézier through the corner.
    for (let k = 0; k <= 6; k++) {
      const t = k / 6;
      out.push([
        (1 - t) ** 2 * p0[0] + 2 * (1 - t) * t * cx + t * t * p1[0],
        (1 - t) ** 2 * p0[1] + 2 * (1 - t) * t * cz + t * t * p1[1],
      ]);
    }
  }
  const last = line[line.length - 1];
  out.push([last[0], last[1]]);
  return out;
}

export function hedgeCurve(line: readonly MapPoint[]): HedgeCurve {
  const rounded = fillet(line);
  const lengths = [0];
  for (let i = 1; i < rounded.length; i++)
    lengths.push(
      lengths[i - 1] +
        Math.hypot(
          rounded[i][0] - rounded[i - 1][0],
          rounded[i][1] - rounded[i - 1][1],
        ),
    );
  const length = lengths[lengths.length - 1];
  const count = Math.max(2, Math.ceil(length / STEP) + 1);
  const step = length / (count - 1);
  const points: [number, number][] = [];
  let j = 0;
  for (let k = 0; k < count; k++) {
    const s = k * step;
    while (j < rounded.length - 2 && lengths[j + 1] < s) j++;
    const span = lengths[j + 1] - lengths[j] || 1;
    const t = Math.min(1, Math.max(0, (s - lengths[j]) / span));
    points.push([
      rounded[j][0] + (rounded[j + 1][0] - rounded[j][0]) * t,
      rounded[j][1] + (rounded[j + 1][1] - rounded[j][1]) * t,
    ]);
  }
  const tangents = points.map((_, k) => {
    const a = points[Math.max(0, k - 1)];
    const b = points[Math.min(points.length - 1, k + 1)];
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [(b[0] - a[0]) / d, (b[1] - a[1]) / d] as [number, number];
  });
  return { points, tangents, length, step };
}

/** Point and tangent at arc length s; beyond the ends it runs straight on. */
export function curveFrame(curve: HedgeCurve, s: number) {
  const last = curve.points.length - 1;
  const f = s / curve.step;
  const i = Math.min(last - 1, Math.max(0, Math.floor(f)));
  const t = f - i;
  const [ax, az] = curve.points[i];
  const [bx, bz] = curve.points[i + 1];
  const [tax, taz] = curve.tangents[i];
  const [tbx, tbz] = curve.tangents[i + 1];
  let tx = tax + (tbx - tax) * Math.min(1, Math.max(0, t));
  let tz = taz + (tbz - taz) * Math.min(1, Math.max(0, t));
  const d = Math.hypot(tx, tz) || 1;
  tx /= d;
  tz /= d;
  return {
    x: ax + (bx - ax) * t,
    z: az + (bz - az) * t,
    tx,
    tz,
  };
}

export const HILL_192_HEDGE_CURVES = HILL_192_HEDGES.map(hedgeCurve);

/** Bank segments tiling every curve, plus a tapering end at both ends. */
export function bankPieces(curves: readonly HedgeCurve[]): BankPiece[] {
  const pieces: BankPiece[] = [];
  const kinds = ["Bank_A", "Bank_B", "Bank_C"] as const;
  const next = random(192);
  curves.forEach((curve, index) => {
    const count = Math.max(1, Math.round(curve.length / BANK_SEGMENT));
    const stretch = curve.length / (count * BANK_SEGMENT);
    let previous = -1;
    for (let k = 0; k < count; k++) {
      let kind = Math.floor(next() * 3);
      if (kind === previous) kind = (kind + 1) % 3;
      previous = kind;
      pieces.push({
        prototype: kinds[kind],
        curve: index,
        start: k * BANK_SEGMENT * stretch,
        stretch,
      });
    }
    pieces.push({
      prototype: "Bank_End",
      curve: index,
      start: 0,
      stretch: 1,
      end: -1,
    });
    pieces.push({
      prototype: "Bank_End",
      curve: index,
      start: curve.length,
      stretch: 1,
      end: 1,
    });
  });
  return pieces;
}

const ground = (x: number, z: number) =>
  terrainHeightAt(HILL_192_TERRAIN, x, z);

type Box = (typeof HILL_192_COVER)[number];
const HEDGE_BOXES = HILL_192_COVER.filter((box) => box.kind === "hedge");

function boxesAt(boxes: readonly Box[], x: number, z: number, margin = 0) {
  return boxes.filter(
    (b) =>
      Math.abs(x - b.x) <= b.width / 2 + margin &&
      Math.abs(z - b.z) <= b.depth / 2 + margin,
  );
}

/** Highest collision top over a point of a hedge (0 if none). */
export function hedgeTop(x: number, z: number) {
  let top = -Infinity;
  for (const b of boxesAt(HEDGE_BOXES, x, z, 0.6))
    top = Math.max(top, (b.y ?? 0) + b.height);
  return top;
}

/** Shortest distance from a point to any hedge centre line. */
export function hedgeDistance(x: number, z: number) {
  let best = Infinity;
  for (const line of HILL_192_HEDGES)
    for (let i = 1; i < line.length; i++) {
      const [ax, az] = line[i - 1];
      const [bx, bz] = line[i];
      const dx = bx - ax,
        dz = bz - az;
      const t = Math.max(
        0,
        Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)),
      );
      best = Math.min(best, Math.hypot(x - ax - t * dx, z - az - t * dz));
    }
  return best;
}

/** Bushes tall enough for the hedge; a canopy tree from time to time. */
const SHRUBS = [
  ["SM_CommonHazel", 0.3],
  ["SM_Eco_HazelOldStool", 0.45],
  ["SM_Eco_HazelCoppice", 0.25],
] as const;
const TOE = [
  ["SM_Eco_HazelLaid", 0.35],
  ["SM_Eco_HazelRegrowth", 0.35],
  ["SM_Eco_IvyToe", 0.3],
] as const;
/** The hedge prototypes scaled to their measured height (see hedgePlanting). */
export const HEDGE_SIZED_PROTOTYPES = [...SHRUBS, ...TOE].map(([name]) => name);
const TREES = [
  ["SM_Eco_OakEdgeTurn", 0.24],
  ["SM_Eco_RowanOpen", 0.16],
  ["SM_Eco_RowanTilt", 0.16],
  ["SM_Eco_AspenLowFork", 0.14],
  ["SM_Eco_BeechLayered", 0.2],
  ["SM_Eco_BirchLeaning", 0.1],
] as const;

function pick<T extends string>(
  table: readonly (readonly [T, number])[],
  u: number,
) {
  for (const [name, weight] of table) {
    if (u < weight) return name;
    u -= weight;
  }
  return table[table.length - 1][0];
}

export type PlacementSet = Record<string, Placement[]>;

type Frame = ReturnType<typeof curveFrame>;

/** The point `off` metres to the left of the curve at a frame. */
const beside = (f: Frame, off: number) => ({
  x: f.x - f.tz * off,
  z: f.z + f.tx * off,
});

function add(set: PlacementSet, name: string, placement: Placement) {
  (set[name] ??= []).push(placement);
}

/**
 * Shrubs, trees and undergrowth along every hedge. `sizes` gives each world
 * prototype's height so shrubs reach over the hedge's collision box.
 */
export function hedgePlanting(
  curves: readonly HedgeCurve[],
  sizes: Record<string, PrototypeSize>,
): PlacementSet {
  const set: PlacementSet = {};
  const next = random(1944);
  const lean = () => (next() - 0.5) * 0.16;
  const size = (name: string) => sizes[name] ?? { top: 3, radius: 1.5 };
  /** Scale that lifts a prototype from `base` to `top`, within limits. */
  const standOver = (name: string, base: number, top: number, least: number) =>
    Math.min(2.4, Math.max(least, (top - base) / size(name).top));
  for (const curve of curves) {
    // Bushes along the crest, each scaled to stand over the collision box.
    let row = 1;
    for (
      let s = 0.4 + next();
      s < curve.length - 0.2;
      s += 2.2 + next() * 1.0
    ) {
      const f = curveFrame(curve, s);
      row = -row;
      const { x, z } = beside(f, row * (0.25 + next() * 0.55));
      const base = ground(x, z) + BANK_CREST * 0.72;
      const top =
        Math.max(hedgeTop(x, z), ground(x, z) + 3.5) + 0.25 + next() * 1.1;
      const name = pick(SHRUBS, next());
      add(set, name, {
        x,
        y: base,
        z,
        yaw: next() * Math.PI * 2,
        scale: standOver(name, base, top, 0.7),
        tiltX: lean(),
        tiltZ: lean(),
      });
    }
    // A bush closes each end of the hedge over its tapering bank.
    for (const [s, dir] of [
      [0, -1],
      [curve.length, 1],
    ] as const) {
      const f = curveFrame(curve, s);
      const x = f.x + f.tx * dir * 0.5,
        z = f.z + f.tz * dir * 0.5;
      const base = ground(x, z) + 0.2;
      const top = Math.max(hedgeTop(x, z), ground(x, z) + 3.5) + 0.3;
      add(set, "SM_Eco_HazelOldStool", {
        x,
        y: base,
        z,
        yaw: next() * Math.PI * 2,
        scale: standOver("SM_Eco_HazelOldStool", base, top, 0.8),
      });
    }
    // Laid hazel, regrowth and ivy along both toes of the bank.
    for (let s = 0.3; s < curve.length; s += 1.0 + next() * 1.0) {
      const f = curveFrame(curve, s);
      const side = next() < 0.5 ? -1 : 1;
      const { x, z } = beside(f, side * (BANK_HALF_WIDTH - 0.2 + next() * 0.5));
      add(set, pick(TOE, next()), {
        x,
        y: ground(x, z) - 0.05,
        z,
        yaw: next() * Math.PI * 2,
        scale: 0.8 + next() * 0.6,
      });
    }
    // Ferns and nettles on the bank faces; roots where the bank has slipped.
    for (let s = -0.6; s < curve.length + 0.6; s += 0.6 + next() * 0.6) {
      const f = curveFrame(curve, s);
      const side = next() < 0.5 ? -1 : 1;
      const off = side * (0.7 + next() * 0.9);
      const { x, z } = beside(f, off);
      const across = Math.abs(off) / BANK_HALF_WIDTH;
      const rise = BANK_CREST * Math.max(0, 1 - across ** 2.4) ** 0.85;
      const u = next();
      const name =
        u < 0.32
          ? "Fern_A"
          : u < 0.62
            ? "Fern_B"
            : u < 0.72
              ? "Nettle"
              : "SM_Eco_GrassShoulder";
      add(set, name, {
        x,
        y: ground(x, z) + rise - 0.08,
        z,
        yaw: next() * Math.PI * 2,
        scale: 1.1 + next() * 0.8,
        tiltX: side * 0.35,
      });
    }
    for (let s = 3 + next() * 8; s < curve.length - 2; s += 10 + next() * 14) {
      const f = curveFrame(curve, s);
      const side = next() < 0.5 ? -1 : 1;
      const { x, z } = beside(f, side * 1.05);
      add(set, "Roots", {
        x,
        y: ground(x, z) + 0.15,
        z,
        // Lie the root plate along the bank face, leaning into it.
        yaw: Math.atan2(-f.tz, f.tx) + (side < 0 ? Math.PI : 0),
        scale: 0.8 + next() * 0.5,
        tiltX: -0.7,
      });
    }
    // Standard trees grown out of the hedge, many of them leaning.
    for (let s = 6 + next() * 14; s < curve.length - 3; s += 20 + next() * 22) {
      const f = curveFrame(curve, s);
      const { x, z } = beside(f, (next() - 0.5) * 0.8);
      const name = pick(TREES, next());
      const placement: Placement = {
        x,
        y: ground(x, z) + BANK_CREST * 0.6,
        z,
        yaw: next() * Math.PI * 2,
        scale: 1.0 + next() * 0.5,
        tiltX: (next() - 0.5) * 0.22,
        tiltZ: (next() - 0.5) * 0.22,
      };
      add(set, name, placement);
    }
  }
  // A full hazel on every corner, where the rounded bank cuts inside.
  for (const line of HILL_192_HEDGES)
    for (const [x, z] of line.slice(1, -1)) {
      const base = ground(x, z) + 0.3;
      const top = Math.max(hedgeTop(x, z), ground(x, z) + 3.5) + 0.4;
      add(set, "SM_CommonHazel", {
        x,
        y: base,
        z,
        yaw: next() * Math.PI * 2,
        scale: standOver("SM_CommonHazel", base, top, 0.9),
      });
    }
  // Where a diagonal hedge's staircase of boxes reaches past the bank,
  // thicket fills the corners so no box corner stands empty.
  for (const box of HEDGE_BOXES) {
    // A grid reaching to within 0.6 m of the box's edges.
    const axis = (centre: number, size: number) => {
      const span = Math.max(0, size - 1.2);
      const n = Math.ceil(span / 3.2) + 1;
      return Array.from({ length: n }, (_, k) =>
        n === 1 ? centre : centre - span / 2 + (span * k) / (n - 1),
      );
    };
    for (const x of axis(box.x, box.width))
      for (const z of axis(box.z, box.depth)) {
        if (hedgeDistance(x, z) < 1.0) continue;
        const name =
          next() < 0.7 ? "SM_Eco_HazelOldStool" : "SM_Eco_HazelCoppice";
        const base = ground(x, z);
        const top = (box.y ?? 0) + box.height + 0.2 + next() * 0.6;
        add(set, name, {
          x: x + (next() - 0.5) * 0.6,
          y: base - 0.1,
          z: z + (next() - 0.5) * 0.6,
          yaw: next() * Math.PI * 2,
          scale: standOver(name, base, top, 0.8),
          tiltX: lean(),
          tiltZ: lean(),
        });
      }
  }
  return set;
}

const RUIN_PROTOTYPE: Record<Hill192RuinKind, string> = {
  farm: "Ruin_Farm",
  barn: "Ruin_Barn",
  farmhouse: "Ruin_Farmhouse",
};

/** The collision box standing for an authored shape at (x, z). */
function boxFor(kind: Box["kind"], x: number, z: number) {
  const box = HILL_192_COVER.find(
    (b) =>
      b.kind === kind && Math.abs(b.x - x) < 0.01 && Math.abs(b.z - z) < 0.01,
  );
  if (!box) throw new Error(`192 高地缺少 ${kind} 掩體 (${x}, ${z})。`);
  return box;
}

/**
 * Walls and ruins stand on the lowest ground under their box (the footing
 * runs below), turned like the box; their dressing sits around them.
 */
export function masonryPlacements(): PlacementSet {
  const set: PlacementSet = {};
  const next = random(61);
  HILL_192_WALLS.forEach(({ x, z, yaw }, index) => {
    const box = boxFor("wall", x, z);
    add(set, index % 2 ? "Wall_Broken" : "Wall_Intact", {
      x,
      y: box.y ?? 0,
      z,
      yaw: -yaw + (next() < 0.5 ? 0 : Math.PI),
      scale: 1,
    });
    // Nettles and ferns at the wall foot, on the hedge side.
    for (let k = 0; k < 4; k++) {
      const along = (next() - 0.5) * (HILL_192_WALL.length - 0.6);
      const side = next() < 0.5 ? -1 : 1;
      const px = x + Math.cos(yaw) * along - Math.sin(yaw) * side * 0.85;
      const pz = z + Math.sin(yaw) * along + Math.cos(yaw) * side * 0.85;
      add(set, next() < 0.5 ? "Nettle" : "Fern_B", {
        x: px,
        y: ground(px, pz) - 0.05,
        z: pz,
        yaw: next() * Math.PI * 2,
        scale: 0.7 + next() * 0.4,
      });
    }
  });
  for (const ruin of HILL_192_RUINS) {
    const box = boxFor("ruin", ruin.x, ruin.z);
    add(set, RUIN_PROTOTYPE[ruin.kind], {
      x: ruin.x,
      y: box.y ?? 0,
      z: ruin.z,
      yaw: -ruin.yaw,
      scale: 1,
    });
    // Nettles crowd the foot of the walls; a charred beam lies outside.
    const perimeter = 2 * (ruin.width + ruin.depth);
    for (let k = 0; k < 14; k++) {
      let t = next() * perimeter;
      let px: number, pz: number;
      const w = ruin.width / 2 + 0.5,
        d = ruin.depth / 2 + 0.5;
      if (t < ruin.width) [px, pz] = [-w + t, -d];
      else if ((t -= ruin.width) < ruin.depth) [px, pz] = [w, -d + t];
      else if ((t -= ruin.depth) < ruin.width) [px, pz] = [w - t, d];
      else [px, pz] = [-w, d - (t - ruin.width)];
      // Turned with the ruin, like the wall-foot plants.
      const cos = Math.cos(ruin.yaw),
        sin = Math.sin(ruin.yaw);
      [px, pz] = [ruin.x + cos * px - sin * pz, ruin.z + sin * px + cos * pz];
      add(set, next() < 0.7 ? "Nettle" : "Fern_A", {
        x: px,
        y: ground(px, pz) - 0.05,
        z: pz,
        yaw: next() * Math.PI * 2,
        scale: 0.8 + next() * 0.5,
      });
    }
  }
  return set;
}

/** Burnt-out tanks: a few degrees off level, settled into the ground. */
export function wreckPlacements() {
  const next = random(44);
  return HILL_192_WRECKS.map((wreck) => {
    const box = boxFor("wreck", wreck.x, wreck.z);
    return {
      kind: wreck.kind,
      x: wreck.x,
      y: Math.max(box.y ?? 0, ground(wreck.x, wreck.z) - 0.14),
      z: wreck.z,
      yaw: -wreck.yaw,
      pitch: (next() - 0.5) * 0.07,
      roll: (next() - 0.5) * 0.09,
      turret: (next() - 0.5) * 1.1,
    };
  });
}

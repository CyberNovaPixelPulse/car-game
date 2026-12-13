/**
 * A knocked-out tank, the same on every screen: everything here is seeded by
 * the target's id and timed from the moment it was knocked out, so every
 * crew sees the same wreck do the same things.
 *
 * Not a turret tossed into the air. When a round gets in, the propellant in
 * the racks catches: the blast inside heaves the hull on its springs, lifts
 * the turret a hand's breadth off its ring and vents flame and smoke out of
 * every hatch and round the ring. The turret drops back crooked and the gun
 * sags as its elevating gear lets go. Fire takes hold at the hatches and
 * over the engine within seconds, the stowed rounds cook off in bursts for
 * most of a minute, and the wreck burns down to a smoulder over the next few
 * minutes, its paint charring black and rust as it goes.
 */

export type WreckKind = "panzer" | "tiger";
type Point = readonly [right: number, up: number, forward: number];

/**
 * Where a wreck burns out of, in its own frame: metres right, up from the
 * ground under it and forward (tools/blender/build_tank.py). Turret vents
 * turn with the turret; the ring is where the blast escapes under it.
 */
export const VENTS: Record<
  WreckKind,
  {
    turret: readonly Point[];
    hull: readonly Point[];
    engine: Point;
    ring: { radius: number; up: number };
  }
> = {
  panzer: {
    // The commander's cupola on the turret's rear.
    turret: [[0, 2.72, -0.6]],
    // Driver's and radio operator's escape hatches on the hull roof.
    hull: [
      [-0.5, 1.84, 1.22],
      [0.5, 1.84, 1.22],
    ],
    engine: [0, 1.78, -1.75],
    ring: { radius: 0.9, up: 1.8 },
  },
  tiger: {
    // The cupola on the left rear, the loader's hatch on the right.
    turret: [
      [-0.6, 2.97, -0.48],
      [0.5, 2.79, -0.1],
    ],
    hull: [
      [-0.62, 1.94, 2.0],
      [0.62, 1.94, 2.0],
    ],
    engine: [0, 1.94, -2.1],
    ring: { radius: 1.0, up: 1.92 },
  },
};

export const WRECK = {
  /** The hull heaving on its springs from the blast inside, metres. */
  heave: 0.09,
  /** How far the blast lifts the turret off its ring, metres: least, most. */
  lift: [0.08, 0.24],
  /** It comes down this far off its bearing, radians either way: least, most. */
  slew: [0.03, 0.14],
  /** ...sitting crooked on the ring by up to this, radians... */
  tilt: 0.06,
  /** ...and up to this far off the ring's centre, metres. */
  shift: 0.09,
  /** The gun sags to its lowest after `after` seconds, over `over`. Radians. */
  sag: { after: 0.25, over: 1, to: -0.12 },
  /**
   * The fire catches between `catches` seconds, burns full until `full`, is
   * down to `low` of that by `dying` and to `smoulder` by `out`.
   */
  fire: {
    catches: [0.4, 4],
    full: 50,
    dying: 140,
    low: 0.3,
    out: 260,
    smoulder: 0.1,
  },
  /** The paint is charred through after this many seconds. */
  char: 40,
  /** Rounds cooking off: how many, when the first goes, the gaps between. */
  cookOffs: { count: [4, 7], first: [2.5, 6], gap: [2.5, 9] },
} as const;

export interface CookOff {
  /** Seconds after the kill. */
  at: number;
  /** 0.45–1.4: how hard it goes. */
  size: number;
}

export interface WreckSpec {
  /** The turret's lift off the ring, metres. */
  lift: number;
  /** How far it comes down off its bearing, radians, clockwise positive. */
  slew: number;
  /** Its crooked seat: nose up (+) or down, lean right (+) or left. Radians. */
  tiltX: number;
  tiltZ: number;
  /** Off the ring's centre in the turret's frame: metres right and back. */
  shiftX: number;
  shiftZ: number;
  cookOffs: CookOff[];
}

/** mulberry32, seeded from a target id. */
function seeded(id: number) {
  let a = (Math.imul(id | 0, 2654435761) ^ 0x5bd1e995) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const between = (r: () => number, [lo, hi]: readonly number[]) =>
  lo + (hi - lo) * r();
const either = (r: () => number) => (r() < 0.5 ? -1 : 1);

/** The wreck a target id makes. */
export function wreckOf(id: number): WreckSpec {
  const r = seeded(id);
  const lift = between(r, WRECK.lift);
  const slew = either(r) * between(r, WRECK.slew);
  const tiltX = (r() * 2 - 1) * WRECK.tilt;
  const tiltZ = (r() * 2 - 1) * WRECK.tilt;
  const angle = r() * Math.PI * 2;
  const off = WRECK.shift * (0.35 + 0.65 * r());
  const [fewest, most] = WRECK.cookOffs.count;
  const count = fewest + Math.floor(r() * (most - fewest + 1));
  const cookOffs: CookOff[] = [];
  let at = between(r, WRECK.cookOffs.first);
  // One of them goes up hard: a flash over the field, out of every hatch.
  const big = Math.floor(r() * count);
  for (let i = 0; i < count; i++) {
    const size = i === big ? 1.05 + 0.35 * r() : 0.45 + 0.55 * r();
    cookOffs.push({ at, size });
    at += between(r, WRECK.cookOffs.gap);
  }
  return {
    lift,
    slew,
    tiltX,
    tiltZ,
    shiftX: Math.cos(angle) * off,
    shiftZ: Math.sin(angle) * off,
    cookOffs,
  };
}

const GRAVITY = 9.81;
const smooth = (u: number) => {
  const x = Math.min(1, Math.max(0, u));
  return x * x * (3 - 2 * x);
};
const smoothstep = (a: number, b: number, x: number) =>
  smooth((x - a) / (b - a));

/**
 * The turret `age` seconds after the kill: thrown up off the ring, down
 * again with a small bounce, turning crooked on the way and staying so.
 */
export function turretJolt(spec: WreckSpec, age: number) {
  if (!(age > 0))
    return { lift: 0, slew: 0, tiltX: 0, tiltZ: 0, shiftX: 0, shiftZ: 0 };
  const up = Math.sqrt(2 * GRAVITY * spec.lift);
  const flight = (2 * up) / GRAVITY;
  const rebound = up * 0.25;
  const bounce = (2 * rebound) / GRAVITY;
  const lift =
    age < flight
      ? up * age - 0.5 * GRAVITY * age * age
      : age < flight + bounce
        ? rebound * (age - flight) - 0.5 * GRAVITY * (age - flight) ** 2
        : 0;
  const s = smooth(age / flight);
  return {
    lift: Math.max(0, lift),
    slew: spec.slew * s,
    tiltX: spec.tiltX * s,
    tiltZ: spec.tiltZ * s,
    shiftX: spec.shiftX * s,
    shiftZ: spec.shiftZ * s,
  };
}

/** The hull rising on its springs with the blast and settling, metres. */
export function hullHeave(age: number) {
  if (!(age > 0) || age > 1.5) return 0;
  return (
    WRECK.heave * Math.exp(-age / 0.18) * Math.sin((2 * Math.PI * age) / 0.5)
  );
}

/** The gun's elevation, radians: it drops onto its stop once the gear lets go. */
export function gunSag(age: number) {
  const { after, over, to } = WRECK.sag;
  if (!(age > after)) return 0;
  const u = Math.min(1, (age - after) / over);
  return to * u * u;
}

/** How hard the wreck is burning, 0–1. Long-dead wrecks (age Infinity) smoulder. */
export function fireLevel(age: number) {
  const f = WRECK.fire;
  const catching = smoothstep(f.catches[0], f.catches[1], age);
  const burning =
    age <= f.full
      ? 1
      : age <= f.dying
        ? 1 - (1 - f.low) * smoothstep(f.full, f.dying, age)
        : f.low - (f.low - f.smoulder) * smoothstep(f.dying, f.out, age);
  return catching * burning;
}

/** How far the paint has charred, 0–1. */
export function charLevel(age: number) {
  return smoothstep(0.3, WRECK.char, age);
}

/** Embers glowing in the charred paint while the fire is fierce, 0–1. */
export function heatLevel(age: number) {
  return smoothstep(0.5, 6, age) * (1 - smoothstep(40, 150, age));
}

/** The rounds that cook off after `from` and by `to` seconds since the kill. */
export function cookOffsBetween(spec: WreckSpec, from: number, to: number) {
  return spec.cookOffs.filter((c) => c.at > from && c.at <= to);
}

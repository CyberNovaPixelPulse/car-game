import { DRIVING } from "./tank-settings";
import { terrainHeightAt, type TerrainHeightGrid } from "./tank-terrain";
import type { HullPose } from "./tank-world-pose";

const halfContactLength = 2.2;
const halfTrackGauge = 1.05;
const divePerAcceleration = 0.007;
const settleSeconds = 0.24;
/** Body lean out of a turn, radians per m/s² of sideways acceleration. */
const leanPerAcceleration = 0.007;
/** Sideways, the springs are softer and the hull takes longer to settle. */
const rollSettleSeconds = 0.3;
/** A Sherman cannot pull more than this sideways before the tracks slip. */
const maxLateral = 4;

export function restingHullPitch(terrain: TerrainHeightGrid, hull: HullPose) {
  const forwardX = Math.sin(hull.yaw);
  const forwardZ = -Math.cos(hull.yaw);
  const rightX = -forwardZ * halfTrackGauge;
  const rightZ = forwardX * halfTrackGauge;
  const axleHeight = (distance: number) => {
    const x = hull.x + forwardX * distance;
    const z = hull.z + forwardZ * distance;
    return (
      (terrainHeightAt(terrain, x + rightX, z + rightZ) +
        terrainHeightAt(terrain, x - rightX, z - rightZ)) /
      2
    );
  };
  const rise = axleHeight(halfContactLength) - axleHeight(-halfContactLength);
  return Math.atan2(rise, 2 * halfContactLength);
}

export function stepHullPitch(
  terrain: TerrainHeightGrid,
  hull: HullPose & { speed: number },
  previousSpeed: number,
  dt: number,
) {
  const resting = restingHullPitch(terrain, hull);
  const acceleration = Math.max(
    -DRIVING.coast,
    Math.min(DRIVING.coast, (hull.speed - previousSpeed) / dt),
  );
  const target = resting + acceleration * divePerAcceleration;
  const pitch = hull.pitch ?? resting;
  const next = target + (pitch - target) * Math.exp(-dt / settleSeconds);
  return Math.abs(next - target) < 0.0001 ? target : next;
}

/**
 * Sideways tilt of a hull resting on the ground under its two tracks:
 * positive when the right track stands higher than the left. Each track
 * is sampled along its whole run of road wheels.
 */
export function restingHullRoll(terrain: TerrainHeightGrid, hull: HullPose) {
  const forwardX = Math.sin(hull.yaw);
  const forwardZ = -Math.cos(hull.yaw);
  const track = (side: number) => {
    let sum = 0;
    for (const along of [-halfContactLength, 0, halfContactLength])
      sum += terrainHeightAt(
        terrain,
        hull.x + forwardX * along - forwardZ * side * halfTrackGauge,
        hull.z + forwardZ * along + forwardX * side * halfTrackGauge,
      );
    return sum / 3;
  };
  return Math.atan2(track(1) - track(-1), 2 * halfTrackGauge);
}

/**
 * The hull's roll this step: the ground under the tracks, plus a lean out of
 * the turn while driving round one, eased in on the suspension.
 */
export function stepHullRoll(
  terrain: TerrainHeightGrid,
  hull: HullPose & { speed: number; turnRate: number },
  dt: number,
) {
  const resting = restingHullRoll(terrain, hull);
  // Turning right pulls the hull right, so it leans left: right side up.
  const lateral = Math.max(
    -maxLateral,
    Math.min(maxLateral, hull.speed * hull.turnRate),
  );
  const target = resting + lateral * leanPerAcceleration;
  const roll = hull.roll ?? resting;
  const next = target + (roll - target) * Math.exp(-dt / rollSettleSeconds);
  return Math.abs(next - target) < 0.0001 ? target : next;
}

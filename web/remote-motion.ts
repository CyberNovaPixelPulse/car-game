import type { TankState } from "./tank-core";

// Interpolate only the remote vehicle's displayed pose. No prediction past
// a confirmed sample. Controls, events, HUD and audio use the newest state.
const BLEND_MS = 40;
type Pose = TankState["tank"];

function mix(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

export class RemoteMotion {
  private latest?: TankState;
  private from?: Pose;
  private received = 0;

  reset() {
    this.latest = undefined;
    this.from = undefined;
  }

  private pose(now: number, to: Pose) {
    const t = (now - this.received) / BLEND_MS;
    const start = this.from;
    if (!start || t >= 1 || t < 0) return to;
    const turn = to.yaw - start.yaw;
    return {
      ...to,
      x: mix(start.x, to.x, t),
      z: mix(start.z, to.z, t),
      yaw: start.yaw + Math.atan2(Math.sin(turn), Math.cos(turn)) * t,
    };
  }

  display(state: TankState, now: number) {
    const previous = this.latest;
    if (
      state.battle.failed ||
      state.battle.won ||
      state.tank.blocked ||
      state.tank.hp <= 0
    ) {
      this.reset();
      return state;
    }
    if (previous !== state) {
      // Full snapshots replace the object. Drop history across discontinuities
      // and after a long gap instead of playing back missed movement.
      const elapsed = now - this.received;
      this.from =
        previous &&
        elapsed >= 0 &&
        elapsed <= 300 &&
        state.time > previous.time &&
        state.time - previous.time <= 0.3 &&
        Math.hypot(
          state.tank.x - previous.tank.x,
          state.tank.z - previous.tank.z,
        ) <= 4
          ? this.pose(now, previous.tank)
          : undefined;
      this.latest = state;
      this.received = now;
    }
    const tank = this.pose(now, state.tank);
    return tank === state.tank ? state : { ...state, tank };
  }
}

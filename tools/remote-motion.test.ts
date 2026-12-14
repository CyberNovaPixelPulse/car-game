import assert from "node:assert/strict";
import { test } from "node:test";
import { RemoteMotion } from "../web/remote-motion";
import { TankCore } from "../web/tank-core";

function snapshot(ms: number, x = ms / 1000) {
  const core = new TankCore(() => "driver");
  core.start({ participants: [0, 1, 2], seed: 44 });
  const state = core.view();
  state.time = ms / 1000;
  state.tank.x = x;
  state.tank.speed = 1;
  return state;
}

test("remote pose follows the shortest turn without mutating authority or delaying events", () => {
  const motion = new RemoteMotion(),
    a = snapshot(0),
    b = snapshot(100);
  a.tank.yaw = Math.PI - 0.1;
  b.tank.yaw = -Math.PI + 0.1;
  b.tank.hp -= 1;
  const original = JSON.stringify(b);
  assert.equal(motion.display(a, 0), a);
  motion.display(b, 100);
  const half = motion.display(b, 120);
  assert.equal(half.tank.x, 0.05);
  assert.equal(half.tank.hp, b.tank.hp);
  assert.equal(half.weapon, b.weapon);
  assert.equal(half.time, b.time);
  assert(Math.abs(half.tank.yaw - Math.PI) < 1e-8);
  assert.equal(motion.display(b, 140), b);
  assert.equal(motion.display(b, 800), b);
  assert.equal(JSON.stringify(b), original);
});

test("reset, blocked movement, discontinuities and results discard old poses", () => {
  const motion = new RemoteMotion();
  for (const next of [snapshot(20), snapshot(500), snapshot(150, 20)]) {
    motion.reset();
    motion.display(snapshot(100), 100);
    assert.equal(motion.display(next, 150), next);
  }
  const blocked = snapshot(200);
  blocked.tank.blocked = true;
  const result = snapshot(200);
  result.battle.won = true;
  for (const state of [blocked, result]) {
    motion.display(snapshot(150), 150);
    assert.equal(motion.display(state, 200), state);
    const resumed = snapshot(250);
    assert.equal(motion.display(resumed, 250), resumed);
  }
  motion.reset();
  const restart = snapshot(280);
  assert.equal(motion.display(restart, 280), restart);
});

test("count stationary spans over 150 ms on the same moving trace at 60 Hz", (t) => {
  // One unit per second, uninterrupted travel. Track a stall only once,
  // including the final interval. Gaps are delivery intervals, not RTT.
  function run(gaps: number[], smooth: boolean) {
    const motion = new RemoteMotion();
    let state = snapshot(0),
      next = gaps[0],
      index = 0,
      lastX = 0,
      lastChange = 0,
      stalls = 0;
    for (let frame = 0; frame <= 600; frame++) {
      const ms = (frame * 1000) / 60;
      if (ms >= next) {
        state = snapshot(next);
        next += gaps[++index % gaps.length];
      }
      const x = (smooth ? motion.display(state, ms) : state).tank.x;
      assert(x >= lastX && x <= state.tank.x);
      if (x !== lastX || frame === 600) {
        if (ms - lastChange > 150) stalls++;
        lastChange = ms;
        lastX = x;
      }
    }
    return stalls;
  }
  for (const gaps of [[60], [60, 70, 175, 60, 220]]) {
    const base = run(gaps, false),
      candidate = run(gaps, true);
    t.diagnostic(`gaps ${gaps} ms: ${base} -> ${candidate}`);
    if (gaps.length === 1) assert.equal(base, 0);
    else assert(base > 0);
    assert(candidate <= base * 0.8);
  }
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { GameRuntime } from "../web/game-runtime";
import { Session, type Room } from "../web/network";
import { DRIVE } from "../web/tank-core";

// Exercise the runtime boundary after transport ordering/epoch checks. No
// WebRTC, heartbeat, credential validation or wall-clock timers are involved.
function battle(seed: number) {
  let now = 0;
  const roles = ["gunner", "driver", "loader"] as const;
  function station(slot: number) {
    const session = new Session();
    session.slot = slot;
    const runtime = new GameRuntime(session, () => now);
    runtime.onRestoreError = (error) => {
      throw error;
    };
    function room(connected: boolean) {
      const next: Room = {
        code: "ABCDEF",
        epoch: String(seed),
        phase: "battle",
        game: "tank",
        members: roles.map((role, slot) => ({
          role,
          slot,
          name: role,
          connected: slot !== 1 || connected,
          ready: true,
        })),
      };
      session.room = next;
      session.onRoom(next);
    }
    room(true);
    session.onStart([0, 1, 2], seed);
    const snapshot = () => JSON.stringify(runtime.presentation.view());
    function receive(payload: string) {
      session.onState(payload);
      assert.equal(runtime.awaitingFirstSnapshot, false);
      assert.equal(snapshot(), payload);
    }
    return { runtime, session, room, snapshot, receive };
  }
  const host = station(0),
    driver = station(1),
    loader = station(2);
  driver.session.input = (keys, aspect) =>
    host.session.onInput(1, keys, aspect);
  const sent: string[] = [];
  host.session.state = (payload) => sent.push(payload);
  function tick(ms: number) {
    const count = sent.length;
    now += ms;
    host.runtime.frame(now);
    assert.equal(sent.length, count + 1);
    assert.equal(sent[count], host.snapshot());
    return sent[count];
  }
  return {
    host,
    driver,
    loader,
    tick,
    advance(ms: number) {
      now += ms;
    },
    driverFrame() {
      driver.runtime.frame(now);
    },
  };
}

test("both clients restore full v7 snapshots independently after gaps and duplicates", () => {
  const { host, driver, loader, tick, driverFrame } = battle(731);
  assert.equal(host.runtime.awaitingFirstSnapshot, false);
  assert.equal(driver.runtime.awaitingFirstSnapshot, true);
  assert.equal(loader.runtime.awaitingFirstSnapshot, true);
  const initial = tick(100);
  assert.equal(JSON.parse(initial).version, 7);
  driver.receive(initial);
  loader.receive(initial);
  driver.runtime.setInput(DRIVE.forward);
  driverFrame();
  for (let i = 1; i <= 30; i++) {
    const payload = tick(100);
    driver.receive(payload);
    if (i === 1) assert.equal(loader.snapshot(), initial);
    if (i % 5 === 0) {
      loader.receive(payload);
      loader.receive(payload);
      assert.equal(driver.snapshot(), loader.snapshot());
    }
  }
  assert.notEqual(host.runtime.presentation.view().tank.speed, 0);
});

test("a rejected snapshot leaves the previous state and initial sync gate intact", () => {
  const { driver, tick } = battle(732);
  const payload = tick(100);
  const errors: Error[] = [];
  driver.runtime.onRestoreError = (error) => errors.push(error);
  const before = driver.snapshot();
  driver.session.onState(
    JSON.stringify({ ...JSON.parse(payload), version: 6 }),
  );
  assert.equal(driver.runtime.awaitingFirstSnapshot, true);
  assert.equal(driver.snapshot(), before);
  driver.receive(payload);
  driver.session.onState("{");
  assert.equal(errors.length, 2);
  assert.equal(driver.snapshot(), payload);
  driver.receive(tick(100));
});

for (const seconds of [10, 55]) {
  test(`runtime resumes after ${seconds}s frozen without replaying elapsed time or held input`, () => {
    for (const seed of [731, 732, 733]) {
      const { host, driver, loader, advance, tick, driverFrame } = battle(seed);
      const reference = battle(seed);
      for (const peer of [driver, reference.driver])
        peer.runtime.setInput(DRIVE.forward);
      tick(100);
      reference.tick(100);
      driverFrame();
      reference.driverFrame();
      // Disconnect between frames. Compare with an uninterrupted game where
      // the driver released the key at exactly the same simulation time.
      advance(125);
      reference.advance(125);
      reference.host.session.onInput(1, 0);
      host.room(false);
      loader.room(false);
      assert.equal(host.runtime.paused, true);
      assert.equal(loader.runtime.paused, true);
      const frozen = host.snapshot();
      assert.equal(frozen, reference.host.snapshot());
      host.session.onInput(1, DRIVE.forward);
      assert.equal(tick(seconds * 500), frozen);
      loader.receive(frozen);
      advance(seconds * 500);
      host.room(true);
      loader.room(true);
      assert.equal(host.runtime.paused, false);
      assert.equal(loader.runtime.paused, false);
      assert.equal(host.snapshot(), frozen);
      // Session's resumed welcome starts a placeholder core before restoring.
      driver.room(true);
      driver.session.onStart([0, 1, 2], 1);
      assert.equal(driver.runtime.awaitingFirstSnapshot, true);
      driver.receive(frozen);
      const resumed = tick(100);
      assert.equal(resumed, reference.tick(100));
      assert.notEqual(resumed, frozen);
      driver.receive(resumed);
      loader.receive(resumed);
      driverFrame();
      assert.equal(tick(100), reference.tick(100));
    }
  });
}

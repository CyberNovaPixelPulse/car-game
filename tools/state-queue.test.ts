import assert from "node:assert/strict";
import { test } from "node:test";
import { room } from "./session-fixture";

const bytes = 2048;
const frame = (n: number) => String(n).padEnd(bytes, " ");

// Controlled payload-byte model. Excludes envelopes, actual SCTP congestion
// control and network delivery latency. Tick with a virtual clock only.
for (const enabled of [false, true]) {
  test(`10s at half throughput with coalescing ${enabled ? "enabled" : "off by default"}`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { host, a, b, epoch } = await room(
      t,
      enabled ? { coalesceStates: true } : undefined,
    );
    const controls: number[] = [];
    host.onInput = (_, keys) => controls.push(keys);
    host.onAction = (_, action) => controls.push(action);
    const expected: number[] = [];
    let seen = 0;
    const queue = a.dataChannel;
    function step(i: number, budget: number) {
      queue.bufferedAmount = Math.max(0, queue.bufferedAmount - budget);
      host.state(frame(i));
      t.mock.timers.tick(50);
      // This link carries only state during the simulated load.
      const count = a.states().length;
      queue.bufferedAmount += (count - seen) * bytes;
      seen = count;
    }
    for (let i = 0; i < 200; i++) {
      step(i, bytes / 2);
      const action = 2 + (i % 62);
      a.receive("input", { epoch, sequence: i * 3, keys: 1 });
      a.receive("action", { epoch, sequence: i * 3 + 1, action });
      a.receive("action", { epoch, sequence: i * 3 + 1, action });
      a.receive("input", { epoch, sequence: i * 3 + 2, keys: 0 });
      expected.push(1, action, 0);
    }
    assert.deepEqual(controls, expected);
    const peak = queue.bufferedAmount;
    assert.equal(peak, enabled ? 8.5 * bytes : 100.5 * bytes);
    const throttled = seen;
    assert.equal(throttled, enabled ? 108 : 200);
    for (let i = 200; i < 240; i++) step(i, bytes * 2);
    const normal = bytes;
    assert.equal(queue.bufferedAmount <= normal + bytes, enabled);
    const fast = b.states();
    assert.deepEqual(
      fast.map((packet) => packet.sequence),
      Array.from({ length: 240 }, (_, i) => i),
    );
    const slow = a.states();
    for (const [i, packet] of slow.entries()) {
      const sequence = Number(packet.sequence);
      assert.deepEqual(packet, fast[sequence]);
      if (i) assert.ok(sequence > Number(slow[i - 1].sequence));
    }
    assert.equal(slow.at(-1)?.sequence, 239);
    t.diagnostic(
      `Slow sent ${throttled}/200, last restricted queue ${peak} bytes, after 2s ${queue.bufferedAmount} bytes. Fast sent 240/240.`,
    );
  });
}

test("first state bypasses congestion; each recipient independently drains its newest state without another frame", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { host, a, b } = await room(t, { coalesceStates: true });
  a.dataChannel.bufferedAmount = 64000;
  b.bufferSize = 1;
  host.state("first");
  host.state("obsolete");
  host.state("current");
  assert.equal(a.states().length, 1);
  assert.equal(b.states().length, 1);
  a.dataChannel.bufferedAmount = 0;
  t.mock.timers.tick(50);
  assert.deepEqual(
    a.states().map((s) => s.payload),
    ["first", "current"],
  );
  assert.equal(b.states().length, 1);
  b.bufferSize = 0;
  t.mock.timers.tick(50);
  assert.deepEqual(b.states(), a.states());
});

test("resumed welcome includes latest complete state; prior link cannot deliver pending frames", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { host, a, resume } = await room(t, { coalesceStates: true });
  host.state("initial");
  a.dataChannel.bufferedAmount = 64000;
  host.state("pending");
  a.close();
  const replacement = resume();
  const welcome = replacement.sent.at(-1);
  assert.equal(welcome?.type, "welcome");
  assert.equal(welcome?.resumed, true);
  assert.equal(welcome?.payload, "pending");
  a.dataChannel.bufferedAmount = 0;
  t.mock.timers.tick(100);
  assert.deepEqual(
    a.states().map((s) => s.payload),
    ["initial"],
  );
  host.state("after");
  assert.deepEqual(
    replacement.states().map((s) => s.payload),
    ["after"],
  );
});

test("final precedes results, queue cannot cross epochs or outlive leave", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { host, a, b, start, epoch } = await room(t, { coalesceStates: true });
  a.bufferSize = 1;
  host.state("first");
  host.state("pending");
  host.finish("final");
  for (const link of [a, b]) {
    assert.equal(link.sent.at(-2)?.payload, "final");
    assert.equal(link.sent.at(-1)?.type, "room");
    assert.equal(
      (link.sent.at(-1)?.room as { phase: string }).phase,
      "results",
    );
  }
  host.returnToLobby();
  const next = start();
  assert.notEqual(epoch, next);
  host.state("new");
  a.bufferSize = 0;
  t.mock.timers.tick(100);
  assert.deepEqual(
    a.states().map((s) => [s.epoch, s.sequence, s.payload]),
    [
      [epoch, 0, "first"],
      [epoch, 2, "final"],
      [next, 0, "new"],
    ],
  );
  a.bufferSize = 1;
  host.state("not delivered");
  host.leave(false);
  a.bufferSize = 0;
  t.mock.timers.tick(100);
  assert.equal(a.sent.at(-1)?.type, "ended");
});

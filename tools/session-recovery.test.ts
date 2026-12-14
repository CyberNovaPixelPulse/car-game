import assert from "node:assert/strict";
import { test } from "node:test";
import { room } from "./session-fixture";

for (const seconds of [10, 55, 60, 61]) {
  test(`host checks the original reconnect deadline at ${seconds}s`, async (t) => {
    let now = 1000;
    t.mock.method(Date, "now", () => now);
    const { host, a, b, resume } = await room(t);
    host.state("first");
    host.state("latest");
    a.close();
    const deadline = host.room?.reconnectDeadline;
    assert.equal(deadline, 61000);
    now += seconds * 1000;
    const replacement = resume();
    const message = replacement.sent.at(-1)!;
    if (seconds >= 60) {
      assert.equal(message.type, "error");
      assert.equal(host.room?.phase, "lobby");
      assert.deepEqual(
        host.room.members.map((m) => m.slot),
        [0, 2],
      );
      assert(host.room.members.every((m) => !m.ready && m.role === null));
      assert(!replacement.sent.some((x) => x.type === "welcome"));
    } else {
      assert.equal(message.type, "welcome");
      assert.equal(message.slot, 1);
      assert.equal(message.resumed, true);
      assert.equal(message.payload, "latest");
      assert.equal(host.room?.members[1].role, "gunner");
      assert.equal(host.room?.phase, "battle");
      assert.equal(b.sent.at(-1)?.type, "room");
    }
    assert.equal(host.room?.reconnectDeadline, undefined);
  });
}

test("ordered controls, final snapshot and same-room restart isolate prior epochs", async (t) => {
  const { host, a, b, epoch, start } = await room(t);
  const events: number[] = [];
  host.onInput = (_, keys) => events.push(keys);
  host.onAction = (_, action) => events.push(action);
  a.receive("input", { epoch, sequence: 1, keys: 1 });
  a.receive("action", { epoch, sequence: 2, action: 7 });
  a.receive("action", { epoch, sequence: 2, action: 7 });
  a.receive("input", { epoch, sequence: 1, keys: 1 });
  a.receive("input", { epoch, sequence: 3, keys: 0 });
  assert.deepEqual(events, [1, 7, 0]);
  host.finish("final");
  for (const link of [a, b]) {
    assert.equal(link.sent.at(-2)?.payload, "final");
    assert.equal(link.sent.at(-1)?.type, "room");
  }
  assert.equal(host.room?.phase, "results");
  b.receive("return-to-lobby", { epoch });
  const next = start();
  assert.notEqual(next, epoch);
  a.receive("action", { epoch, sequence: 8, action: 7 });
  a.receive("action", { epoch: next, sequence: 1, action: 9 });
  assert.deepEqual(events, [1, 7, 0, 9]);
  host.state("new");
  for (const link of [a, b])
    assert.deepEqual(link.sent.at(-1), {
      type: "state",
      payload: "new",
      epoch: next,
      sequence: 0,
    });
});

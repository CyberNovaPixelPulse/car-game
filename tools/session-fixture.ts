import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type { TestContext } from "node:test";
import { Session } from "../web/network";

// Exercise Session's actual host handshake and epoch checks without a network.
// Copy outbound data at send time, as a remote peer cannot observe later edits.
class Link extends EventEmitter {
  open = true;
  dataChannel = { bufferedAmount: 0 };
  bufferSize = 0;
  states() {
    return this.sent.filter((packet) => packet.type === "state");
  }
  sent: Record<string, unknown>[] = [];
  send(data: Record<string, unknown>) {
    this.sent.push(structuredClone(data));
  }
  receive(type: string, fields: object = {}) {
    this.emit("data", { type, ...fields });
  }
  close() {
    this.open = false;
    this.emit("close");
  }
}

export async function room(
  t: TestContext,
  options?: ConstructorParameters<typeof Session>[0],
) {
  const host = new Session(options);
  const peer = new EventEmitter();
  const previous = Object.getOwnPropertyDescriptor(
    globalThis,
    "sessionStorage",
  );
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: { removeItem() {} },
  });
  t.after(() => {
    host.leave(false);
    if (previous) Object.defineProperty(globalThis, "sessionStorage", previous);
    else Reflect.deleteProperty(globalThis, "sessionStorage");
  });
  Object.assign(host, { open: async () => peer });
  await host.create("host");
  function connect() {
    const link = new Link();
    peer.emit("connection", link);
    return link;
  }
  const a = connect(),
    b = connect();
  a.receive("join", { name: "one" });
  b.receive("join", { name: "two" });
  function start() {
    host.chooseRole("driver");
    host.setReady(true);
    a.receive("crew", { role: "gunner", ready: true });
    b.receive("crew", { role: "loader", ready: true });
    host.start();
    assert.equal(host.room?.phase, "battle");
    return host.room.epoch;
  }
  const epoch = start();
  const token = a.sent.find((x) => x.type === "welcome")?.token;
  assert.equal(typeof token, "string");
  return {
    host,
    a,
    b,
    epoch,
    start,
    resume() {
      const link = connect();
      link.receive("resume", { epoch, token });
      return link;
    },
  };
}

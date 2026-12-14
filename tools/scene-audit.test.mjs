import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { installAudit } from "./scene-audit.mjs";
import { auditReport } from "./scene-audit-report.mjs";

function harness() {
  class Target extends EventTarget {}
  class GL {
    constructor(canvas) {
      this.canvas = canvas;
    }
    createBuffer() {
      return {};
    }
    createShader(valid) {
      return valid ? {} : null;
    }
    fenceSync() {
      return {};
    }
    deleteBuffer() {}
    deleteShader() {}
    deleteSync() {}
  }
  class Canvas extends Target {
    isConnected = true;
    gl = new GL(this);
    getContext(type) {
      return type === "webgl2" ? this.gl : null;
    }
  }
  const window = new Target();
  const document = new Target();
  let timerId = 0;
  const jobs = new Map();
  window.setTimeout = window.setInterval = (fn, delay, ...args) => {
    const id = ++timerId;
    jobs.set(id, () => fn.apply(window, args));
    return id;
  };
  window.clearTimeout = window.clearInterval = (id) => jobs.delete(Number(id));
  const idleJobs = new Map();
  window.requestIdleCallback = (callback, options) => {
    const id = idleJobs.size + 1;
    idleJobs.set(id, { callback, options });
    return id;
  };
  window.cancelIdleCallback = (id) => idleJobs.delete(id);
  const inject = () =>
    runInNewContext(`(${installAudit.toString()})();`, {
      EventTarget: Target,
      WebGL2RenderingContext: GL,
      HTMLCanvasElement: Canvas,
      window,
      document,
    });
  inject();
  const audit = () => JSON.parse(JSON.stringify(window.sceneAudit()));
  return { window, document, inject, audit, Canvas, jobs, idleJobs };
}

test("WebGL ledger separates native deletes, context loss, restoration and duplicate calls", () => {
  const { audit, Canvas, inject } = harness();
  const a = new Canvas(),
    b = new Canvas();
  const gl = a.getContext("webgl2");
  inject();
  assert.equal(a.getContext("webgl2"), gl);
  assert.equal(b.getContext("webgl"), null);
  assert.equal(gl.createShader(false), null);
  assert.equal(audit().contexts, 1);
  const buffer = gl.createBuffer();
  gl.createShader(true);
  const other = b.getContext("webgl2");
  const sync = other.fenceSync();
  const before = audit();
  gl.deleteBuffer(null);
  other.deleteBuffer(buffer);
  assert.equal(audit().gpuLive, 3);
  gl.deleteBuffer(buffer);
  gl.deleteBuffer(buffer);
  other.deleteSync(sync);
  assert.equal(audit().gpuLive, 1);
  a.dispatchEvent(new Event("webglcontextlost"));
  const after = audit();
  assert.equal(after.contexts, 2);
  assert.equal(after.lost, 1);
  assert.equal(after.gpuLive, 0);
  assert.equal(after.duplicateDeletes, 1);
  assert.equal(after.listeners, 0);
  assert.deepEqual(
    after.details.gpu.map(({ kind, created, deleted, lost, live }) => [
      kind,
      created,
      deleted,
      lost,
      live,
    ]),
    [
      ["Buffer", 1, 1, 0, 0],
      ["Shader", 1, 0, 1, 0],
      ["Sync", 1, 1, 0, 0],
    ],
  );
  assert.equal(before.gpuLive, 3);
  a.dispatchEvent(new Event("webglcontextrestored"));
  assert.equal(audit().lost, 0);
  gl.deleteBuffer(buffer);
  gl.createBuffer();
  assert.equal(audit().gpuLive, 1);
  assert.equal(audit().duplicateDeletes, 1);
});

test("capture identity, duplicate registration, removal and detached target classification", () => {
  const { audit, Canvas, window, document } = harness();
  const target = new Canvas();
  const handler = () => {};
  target.addEventListener("move", handler, { once: true });
  target.addEventListener("move", handler);
  target.addEventListener("move", handler, true);
  document.addEventListener("move", handler);
  window.addEventListener("move", handler);
  assert.equal(audit().attachedListeners, 4);
  target.removeEventListener("move", handler);
  target.isConnected = false;
  assert.equal(audit().attachedListeners, 2);
  assert.equal(audit().detachedListeners, 1);
  target.removeEventListener("move", handler, { capture: true });
  assert.equal(audit().detachedListeners, 0);
  assert.equal(audit().listeners, 2);
});

test("once callbacks can re-register, preserve receiver and accept EventListener objects", () => {
  const { window, audit } = harness();
  let events = 0;
  function first(event) {
    assert.equal(this, window);
    assert.equal(event.type, "hit");
    assert.equal(audit().listeners, 0);
    events++;
    window.addEventListener("hit", first, { once: true });
  }
  window.addEventListener("hit", first, { once: true });
  window.dispatchEvent(new Event("hit"));
  window.dispatchEvent(new Event("hit"));
  window.removeEventListener("hit", first);
  window.dispatchEvent(new Event("hit"));
  const obj = {
    handleEvent() {
      assert.equal(this, obj);
      events++;
    },
  };
  window.addEventListener("hit", obj, { once: true });
  window.dispatchEvent(new Event("hit"));
  window.dispatchEvent(new Event("hit"));
  assert.equal(events, 3);
  assert.equal(audit().listeners, 0);
});

test("aborted signals, explicit removals and re-registration cannot leave a stale listener", () => {
  const { window, audit } = harness();
  const ctrl = new AbortController();
  const options = { once: true, signal: ctrl.signal };
  let count = 0;
  const on = () => count++;
  window.addEventListener("x", on, options);
  window.removeEventListener("x", on);
  window.addEventListener("x", on, options);
  assert.equal(audit().listeners, 1);
  ctrl.abort();
  window.addEventListener("x", on, options);
  assert.equal(audit().listeners, 0);
  window.dispatchEvent(new Event("x"));
  assert.equal(count, 0);
  window.addEventListener("x", on);
  window.dispatchEvent(new Event("x"));
  assert.equal(count, 1);
  assert.equal(audit().listeners, 1);
});

test("timer arguments and receivers survive the probe, including cross cancellation", () => {
  const { window, jobs, audit } = harness();
  const timeout = window.setTimeout(
    function (v) {
      assert.equal(this, window);
      assert.equal(v, 12);
      assert.equal(audit().timeouts, 0);
    },
    10,
    12,
  );
  const interval = window.setInterval(() => {}, 5);
  assert.equal(audit().timeouts, 1);
  assert.equal(audit().intervals, 1);
  jobs.get(timeout)();
  jobs.get(interval)();
  assert.equal(audit().intervals, 1);
  window.clearTimeout(interval);
  window.clearInterval(String(window.setTimeout(() => {}, 30)));
  assert.deepEqual(audit().details.timers, []);
});

function lobbySamples() {
  const { window, Canvas, audit } = harness();
  window.addEventListener("resize", () => {});
  return Array.from({ length: 18 }, (_, i) => {
    if (i)
      for (let j = 0; j < 3; j++) {
        const canvas = new Canvas();
        const gl = canvas.getContext("webgl2");
        const buffer = gl.createBuffer();
        if (j) gl.deleteBuffer(buffer);
        canvas.dispatchEvent(new Event("webglcontextlost"));
      }
    return { file: "sample-" + i, round: i * 2, s: 10, ...audit() };
  });
}

test("the report counts unique handles once and rejects missing or duplicated cases", () => {
  const data = lobbySamples();
  const report = auditReport(data);
  assert.equal(report.status, "met");
  assert.equal(report.cycles.at(-1).cycle, 17);
  assert.deepEqual(report.gpu, {
    created: 51,
    deleted: 34,
    lost: 17,
    live: 0,
    duplicate: 0,
  });
  assert.equal(auditReport(data.slice(0, -1)).status, "incomplete");
  assert.deepEqual(
    auditReport(data.filter((d) => d.round !== 18)).missing,
    [9],
  );
  assert.throws(() => auditReport(data.concat(data.at(-1))), /ordered/);
  const legacy = structuredClone(data);
  delete legacy[3].idleCallbacks;
  delete legacy[3].details.idle;
  assert.equal(auditReport(legacy).status, "review");
  data[5].details.gpu[0].deleted++;
  assert.throws(() => auditReport(data), /Inconsistent GPU/);
});

test("a changed listener source or duplicate delete is detected even with zero final GPU handles", () => {
  const data = lobbySamples();
  data[4].details.listeners[0].source = "other";
  data.at(-1).duplicateDeletes++;
  data.at(-1).details.gpu.at(-1).duplicate++;
  const report = auditReport(data);
  assert.equal(report.status, "review");
  assert.deepEqual(
    report.issues.map((r) => r.cycle),
    [4, 17],
  );
});

test("idle warmup is removed before delivery and cancellation is independent of timers", () => {
  const { window, audit, idleJobs } = harness();
  const timer = window.setTimeout(() => {}, 0);
  const pending = window.requestIdleCallback(() => {});
  assert.equal(timer, pending);
  const deadline = { didTimeout: true };
  const next = window.requestIdleCallback(
    (value) => {
      assert.equal(value, deadline);
      assert.equal(audit().idleCallbacks, 0);
    },
    { timeout: 3000 },
  );
  assert.equal(audit().idleCallbacks, 2);
  window.cancelIdleCallback(pending);
  assert.equal(audit().timeouts, 1);
  assert.deepEqual(
    audit().details.idle.map((row) => row.id),
    [next],
  );
  assert.equal(idleJobs.get(next).options.timeout, 3000);
  idleJobs.get(next).callback(deadline);
  assert.equal(audit().idleCallbacks, 0);
});

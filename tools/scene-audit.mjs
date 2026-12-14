// Preview-only instrumentation. Inject installAudit.toString() before game modules.
// No references outside the function, no access to game objects or input data.
export function installAudit() {
  if (window.sceneAudit) return;
  const events = EventTarget.prototype;
  const add = events.addEventListener;
  const remove = events.removeEventListener;
  const glProto = WebGL2RenderingContext.prototype;
  const owners = new WeakMap();
  const contexts = [];
  function context(gl) {
    if (owners.has(gl)) return owners.get(gl);
    const entry = {
      id: contexts.length + 1,
      lost: false,
      types: new Map(),
      objects: new WeakMap(),
    };
    owners.set(gl, entry);
    contexts.push(entry);
    // Use the original methods so this probe never counts itself.
    add.call(gl.canvas, "webglcontextlost", () => {
      entry.lost = true;
      for (const row of entry.types.values()) {
        row.lost += row.live;
        row.live = 0;
      }
      entry.objects = new WeakMap();
    });
    add.call(gl.canvas, "webglcontextrestored", () => {
      entry.lost = false;
    });
    return entry;
  }
  const get = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (...args) {
    const result = get.apply(this, args);
    if (result && args[0] === "webgl2") context(result);
    return result;
  };
  for (const kind of [
    "Buffer",
    "Framebuffer",
    "Program",
    "Query",
    "Renderbuffer",
    "Sampler",
    "Shader",
    "Sync",
    "Texture",
    "TransformFeedback",
    "VertexArray",
  ]) {
    const createKey = kind === "Sync" ? "fenceSync" : "create" + kind;
    const deleteKey = "delete" + kind;
    const create = glProto[createKey];
    const destroy = glProto[deleteKey];
    if (!create || !destroy) continue;
    glProto[createKey] = function (...args) {
      const handle = create.apply(this, args);
      if (handle) {
        const owner = context(this);
        let row = owner.types.get(kind);
        if (!row) {
          row = {
            context: owner.id,
            kind,
            created: 0,
            deleted: 0,
            lost: 0,
            live: 0,
            duplicate: 0,
          };
          owner.types.set(kind, row);
        }
        owner.objects.set(handle, { row, deleted: false });
        row.created++;
        row.live++;
      }
      return handle;
    };
    glProto[deleteKey] = function (handle) {
      const result = destroy.call(this, handle);
      const item = owners.get(this)?.objects.get(handle);
      if (item && item.row.kind === kind) {
        if (item.deleted) item.row.duplicate++;
        else {
          item.deleted = true;
          item.row.deleted++;
          item.row.live--;
        }
      }
      return result;
    };
  }

  // WeakMap ephemerons keep the native callback identity while the target and
  // listener are alive. The enumerable ledger contains only weak references.
  const byTarget = new WeakMap();
  const active = new Set();
  let nextId = 0;
  const capture = (options) =>
    typeof options === "boolean" ? options : !!options?.capture;
  const key = (type, options) => Number(capture(options)) + ":" + type;
  const source = () =>
    (new Error().stack || "")
      .split("\n")
      .slice(3, 5)
      .map((line) =>
        line
          .trim()
          .replace(/https?:\/\/[^/]+\//g, "")
          .replace(/\?[^ ):]*/g, ""),
      )
      .join(" ← ");
  function trackAbort(ledger, signal) {
    const abort = () => active.delete(ledger);
    add.call(signal, "abort", abort, { once: true });
    ledger.abort = abort;
  }
  function retire(ledger) {
    const signal = ledger.signal?.deref();
    if (signal) remove.call(signal, "abort", ledger.abort);
    active.delete(ledger);
  }
  function onceWrapper(listener, ledger, bucket) {
    return function (event) {
      bucket.delete(listener);
      retire(ledger);
      if (typeof listener === "function") return listener.call(this, event);
      return listener.handleEvent(event);
    };
  }
  events.addEventListener = function (type, listener, options) {
    if (
      !listener ||
      options?.signal?.aborted ||
      (typeof listener !== "function" && typeof listener !== "object")
    )
      return add.call(this, type, listener, options);
    let groups = byTarget.get(this);
    if (!groups) byTarget.set(this, (groups = new Map()));
    const name = key(type, options);
    let bucket = groups.get(name);
    if (!bucket) groups.set(name, (bucket = new WeakMap()));
    const previous = bucket.get(listener);
    if (previous) {
      if (
        !previous.ledger.signal?.deref()?.aborted &&
        active.has(previous.ledger)
      )
        return;
      retire(previous.ledger);
    }
    const ledger = {
      id: ++nextId,
      type: String(type),
      capture: capture(options),
      once: !!options?.once,
      target: new WeakRef(this),
      callback: new WeakRef(listener),
      signal: options?.signal && new WeakRef(options.signal),
      source: source(),
    };
    const callback = ledger.once
      ? onceWrapper(listener, ledger, bucket)
      : listener;
    add.call(this, type, callback, options);
    bucket.set(listener, { ledger, callback });
    active.add(ledger);
    if (options?.signal) trackAbort(ledger, options.signal);
  };
  events.removeEventListener = function (type, listener, options) {
    const bucket = byTarget.get(this)?.get(key(type, options));
    const record = bucket?.get(listener);
    const result = remove.call(
      this,
      type,
      record?.callback ?? listener,
      options,
    );
    if (record) {
      bucket.delete(listener);
      retire(record.ledger);
    }
    return result;
  };

  const timers = new Map();
  for (const method of ["setTimeout", "setInterval"]) {
    const start = window[method].bind(window);
    window[method] = function (callback, delay, ...args) {
      if (typeof callback !== "function")
        return start(callback, delay, ...args);
      const task =
        method === "setInterval"
          ? callback
          : function (...values) {
              timers.delete(id);
              return callback.apply(this, values);
            };
      const id = start(task, delay, ...args);
      timers.set(id, { id, method, source: source() });
      return id;
    };
  }
  for (const method of ["clearTimeout", "clearInterval"]) {
    const stop = window[method].bind(window);
    window[method] = function (id) {
      stop(id);
      timers.delete(Number(id));
    };
  }

  const idle = new Map();
  if (typeof window.requestIdleCallback === "function") {
    const schedule = window.requestIdleCallback.bind(window);
    const cancel = window.cancelIdleCallback.bind(window);
    window.requestIdleCallback = function (callback, options) {
      const id = schedule(function (deadline) {
        idle.delete(id);
        return callback.call(this, deadline);
      }, options);
      idle.set(id, { id, source: source() });
      return id;
    };
    window.cancelIdleCallback = function (id) {
      cancel(id);
      idle.delete(Number(id));
    };
  }

  window.sceneAudit = () => {
    const gpu = contexts.flatMap((owner) =>
      Array.from(owner.types.values(), (row) => ({ ...row })),
    );
    const listeners = [];
    for (const entry of active) {
      const target = entry.target.deref();
      if (
        !target ||
        !entry.callback.deref() ||
        entry.signal?.deref()?.aborted
      ) {
        retire(entry);
        continue;
      }
      const scope =
        target === window || target === document || target.isConnected
          ? "attached"
          : target.isConnected === false
            ? "detached"
            : "other";
      const { id, type, capture, once, source } = entry;
      listeners.push({
        id,
        type,
        capture,
        once,
        source,
        scope,
        target: target.tagName || target.constructor?.name || "EventTarget",
      });
    }
    const tasks = Array.from(timers.values(), (row) => ({ ...row }));
    return {
      contexts: contexts.length,
      lost: contexts.filter((owner) => owner.lost).length,
      gpuLive: gpu.reduce((count, row) => count + row.live, 0),
      duplicateDeletes: gpu.reduce((count, row) => count + row.duplicate, 0),
      listeners: listeners.length,
      attachedListeners: listeners.filter((row) => row.scope === "attached")
        .length,
      detachedListeners: listeners.filter((row) => row.scope === "detached")
        .length,
      otherListeners: listeners.filter((row) => row.scope === "other").length,
      timeouts: tasks.filter((row) => row.method === "setTimeout").length,
      intervals: tasks.filter((row) => row.method === "setInterval").length,
      idleCallbacks: idle.size,
      details: {
        gpu,
        listeners,
        timers: tasks,
        idle: Array.from(idle.values(), (row) => ({ ...row })),
      },
    };
  };
}

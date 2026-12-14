// Serve a saved Phase 1 bundle and the current dist sequentially in one iab.
// Instrumentation is local to this preview; no private game state is read.
import { silent } from "./silent-preview.mjs";
import express from "express";
import { randomUUID } from "node:crypto";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

function probe(record) {
  const panel = document.createElement("output");
  panel.style.cssText =
    "position:fixed;bottom:0;left:0;z-index:99999;color:white;background:#000d;font:12px monospace;pointer-events:none";
  document.body.append(panel);
  let calls = 0,
    triangles = 0,
    contexts = 0,
    losses = 0,
    last = 0,
    start = 0,
    menu = 0,
    begin = 0,
    station;
  let frames = [],
    cpu = [],
    gpu = [],
    draws = [],
    tris = [],
    callsNow = 0,
    trisNow = 0;
  const proto = WebGL2RenderingContext.prototype;
  for (const key of [
    "drawElements",
    "drawArrays",
    "drawElementsInstanced",
    "drawArraysInstanced",
  ]) {
    const draw = proto[key];
    proto[key] = function (...args) {
      calls++;
      callsNow++;
      if (args[0] === this.TRIANGLES) {
        const n =
          (args[key.includes("Elements") ? 1 : 2] *
            (key.endsWith("Instanced") ? args.at(-1) : 1)) /
          3;
        triangles += n;
        trisNow += n;
      }
      return draw.apply(this, args);
    };
  }
  const active = new Map();
  // Weak references distinguish a lost context from a collected canvas.
  const canvases = new Set();
  function survivors() {
    const counts = {};
    for (const ref of canvases) {
      const canvas = ref.deref();
      if (!canvas) {
        canvases.delete(ref);
        continue;
      }
      const key = canvas.getAttribute("aria-label") ?? "unknown";
      counts[key] = (counts[key] || 0) + 1;
    }
    return JSON.stringify(counts);
  }
  const get = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (...args) {
    const gl = get.apply(this, args);
    if (gl && args[0] === "webgl2" && !active.has(gl)) {
      contexts++;
      canvases.add(new WeakRef(this));
      active.set(gl, {
        ext: gl.getExtension("EXT_disjoint_timer_query_webgl2"),
      });
      this.addEventListener(
        "webglcontextlost",
        () => {
          if (active.delete(gl)) losses++;
        },
        { once: true },
      );
    }
    return gl;
  };
  const quantile = (list, p) =>
    last - start >= 70000 && list.length
      ? [...list]
          .sort((a, b) => a - b)
          [Math.ceil(p * list.length) - 1].toFixed(2)
      : "–";
  let label = "",
    refresh = 0,
    saved = false;
  document.addEventListener(
    "click",
    (e) => {
      if (e.target.closest("#practice-begin")) begin = performance.now();
      if (
        e.target.closest(
          "#practice-begin, #practice-restart, [data-switch-role]",
        )
      )
        station = undefined;
    },
    true,
  );
  const raf = window.requestAnimationFrame.bind(window);
  function observe(now) {
    const next = document.querySelector(".battle-station");
    if (!menu && document.querySelector("#practice-entry"))
      menu = performance.now();
    if (next !== station) {
      station = next;
      label = station
        ? [
            station.dataset.role,
            Math.round(menu),
            Math.round(performance.now() - begin),
          ].join(" ")
        : "menu";
      start = last = now;
      frames = [];
      cpu = [];
      gpu = [];
      draws = [];
      tris = [];
      refresh = 0;
      saved = false;
    }
    // Write once after the timed window. No game state or credentials.
    if (record && !saved && frames.length && last - start >= 70000) {
      saved = true;
      void fetch("/measure", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          frames,
          cpu,
          gpu,
          draws,
          tris,
          load: label.split(" ").slice(1).map(Number),
        }),
      }).then((response) => {
        if (!response.ok) console.error("Failed to save frame samples");
      });
    }
    if (now - refresh >= 500 || !refresh) {
      refresh = now;
      panel.textContent = [
        location.port,
        label,
        "s",
        Math.floor((now - start) / 1000),
        "ctx",
        contexts,
        losses,
        "calls",
        calls,
        "tri",
        Math.round(triangles),
        "n",
        frames.length,
        "drawn",
        draws.length,
        "p95",
        quantile(frames, 0.95),
        "p99",
        quantile(frames, 0.99),
        "slow",
        frames.filter((n) => n > 50).length,
        "cpu95",
        quantile(cpu, 0.95),
        "gpu95",
        quantile(gpu, 0.95),
        "draw50",
        quantile(draws, 0.5),
        "tri50",
        quantile(tris, 0.5),
        !station ? survivors() : "",
      ].join(" ");
    }
    raf(observe);
  }
  raf(observe);
  // Only measure the app's persistent frame callback, not the probe itself.
  window.requestAnimationFrame = (callback) =>
    raf((now) => {
      if (!station || !station.isConnected || now === last)
        return callback(now);
      const elapsed = now - start;
      const recording = elapsed >= 10000 && last - start < 70000;
      const measured = [];
      if (recording)
        for (const [gl, q] of active) {
          if (!q.ext || gl.isContextLost()) continue;
          if (
            q.query &&
            gl.getQueryParameter(q.query, gl.QUERY_RESULT_AVAILABLE)
          ) {
            if (!gl.getParameter(q.ext.GPU_DISJOINT_EXT) && q.valid)
              gpu.push(gl.getQueryParameter(q.query, gl.QUERY_RESULT) / 1e6);
            gl.deleteQuery(q.query);
            q.query = null;
          }
          if (!q.query && gl.canvas.isConnected) {
            q.query = gl.createQuery();
            gl.beginQuery(q.ext.TIME_ELAPSED_EXT, q.query);
            measured.push([gl, q]);
          }
        }
      callsNow = trisNow = 0;
      const before = performance.now();
      try {
        return callback(now);
      } finally {
        const cost = performance.now() - before;
        for (const [gl, q] of measured) {
          gl.endQuery(q.ext.TIME_ELAPSED_EXT);
          q.valid = !!callsNow;
        }
        if (recording) {
          frames.push(now - last);
          cpu.push(cost);
          if (callsNow) {
            draws.push(callsNow);
            tris.push(trisNow);
          }
        }
        last = now;
      }
    });
}

const base = process.argv[2];
if (!base) throw new Error("Supply the path to a saved Phase 1 dist");
const evidence = process.argv[3];
if (evidence) mkdirSync(evidence);
for (const [i, root] of [base, "dist"].entries()) {
  const app = express(),
    port = 4291 + i;
  if (evidence)
    app.post("/measure", express.json({ limit: "2mb" }), (req, res) => {
      if (req.headers.origin !== `http://127.0.0.1:${port}`)
        return res.sendStatus(403);
      const data = {};
      for (const key of ["frames", "cpu", "gpu", "draws", "tris", "load"]) {
        const values = req.body?.[key];
        if (!Array.isArray(values) || !values.every(Number.isFinite))
          return res.sendStatus(400);
        data[key] = values;
      }
      writeFileSync(
        resolve(evidence, `${Date.now()}-${port}-${randomUUID()}.json`),
        JSON.stringify(data),
        { flag: "wx" },
      );
      res.sendStatus(201);
    });
  app.get("/", (_, res) =>
    res.type("html").send(
      readFileSync(resolve(root, "index.html"), "utf8")
        .replace(
          "<head>",
          "<head><script>(" + silent.toString() + ")()</script>",
        )
        .replace(
          "</body>",
          "<script>(" +
            probe.toString() +
            ")(" +
            Boolean(evidence) +
            ")</script></body>",
        ),
    ),
  );
  app.use(express.static(root));
  app.use(express.static("public"));
  app.listen(port, "127.0.0.1", () =>
    console.log("http://127.0.0.1:" + port + "/"),
  );
}

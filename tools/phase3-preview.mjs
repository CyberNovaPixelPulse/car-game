import { silent } from "./silent-preview.mjs";
// Local, single-tab QA. Each page uses a separate probe, never shipped with the game.
import express from "express";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
const [baseline, dir, candidate = "dist"] = process.argv.slice(2);
if (!baseline || !dir)
  throw Error("Supply baseline dist and a fresh evidence directory");
mkdirSync(dir);
function observe(mode) {
  const status = document.createElement("output");
  status.style.cssText =
    "position:fixed;bottom:0;left:0;background:black;color:white;pointer-events:none;z-index:99999";
  document.body.append(status);
  const raf = requestAnimationFrame.bind(window);
  let start,
    station,
    previous,
    submitted = false,
    rows = [],
    ops = [],
    round = 0,
    done = false;
  const report = async (data) => {
    const res = await fetch("/evidence/" + mode, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    if (!res.ok) throw Error("report rejected");
    done = true;
  };
  let measuring = false,
    reports = 0;
  if (mode === "trace") {
    const proto = WebGL2RenderingContext.prototype;
    const programs = new WeakMap();
    let count = 0;
    for (const key of [
      "createProgram",
      "linkProgram",
      "getProgramParameter",
      "getUniformLocation",
      "getActiveUniform",
      "getAttribLocation",
      "getActiveAttrib",
      "shaderSource",
      "compileShader",
      "texImage2D",
      "texSubImage2D",
      "bufferData",
      "drawElements",
      "drawArrays",
      "drawElementsInstanced",
      "drawArraysInstanced",
      "useProgram",
      "getShaderInfoLog",
      "getProgramInfoLog",
      "finish",
      "readPixels",
    ]) {
      const orig = proto[key];
      proto[key] = function (...args) {
        if (!measuring) return orig.apply(this, args);
        const t = performance.now(),
          result = orig.apply(this, args),
          cost = performance.now() - t;
        if (key === "createProgram") programs.set(result, ++count);
        if (
          cost >= 1 ||
          [
            "createProgram",
            "linkProgram",
            "compileShader",
            "shaderSource",
          ].includes(key)
        )
          ops.push([
            key,
            +cost.toFixed(2),
            programs.get(args[0]) || programs.get(result) || 0,
            key === "shaderSource"
              ? args[1].match(/^\s*#define .*/gm)
              : undefined,
          ]);
        return result;
      };
    }
  }
  const tick = (now) => {
    const active = document.querySelector(".battle-station");
    if (active !== station) {
      station = active;
      start = now;
      previous = now;
      submitted = done = false;
    }
    const s = Math.floor((now - start) / 1000),
      role = active?.dataset.role || "menu";
    if (
      mode === "audit" &&
      !active &&
      s >= 10 &&
      !submitted &&
      document.querySelector("#practice-entry")
    ) {
      round = reports++;
      submitted = true;
      void report({ round, s, ...window.sceneAudit() });
    }
    if (mode === "trace" && active && s >= 33 && !submitted) {
      submitted = true;
      void report({ role, rows });
    }
    const label = [mode, role, s, round, done ? "saved" : "running"].join(" ");
    if (status.textContent !== label) status.textContent = label;
    raf(tick);
  };
  raf(tick);
  if (mode === "trace")
    window.requestAnimationFrame = (cb) =>
      raf((now) => {
        if (!station || submitted || now === previous) return cb(now);
        ops = [];
        measuring = now - start > 21000 && now - start < 31000;
        const t = performance.now();
        try {
          return cb(now);
        } finally {
          const cpu = performance.now() - t;
          measuring = false;
          rows.push({ ms: now - start, dt: now - previous, cpu, ops });
          previous = now;
        }
      });
}
for (const [i, base] of [baseline, candidate].entries()) {
  const app = express(),
    port = 4301 + i;
  app.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  app.get(["/", "/index.html"], async (req, res) => {
    const mode = req.query.mode || "trace";
    if (!["trace", "audit", "fixed"].includes(mode)) return res.sendStatus(404);
    const hooks = [];
    if (mode === "audit")
      hooks.push((await import("./scene-audit.mjs")).installAudit);
    let code = hooks.map((fn) => "(" + fn.toString() + ")();").join("");
    if (mode === "fixed")
      code += await (await import("./fixed-capture.mjs")).setup(req.query.map);
    else code += "(" + observe.toString() + ")(" + JSON.stringify(mode) + ");";
    let html = readFileSync(resolve(base, "index.html"), "utf8");
    if (mode === "fixed")
      html = html.replace('src="/assets/index-', 'src="/fixed/assets/index-');
    res
      .type("html")
      .send(
        html
          .replace(
            "<head>",
            "<head><script>(" + silent.toString() + ")();" + "</script>",
          )
          .replace("</body>", "<script>" + code + "</script></body>"),
      );
  });
  app.get(
    /^\/fixed\/assets\/(index|tank-scene)-[A-Za-z0-9_-]{8}\.js$/,
    async (req, res) => {
      const js = readFileSync(resolve(base, req.path.slice(7)), "utf8");
      const transform =
        req.params[0] === "index"
          ? (await import("./fixed-capture.mjs")).patchClock
          : (await import("./fixed-views.mjs")).patchFixedViews;
      res.type("js").send(transform(js));
    },
  );
  app.use("/fixed/assets", express.static(resolve(base, "assets")));
  app.post(
    "/image",
    express.raw({ type: "image/png", limit: "16mb" }),
    (req, res) => {
      if (
        req.headers.origin !== "http://127.0.0.1:" + port ||
        !Buffer.isBuffer(req.body) ||
        req.body.toString("hex", 0, 8) !== "89504e470d0a1a0a"
      )
        return res.sendStatus(400);
      const file = port + "-" + randomUUID() + ".png";
      writeFileSync(resolve(dir, file), req.body, { flag: "wx" });
      res.type("text").send(file);
    },
  );
  app.post("/evidence/:mode", express.json({ limit: "4mb" }), (req, res) => {
    const mode = req.params.mode;
    if (
      req.headers.origin !== "http://127.0.0.1:" + port ||
      !["audit", "trace", "fixed"].includes(mode)
    )
      return res.sendStatus(403);
    writeFileSync(
      resolve(dir, [mode, port, Date.now(), randomUUID()].join("-") + ".json"),
      JSON.stringify(req.body),
      { flag: "wx" },
    );
    res.sendStatus(201);
  });
  app.get("/review/", (_, res) => res.sendFile(resolve(dir, "index.html")));
  app.get(/^\/review\/(430[12]-[a-f0-9-]{36}\.png)$/, (req, res) =>
    res.sendFile(resolve(dir, req.params[0])),
  );
  app.use(express.static(base, { index: false }));
  app.use(express.static("public", { index: false }));
  app.listen(port, "127.0.0.1", () =>
    console.log("http://127.0.0.1:" + port + "/"),
  );
}

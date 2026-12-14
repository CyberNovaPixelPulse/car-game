// QA-only fixed clock for single-player comparisons, isolated from timings.
import { viewPlan, installFixedViews } from "./fixed-views.mjs";
export function patchClock(js) {
  const replace = (pattern, text) => {
    if ([...js.matchAll(pattern)].length !== 1)
      throw Error("Unexpected practice entry: " + pattern);
    js = js.replace(pattern, text);
  };
  replace(
    /\.startPractice\(crypto\.getRandomValues\(new Uint32Array\(1\)\)\[0\],/g,
    ".startPractice(1000,",
  );
  replace(
    /=\(\)=>performance.now\(\)\)\{this.session=/g,
    "=()=>window.qaFrame*1000/60){this.session=",
  );
  replace(
    /(\w+\.setViewAspect\(\w+\.exteriorAspect\),\w+\.frame\(\w+\))/g,
    "window.qaBegin(),$1,window.qaEnd()",
  );
  return js;
}
function capture(map, plan) {
  const panel = document.createElement("output");
  panel.style.cssText =
    "position:fixed;bottom:0;left:0;background:black;color:white;pointer-events:none;z-index:99999";
  document.body.append(panel);
  const get = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, opts) {
    return get.call(
      this,
      type,
      type === "webgl2" ? { ...opts, preserveDrawingBuffer: true } : opts,
    );
  };
  let seed = 1000;
  Math.random = () =>
    (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
  window.qaFrame = 0;
  let role,
    station,
    finished = false,
    targets = [],
    pending = [];
  window.qaBegin = () => {
    if (finished) return;
    station = document.querySelector(".battle-station");
    if (!station) return;
    role = station.dataset.role;
    if (!targets.length) {
      targets =
        role === "gunner"
          ? plan
          : [
              {
                frame: 120,
                label: role === "driver" ? "駕駛內裝" : "裝填手內裝",
              },
            ];
    }
    if (document.querySelector("#station-quality")?.value === "high")
      window.qaFrame++;
    // Preloading and new materials consume Three UUID randomness. Anchor
    // each simulation frame independently so these cannot shift later FX.
    seed = (1000 + Math.imul(window.qaFrame, 2654435761)) >>> 0;
    panel.textContent = [
      "fixed",
      role,
      window.qaFrame,
      pending.length,
      "running",
    ].join(" ");
  };
  async function save(canvas, shot) {
    const blob = await new Promise((ok) => canvas.toBlob(ok, "image/png"));
    if (!blob) throw Error("missing PNG");
    const res = await fetch("/image", { method: "POST", body: blob });
    if (!res.ok) throw Error("upload failed");
    return { ...shot, file: await res.text() };
  }
  window.qaEnd = () => {
    if (!station || finished || !window.qaFrame) return;
    const target = targets[0];
    if (target?.frame !== window.qaFrame) return;
    const canvas = station.querySelector("canvas");
    const view =
      role === "gunner"
        ? window.qaView
        : {
            frame: window.qaFrame,
            time: window.qaFrame / 60,
            width: canvas.width,
            height: canvas.height,
            quality: document.querySelector("#station-quality").value,
          };
    pending.push(save(canvas, { ...targets.shift(), view }));
    if (!targets.length) {
      finished = true;
      Promise.all(pending)
        .then(async (shots) => {
          const res = await fetch("/evidence/fixed", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ map, role, shots }),
          });
          if (!res.ok) throw Error("manifest failed");
          panel.textContent = [
            "fixed",
            role,
            window.qaFrame,
            shots.length,
            "saved",
          ].join(" ");
        })
        .catch((e) => (panel.textContent = "fixed error " + e));
    }
  };
}
export function setup(map) {
  const plan = viewPlan(map);
  if (map === "hill")
    for (let frame = 1680; frame <= 1760; frame += 4)
      plan.push({ frame, label: "高地特效 " + frame });
  return (
    "(" +
    installFixedViews.toString() +
    ")(" +
    JSON.stringify(map) +
    ");(" +
    capture.toString() +
    ")(" +
    JSON.stringify(map) +
    "," +
    JSON.stringify(plan) +
    ");"
  );
}

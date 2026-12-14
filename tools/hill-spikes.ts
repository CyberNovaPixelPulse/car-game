// Offline diagnostics for phase2-preview.mjs. This does not replace the
// paired >50 ms and percentile gates, or attribute stalls to a specific device.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

function series(value: unknown, name: string): number[] {
  if (
    !Array.isArray(value) ||
    !value.every((v) => Number.isFinite(v) && v >= 0)
  )
    throw new Error(`Invalid ${name} samples`);
  return value;
}

function percentile(values: number[], p: number) {
  return values.length
    ? [...values].sort((a, b) => a - b)[Math.ceil(values.length * p) - 1]
    : null;
}

// phase3-preview records time from station mount. The WebGL wrappers
// only run from 21 to 31 s and omit fast log calls. Report the sum of
// observed waits, not time supposedly spent compiling on the GPU.
export function analyzePrograms(input: unknown) {
  if (!Array.isArray(input) || !input.length)
    throw new Error("Missing program samples");
  let previous = -1;
  const rows = input.map((row) => {
    if (
      !row ||
      !Number.isFinite(row.ms) ||
      row.ms < 0 ||
      row.ms <= previous ||
      !Number.isFinite(row.cpu) ||
      row.cpu < 0 ||
      !Array.isArray(row.ops)
    )
      throw new Error("Invalid callback sample");
    previous = row.ms;
    let links = 0,
      logMs = 0;
    for (const op of row.ops) {
      if (
        !Array.isArray(op) ||
        typeof op[0] !== "string" ||
        !Number.isFinite(op[1]) ||
        op[1] < 0
      )
        throw new Error("Invalid WebGL operation");
      if (op[0] === "linkProgram") links++;
      if (op[0] === "getProgramInfoLog" || op[0] === "getShaderInfoLog")
        logMs += op[1];
    }
    return { atMs: Number(row.ms), callbackMs: Number(row.cpu), links, logMs };
  });
  const sum = (startMs: number, endMs: number) => {
    const subset = rows.filter((r) => r.atMs >= startMs && r.atMs < endMs);
    if (rows[0].atMs > startMs || previous < endMs || !subset.length)
      throw new Error("Incomplete program window");
    return {
      startMs,
      endMs,
      peak: subset.reduce((a, b) => (a.callbackMs >= b.callbackMs ? a : b)),
      links: subset.reduce((n, r) => n + r.links, 0),
      logMs: subset.reduce((n, r) => n + r.logMs, 0),
    };
  };
  return {
    measured: sum(21000, 31000),
    windows: [sum(25000, 26000), sum(28000, 29000)],
  };
}

export function analyzeTrace(trace: unknown) {
  if (!trace || typeof trace !== "object") throw new Error("Invalid trace");
  const data = trace as Record<string, unknown>;
  const frames = series(data.frames, "frames");
  const cpu = series(data.cpu, "cpu");
  const gpu = series(data.gpu, "gpu");
  const draws = series(data.draws, "draws");
  const tris = series(data.tris, "tris");
  if (!frames.length || frames.some((v) => !v) || frames.length !== cpu.length)
    throw new Error("Expected a positive frame interval per callback");
  if (draws.length !== tris.length || draws.length > frames.length)
    throw new Error("Inconsistent draw and triangle samples");

  // Sparse draw arrays omit callbacks without submissions. GPU queries
  // return asynchronously and carry no frame ID, so only compare aggregates.
  const aligned = draws.length === frames.length;
  let elapsed = 0;
  const times = frames.map((dt) => (elapsed += dt));
  const describe = (i: number) => ({
    index: i,
    atMs: times[i],
    callbackMs: cpu[i],
    nextIntervalMs: frames[i + 1] ?? null,
    draws: aligned ? draws[i] : null,
    triangles: aligned ? tris[i] : null,
    drawChange: aligned && i ? draws[i] - draws[i - 1] : null,
    triangleChange: aligned && i ? tris[i] - tris[i - 1] : null,
  });
  // Recorded interval i ends at callback i, not when its work finishes.
  const longFrames = frames.flatMap((intervalMs, i) =>
    intervalMs > 50
      ? [{ index: i, intervalMs, previous: i ? describe(i - 1) : null }]
      : [],
  );
  // Predeclare fixed diagnostic windows from the original Hill runs.
  // Always return the local maxima, even when an optimization removes a spike.
  const peaks = [15000, 18000].map((startMs) => {
    const end = startMs + 1000;
    const i = times.reduce(
      (best, t, i) =>
        t >= startMs && t < end && (best < 0 || cpu[i] > cpu[best]) ? i : best,
      -1,
    );
    return { startMs, peak: elapsed >= end && i >= 0 ? describe(i) : null };
  });
  return {
    samples: frames.length,
    durationMs: elapsed,
    p95Ms: percentile(frames, 0.95),
    p99Ms: percentile(frames, 0.99),
    gpuSamples: gpu.length,
    gpuP95Ms: percentile(gpu, 0.95),
    alignedDraws: aligned,
    over50: longFrames.length,
    over50To51: longFrames.filter((f) => f.intervalMs <= 51).length,
    peaks,
    longFrames,
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const files = process.argv.slice(2);
  if (!files.length) throw new Error("Supply one or more frame JSON files");
  console.log(
    JSON.stringify(
      files.map((file) => {
        const data = JSON.parse(readFileSync(file, "utf8"));
        return {
          file,
          ...(data?.rows ? analyzePrograms(data.rows) : analyzeTrace(data)),
        };
      }),
      null,
      2,
    ),
  );
}

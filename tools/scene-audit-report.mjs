// Interpret one uninterrupted driver -> loader -> lobby run from phase3-preview.
// During a switch the station may briefly unmount, so round alone is not a cycle.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const fields = ["created", "deleted", "lost", "live", "duplicate"];
const number = (x) => Number.isSafeInteger(x) && x >= 0;
function totals(rows) {
  const sum = Object.fromEntries(fields.map((key) => [key, 0]));
  for (const row of rows) for (const key of fields) sum[key] += row[key];
  return sum;
}
function signature({ scope, target, type, capture, once, source }) {
  return JSON.stringify([scope, target, type, capture, once, source]);
}

export function auditReport(samples) {
  const cycles = [],
    issues = [];
  let prior = -1,
    round = -1,
    baseline;
  const gpu = new Map();
  for (const sample of samples) {
    const { file, contexts, lost, gpuLive, duplicateDeletes, details, s } =
      sample;
    if (
      !number(contexts) ||
      contexts % 3 !== 0 ||
      contexts <= prior ||
      !number(sample.round) ||
      sample.round <= round ||
      !number(s) ||
      s < 10
    )
      throw Error(
        "Expected ordered 10s samples with three new contexts per cycle: " +
          file,
      );
    const cycle = contexts / 3;
    const { listeners, timers } = details;
    if (!number(sample.idleCallbacks) || !Array.isArray(details.idle))
      issues.push({ cycle, reason: "missing idle callback coverage" });
    const rows = new Map();
    for (const row of details.gpu) {
      const id = row.context + ":" + row.kind;
      if (
        !number(row.context) ||
        row.context < 1 ||
        row.context > contexts ||
        !row.kind ||
        rows.has(id) ||
        !fields.every((key) => number(row[key])) ||
        row.created < 1 ||
        row.created !== row.deleted + row.lost + row.live
      )
        throw Error("Inconsistent GPU ledger: " + file + " " + id);
      rows.set(id, row);
    }
    if (new Set(details.gpu.map((r) => r.context)).size !== contexts)
      throw Error("Missing context data: " + file);
    for (const [id, row] of gpu) {
      if (fields.some((k) => row[k] !== rows.get(id)?.[k]))
        issues.push({ cycle, reason: "changed prior context", id });
    }
    for (const [id, row] of rows) gpu.set(id, row);
    const current = totals(rows.values());
    if (
      gpuLive !== current.live ||
      duplicateDeletes !== current.duplicate ||
      listeners.length !== sample.listeners ||
      new Set(listeners.map((r) => r.id)).size !== listeners.length ||
      ["attached", "detached", "other"].some(
        (scope) =>
          sample[scope + "Listeners"] !==
          listeners.filter((r) => r.scope === scope).length,
      ) ||
      (Array.isArray(details.idle) &&
        details.idle.length !== sample.idleCallbacks) ||
      timers.length !== sample.timeouts + sample.intervals
    )
      throw Error("Headline and detail counts disagree: " + file);
    if (
      contexts !== lost ||
      gpuLive ||
      duplicateDeletes ||
      timers.length ||
      sample.idleCallbacks
    )
      issues.push({
        cycle,
        reason: "context, handle, timer or duplicate delete",
        timers,
        idle: details.idle,
      });
    if (cycle === 3) {
      if (!listeners.length) throw Error("No baseline listeners");
      baseline = listeners;
    }
    if (baseline) {
      const groups = listeners.map(signature).sort();
      if (
        JSON.stringify(groups) !==
        JSON.stringify(baseline.map(signature).sort())
      )
        issues.push({ cycle, reason: "listener groups changed", listeners });
    }
    cycles.push({
      cycle,
      file,
      round: sample.round,
      s,
      contexts,
      lost,
      gpuLive,
      duplicateDeletes,
      timeouts: sample.timeouts,
      intervals: sample.intervals,
      idleCallbacks: sample.idleCallbacks,
      listenerIds: listeners.map((r) => r.id),
      attached: sample.attachedListeners,
      detached: sample.detachedListeners,
      other: sample.otherListeners,
      newHandles: totals(details.gpu.filter((row) => row.context > prior)),
    });
    prior = contexts;
    round = sample.round;
  }
  const missing = Array.from({ length: 15 }, (_, i) => i + 3).filter(
    (n) => !cycles.some((x) => x.cycle === n),
  );
  const byKind = {};
  for (const kind of new Set(Array.from(gpu.values(), (row) => row.kind)))
    byKind[kind] = totals(
      Array.from(gpu.values()).filter((row) => row.kind === kind),
    );
  return {
    status: issues.length ? "review" : missing.length ? "incomplete" : "met",
    missing,
    issues,
    gpu: totals(gpu.values()),
    byKind,
    baseline,
    cycles,
  };
}

if (import.meta.main) {
  const [dir, port = "4302"] = process.argv.slice(2);
  if (!dir) throw Error("Supply a phase3-preview run directory");
  const rows = readdirSync(dir)
    .filter(
      (name) =>
        name.startsWith("audit-" + port + "-") && name.endsWith(".json"),
    )
    .sort()
    .map((file) => ({
      ...JSON.parse(readFileSync(join(dir, file), "utf8")),
      file,
    }));
  const report = auditReport(rows);
  console.log(JSON.stringify(report, null, 2));
  process.exitCode =
    report.status === "met" ? 0 : report.status === "incomplete" ? 2 : 1;
}

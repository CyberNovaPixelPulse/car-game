import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { CREW_ROLES as roles, type CrewRole } from "../web/crew";

const profiles = ["normal", "loss", "limited"] as const;
const versions = ["baseline", "candidate"] as const;
type Profile = (typeof profiles)[number];

const missing = null as number | null;
function sample(role: CrewRole, profile: Profile) {
  return {
    role,
    device: "",
    verifiedWebRTC: false,
    rttMs: missing,
    jitterMs: missing,
    observedLossPct: missing,
    transferredBytes: missing,
    lastSequence: missing,
    feedbackMs: [] as number[],
    movementGapsMs: [] as number[],
    queueBytes: [] as number[],
    maxSnapshotBytes: missing,
    actionErrors: missing,
    stuckKeys: missing,
    ...(profile === "loss" && {
      addedRttMs: missing,
      configuredLossPct: missing,
    }),
    ...(profile === "limited" && {
      baselineBps: missing,
      capBps: missing,
      limitedSeconds: missing,
      queueAt2sBytes: missing,
    }),
  };
}

export function crewTemplate() {
  const runs = [];
  for (const host of roles)
    for (const profile of profiles)
      for (let pair = 1; pair <= 5; pair++)
        for (const version of versions)
          runs.push({
            host,
            profile,
            pair,
            version,
            trace: "",
            receivers: roles
              .filter((role) => role !== host)
              .map((role) => sample(role, profile)),
          });
  return {
    physicalIabKeyboard: false,
    localMonotonicClock: false,
    devices: { driver: "", gunner: "", loader: "" },
    baseline: "",
    candidate: "",
    runs,
  };
}

type Sample = ReturnType<typeof sample>;
type Reading = Sample & { maxSnapshotBytes: number };
const text = (v: unknown): v is string => typeof v === "string" && !!v.trim();
const valid = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= 0;
const series = (v: unknown): v is number[] =>
  Array.isArray(v) && v.length > 0 && v.every(valid);
const positive = (v: unknown) => Number.isSafeInteger(v) && Number(v) > 0;
function complete(s: Sample, profile: Profile): s is Reading {
  return (
    s.verifiedWebRTC === true &&
    valid(s.rttMs) &&
    valid(s.jitterMs) &&
    valid(s.observedLossPct) &&
    s.observedLossPct <= 100 &&
    positive(s.transferredBytes) &&
    positive(s.lastSequence) &&
    positive(s.maxSnapshotBytes) &&
    series(s.feedbackMs) &&
    series(s.queueBytes) &&
    series(s.movementGapsMs) &&
    valid(s.actionErrors) &&
    valid(s.stuckKeys) &&
    (profile !== "loss" ||
      (s.addedRttMs === 100 && s.configuredLossPct === 1)) &&
    (profile !== "limited" ||
      (valid(s.baselineBps) &&
        s.baselineBps > 0 &&
        s.capBps === s.baselineBps / 2 &&
        s.limitedSeconds === 10 &&
        valid(s.queueAt2sBytes)))
  );
}
function p95(samples: number[]) {
  return samples.sort((a, b) => a - b)[Math.ceil(samples.length * 0.95) - 1];
}

function median(values: number[]) {
  return [...values].sort((a, b) => a - b)[2]; // Exactly five matched runs.
}

function paired(
  before: number[],
  after: number[],
  meets: (base: number, candidate: number) => boolean,
) {
  const passed = before.map((base, i) => meets(base, after[i]));
  const baselineMedian = median(before),
    candidateMedian = median(after);
  return {
    before,
    after,
    passed,
    baselineMedian,
    candidateMedian,
    met:
      passed.filter(Boolean).length >= 4 &&
      meets(baselineMedian, candidateMedian),
  };
}

export function checkCrewEvidence(data: unknown) {
  const sheet = data as ReturnType<typeof crewTemplate>;
  const pending: string[] = [],
    failed: string[] = [];
  const results = [];
  const devices = roles.map((role) =>
    text(sheet?.devices?.[role])
      ? sheet.devices[role].trim().toLowerCase()
      : "",
  );
  if (
    sheet?.physicalIabKeyboard !== true ||
    sheet.localMonotonicClock !== true ||
    !devices.every(text) ||
    new Set(devices).size !== 3
  )
    pending.push("three physical iab devices, keyboards and local clocks");
  if (
    !text(sheet?.baseline) ||
    !text(sheet?.candidate) ||
    sheet.baseline.trim() === sheet.candidate.trim()
  )
    pending.push("distinct builds");
  const runs = Array.isArray(sheet?.runs) ? sheet.runs : [];
  const traces = new Set<string>();
  if (runs.length !== 90) pending.push("90 runs");
  for (const run of runs) {
    if (
      !text(run?.trace) ||
      traces.has(run.trace.trim()) ||
      !Array.isArray(run.receivers) ||
      run.receivers.length !== 2
    ) {
      pending.push("unique run traces and two receivers per run");
      break;
    }
    traces.add(run.trace.trim());
  }
  for (const host of roles)
    for (const remote of roles) {
      if (host === remote) continue;
      let normalQueue: { pooled: number; runs: number[] } | undefined;
      for (const profile of profiles) {
        const key = [host, remote, profile].join("/");
        const groups = versions.map((version) => {
          const group = runs.filter(
            (r) =>
              r?.host === host &&
              r.profile === profile &&
              r.version === version,
          );
          if (group.length !== 5) return;
          const samples: Reading[] = [];
          for (let pair = 1; pair <= 5; pair++) {
            const receivers = group.find((r) => r.pair === pair)?.receivers;
            const s =
              Array.isArray(receivers) &&
              receivers.find((s) => s?.role === remote);
            if (
              !s ||
              !text(s.device) ||
              s.device !== sheet.devices?.[remote] ||
              !complete(s, profile)
            )
              return;
            samples.push(s);
          }
          const inputs = samples.flatMap((s) => s.feedbackMs);
          if (inputs.length < 100) return;
          return {
            inputs: inputs.length,
            p95Ms: p95(inputs),
            stalls: samples
              .flatMap((s) => s.movementGapsMs)
              .filter((ms) => ms > 150).length,
            queueP95: p95(samples.flatMap((s) => s.queueBytes)),
            errors: samples.some((s) => s.actionErrors || s.stuckKeys),
            samples,
          };
        });
        const [before, after] = groups;
        if (!before || !after) {
          pending.push(key);
          continue;
        }
        if (profile === "normal")
          normalQueue = {
            pooled: after.queueP95,
            runs: after.samples.map((s) => p95([...s.queueBytes])),
          };
        if (profile === "limited" && normalQueue) {
          const { pooled, runs } = normalQueue;
          if (
            after.samples.some(
              (s, i) =>
                s.queueAt2sBytes! >
                Math.min(pooled, runs[i]) + s.maxSnapshotBytes,
            )
          )
            failed.push(key + " queue");
        }
        const latencies = (samples: Reading[]) =>
          samples.map((s) => p95([...s.feedbackMs]));
        const counts = (samples: Reading[]) =>
          samples.map((s) => s.movementGapsMs.filter((ms) => ms > 150).length);
        const p95Ms = paired(
          latencies(before.samples),
          latencies(after.samples),
          (a, b) => b <= a + 50,
        );
        const factor = profile === "normal" ? 1 : 0.8;
        const stalls = paired(
          counts(before.samples),
          counts(after.samples),
          (a, b) => b <= a * factor,
        );
        if (before.errors || after.errors) failed.push(key + " controls");
        if (!p95Ms.met || after.p95Ms > before.p95Ms + 50)
          failed.push(key + " P95");
        if (
          !stalls.met ||
          after.stalls > before.stalls * factor ||
          stalls.before.some((n, i) => n === 0 && stalls.after[i] > 0)
        )
          failed.push(key + " stalls");
        const metrics = [before, after].map((g) => ({
          inputs: g.inputs,
          p95Ms: g.p95Ms,
          stalls: g.stalls,
          queueP95: g.queueP95,
        }));
        results.push({
          host,
          remote,
          profile,
          paired: { p95Ms, stalls },
          baseline: metrics[0],
          candidate: metrics[1],
        });
      }
    }
  return {
    status: failed.length ? "failed" : pending.length ? "pending" : "met",
    pending,
    failed,
    results,
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const file = process.argv[2];
  if (file === "--template")
    console.log(JSON.stringify(crewTemplate(), null, 2));
  else
    try {
      const report = checkCrewEvidence(
        file ? JSON.parse(readFileSync(file, "utf8")) : missing,
      );
      console.log(JSON.stringify(report, null, 2));
      process.exitCode =
        report.status === "met" ? 0 : report.status === "pending" ? 2 : 1;
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    }
}

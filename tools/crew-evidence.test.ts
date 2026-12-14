import assert from "node:assert/strict";
import { test } from "node:test";
import { crewTemplate, checkCrewEvidence } from "./crew-evidence";

// Synthetic arithmetic fixtures only. Never write them as run evidence.
function fixture() {
  const sheet = crewTemplate();
  sheet.devices = { driver: "A", gunner: "B", loader: "C" };
  sheet.baseline = "old";
  sheet.candidate = "new";
  sheet.physicalIabKeyboard = sheet.localMonotonicClock = true;
  for (const [index, run] of sheet.runs.entries()) {
    run.trace = String(index);
    const candidate = run.version === "candidate";
    for (const s of run.receivers) {
      Object.assign(s, {
        device: sheet.devices[s.role],
        verifiedWebRTC: true,
        rttMs: 60,
        jitterMs: 1,
        observedLossPct: 0,
        transferredBytes: 40000,
        lastSequence: 50,
        feedbackMs: Array(20).fill(candidate ? 80 : 30),
        movementGapsMs:
          run.profile !== "normal" && run.pair === 4
            ? Array(candidate ? 4 : 5).fill(151)
            : [150],
        queueBytes: [100],
        maxSnapshotBytes: 2000,
        actionErrors: 0,
        stuckKeys: 0,
        addedRttMs: 100,
        configuredLossPct: 1,
        baselineBps: 50000,
        capBps: 25000,
        limitedSeconds: 10,
        queueAt2sBytes: 2100,
      });
    }
  }
  return sheet;
}

test("three host rotations and two independent receivers meet exact inclusive limits", () => {
  const report = checkCrewEvidence(fixture());
  assert.equal(report.status, "met");
  assert.equal(report.results.length, 18);
  assert.equal(report.results[1].candidate.stalls, 4);
  assert.equal(report.results[1].baseline.stalls, 5);
});

test("blank, simulated, duplicated or incomplete measurements remain pending", () => {
  for (const data of [null, {}, crewTemplate()])
    assert.equal(checkCrewEvidence(data).status, "pending");
  for (const mutate of [
    (s) => (s.physicalIabKeyboard = false),
    (s) => (s.localMonotonicClock = false),
    (s) => (s.devices.driver = "b"),
    (s) => s.runs.pop(),
    (s) => (s.runs[0].trace = s.runs[1].trace),
    (s) => (s.runs[0].pair = 2),
    (s) => (s.runs[0].receivers[0].role = "loader"),
    (s) => (s.runs[0].receivers[0].device = "A"),
    (s) => s.runs[0].receivers[0].feedbackMs.pop(),
    (s) => (s.runs[0].receivers[0].movementGapsMs = []),
    (s) => (s.runs[0].receivers[0].verifiedWebRTC = false),
    (s) => (s.runs[10].receivers[0].addedRttMs = 99),
    (s) => (s.runs[20].receivers[0].capBps = 24999),
    (s) => (s.runs[20].receivers[0].queueAt2sBytes = null),
  ] satisfies ((s: ReturnType<typeof fixture>) => unknown)[]) {
    const sheet = fixture();
    mutate(sheet);
    assert.equal(checkCrewEvidence(sheet).status, "pending", String(mutate));
  }
});

test("a single remote can independently fail P95, movement, reliable controls and recovery", () => {
  const sheet = fixture();
  const receiver = sheet.runs[1].receivers[0];
  receiver.feedbackMs.fill(81, 0, 5);
  assert.equal(checkCrewEvidence(sheet).status, "met");
  receiver.feedbackMs[5] = 81;
  receiver.movementGapsMs = [151];
  receiver.stuckKeys = 1;
  sheet.runs[19].receivers[1].movementGapsMs = [151];
  sheet.runs[21].receivers[0].queueAt2sBytes = 2101;
  sheet.runs[21].receivers[1].actionErrors = 1;
  const report = checkCrewEvidence(sheet);
  assert.equal(report.status, "failed");
  assert.deepEqual(report.failed, [
    "driver/gunner/normal controls",
    "driver/gunner/normal P95",
    "driver/gunner/normal stalls",
    "driver/gunner/limited queue",
    "driver/loader/loss stalls",
    "driver/loader/limited controls",
  ]);
});

test("pooled P95 and total stalls cannot mask two failing pairs", () => {
  const sheet = fixture();
  for (let i = 0; i < 5; i++) {
    if (i < 2) sheet.runs[i * 2 + 1].receivers[0].feedbackMs.fill(81, 0, 2);
    sheet.runs[10 + i * 2].receivers[0].movementGapsMs = [151];
    sheet.runs[11 + i * 2].receivers[0].movementGapsMs = [i < 2 ? 151 : 150];
  }
  const report = checkCrewEvidence(sheet);
  assert.equal(report.results[0].candidate.p95Ms, 80);
  assert.equal(report.results[1].candidate.stalls, 2);
  assert.deepEqual(report.failed, [
    "driver/gunner/normal P95",
    "driver/gunner/loss stalls",
  ]);
});

test("four passing pairs cannot mask a failing median", () => {
  const sheet = fixture();
  for (let i = 0; i < 5; i++) {
    sheet.runs[i * 2].receivers[0].feedbackMs.fill(i < 3 ? 10 : 50);
    sheet.runs[i * 2 + 1].receivers[0].feedbackMs.fill(
      [60, 60, 61, 100, 100][i],
    );
    sheet.runs[10 + i * 2].receivers[0].movementGapsMs = Array(
      i < 3 ? 1 : 2,
    ).fill(151);
    sheet.runs[11 + i * 2].receivers[0].movementGapsMs = [i < 2 ? 150 : 151];
  }
  const report = checkCrewEvidence(sheet);
  for (const metric of [
    report.results[0].paired.p95Ms,
    report.results[1].paired.stalls,
  ]) {
    assert.equal(metric.passed.filter(Boolean).length, 4);
    assert.equal(metric.met, false);
  }
  assert.deepEqual(report.failed, [
    "driver/gunner/normal P95",
    "driver/gunner/loss stalls",
  ]);
});

test("one regression from zero stalls or one missed control fails even if totals improve", () => {
  const sheet = fixture();
  sheet.runs[11].receivers[0].movementGapsMs = [151];
  sheet.runs[17].receivers[0].movementGapsMs = [151];
  sheet.runs[19].receivers[0].actionErrors = 1;
  assert.deepEqual(checkCrewEvidence(sheet).failed, [
    "driver/gunner/loss controls",
    "driver/gunner/loss stalls",
  ]);
});

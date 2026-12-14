import { test } from "node:test";
import assert from "node:assert/strict";
import { compareRuns } from "./highland-pairs.mjs";
import { patchClock } from "./fixed-capture.mjs";

const runs = () =>
  Array.from({ length: 10 }, (_, i) => ({
    port: [4292, 4291, 4291, 4292][i % 4],
    file: String(i),
    data: {
      frames: Array(3000).fill(20),
      cpu: Array(3000).fill(3),
      load: [90, 1000],
    },
  }));
test("pairs sort by build regardless of run order and count zero ties", () => {
  const samples = runs();
  for (const i of [0, 3]) samples[i].data.frames[0] = 51;
  const { stats } = compareRuns(samples);
  assert.deepEqual(stats.long, { before: 0, after: 0, hits: 3, within: false });
  assert.equal(stats.p99.hits, 5);
  assert.equal(stats.cpu15.after, 3);
});
test("partial measurements and repeated build pairs fail closed", () => {
  const samples = runs();
  assert.throws(() => compareRuns(samples.slice(1)));
  samples[0].port = 4291;
  assert.throws(() => compareRuns(samples));
  samples[0].port = 4292;
  samples[0].data.frames.length = 10;
  assert.throws(() => compareRuns(samples));
});
test("preview clock only patches known practice startup and frame signatures", () => {
  const js =
    "a.startPractice(crypto.getRandomValues(new Uint32Array(1))[0],b);constructor(x,y=()=>performance.now()){this.session=x}a.setViewAspect(v.exteriorAspect),a.frame(n)";
  assert.match(patchClock(js), /startPractice\(1000,b\)/);
  assert.match(patchClock(js), /qaFrame\*1000\/60/);
  assert.throws(() => patchClock(js + js));
  assert.throws(() => patchClock(""));
});

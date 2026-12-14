import * as THREE from "three";
import { warmHillPrograms } from "../web/hill192-programs";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { analyzePrograms, analyzeTrace } from "./hill-spikes";

const trace = {
  frames: [52, 50, 50.1, 50, 85],
  cpu: [3, 7, 3, 78, 4],
  draws: [40, 42, 43, 55, 40],
  tris: [400, 421, 430, 550, 400],
  gpu: [31, 15],
};

test("strict long-frame counts retain 50.1ms intervals and reference the preceding callback", () => {
  const row = analyzeTrace(trace);
  assert.equal(row.over50, 3);
  assert.equal(row.over50To51, 1);
  assert.equal(row.p99Ms, 85);
  assert.equal(row.longFrames[0].previous, null);
  assert.deepEqual(row.longFrames[2].previous, {
    index: 3,
    atMs: 202.1,
    callbackMs: 78,
    nextIntervalMs: 85,
    draws: 55,
    triangles: 550,
    drawChange: 12,
    triangleChange: 120,
  });
  assert.equal(row.gpuSamples, 2);
  assert.equal(row.gpuP95Ms, 31);
});

test("skipped draws and absent GPU measurements never become frame-level evidence", () => {
  const row = analyzeTrace({ ...trace, draws: [31], tris: [5000], gpu: [] });
  assert.equal(row.alignedDraws, false);
  assert.equal(row.longFrames[2].previous?.draws, null);
  assert.equal(row.longFrames[2].previous?.triangleChange, null);
  assert.equal(row.gpuP95Ms, null);
  assert.equal(row.peaks[0].peak, null);
});

test("fixed windows track callback cost independently of long frames", () => {
  const frames = Array(380).fill(50);
  const cpu = Array(380).fill(4);
  cpu[298] = 92; // 14.95 s, outside
  cpu[300] = 45;
  cpu[319] = 83; // 16.00 s, outside
  cpu[379] = 76; // 19.00 s, outside
  const row = analyzeTrace({ frames, cpu, draws: [], tris: [], gpu: [] });
  assert.equal(row.over50, 0);
  assert.equal(row.peaks[0].peak?.atMs, 15050);
  assert.equal(row.peaks[1].peak?.callbackMs, 4);
});

test("incomplete or malformed traces are rejected", () => {
  for (const bad of [
    null,
    { cpu: [0] },
    { frames: [] },
    { draws: [] },
    { gpu: [NaN] },
    { tris: [-4] },
    { frames: [0, 0, 0, 0, 0] },
  ])
    assert.throws(() => analyzeTrace(bad ? { ...trace, ...bad } : bad));
});

test("WebGL links and sampled log waits count the entire window even when another callback costs more", () => {
  const rows = Array.from({ length: 34 }, (_, i) => ({
    ms: i * 1000,
    cpu: i === 25 ? 12 : 3,
    ops:
      i === 25
        ? [
            ["linkProgram", 0],
            ["getProgramInfoLog", 5.2],
            ["getShaderInfoLog", 2.3],
          ]
        : [],
  }));
  rows.splice(26, 0, { ms: 25600, cpu: 20, ops: [] });
  const report = analyzePrograms(rows);
  assert.equal(report.measured.links, 1);
  assert.equal(report.windows[0].logMs, 7.5);
  assert.equal(report.windows[0].peak.atMs, 25600);
  assert.equal(report.windows[1].links, 0);
  assert.throws(() => analyzePrograms(rows.slice(0, 30)));
  assert.throws(() =>
    analyzePrograms([
      ...rows,
      { ms: 34000, cpu: 0, ops: [["linkProgram", NaN]] },
    ]),
  );
});

function pipeline(
  t: TestContext,
  options: { offscreen?: boolean; fail?: boolean; wait?: boolean } = {},
) {
  const scene = new THREE.Scene();
  const sun = new THREE.DirectionalLight();
  sun.castShadow = true;
  sun.shadow.map = new THREE.WebGLRenderTarget(8, 8);
  scene.fog = new THREE.Fog(0x000000, 10, 20);
  scene.add(
    sun,
    new THREE.HemisphereLight(),
    new THREE.PointLight(),
    new THREE.PointLight(),
  );
  const camera = new THREE.PerspectiveCamera();
  let target: THREE.WebGLRenderTarget | null = null;
  const jobs: {
    source: THREE.Object3D;
    lightScene: THREE.Scene | undefined;
    target: THREE.WebGLRenderTarget | null;
  }[] = [];
  const released: THREE.Material[] = [];
  const loaded: THREE.Material[] = [];
  let ready = !options.wait;
  const renderer = {
    properties: {
      get: (material: THREE.Material) => ({
        currentProgram: {
          isReady: () => ready,
          getUniforms: () => loaded.push(material),
        },
      }),
    },
    getRenderTarget: () => target,
    setRenderTarget(value: THREE.WebGLRenderTarget | null) {
      target = value;
    },
    compile(
      source: THREE.Object3D,
      _cam: THREE.Camera,
      lightScene?: THREE.Scene,
    ) {
      jobs.push({ source, lightScene, target });
      for (const node of source.children)
        if (node instanceof THREE.Mesh || node instanceof THREE.Sprite) {
          node.material.addEventListener("dispose", () =>
            released.push(node.material),
          );
        }
      if (options.fail) throw new Error("driver unavailable");
    },
  };
  let idle!: IdleRequestCallback;
  const cancellations: number[] = [];
  const original = [
    globalThis.requestIdleCallback,
    globalThis.cancelIdleCallback,
  ] as const;
  globalThis.requestIdleCallback = (cb) => {
    idle = cb;
    return 9;
  };
  globalThis.cancelIdleCallback = (id) => {
    cancellations.push(id);
  };
  t.after(() => {
    [globalThis.requestIdleCallback, globalThis.cancelIdleCallback] = original;
  });
  const warm = warmHillPrograms(
    renderer as unknown as THREE.WebGLRenderer,
    scene,
    camera,
    sun,
    () => options.offscreen ?? true,
  )!;
  return {
    run: warm.finish,
    resume: () => {
      ready = true;
      idle({ didTimeout: false, timeRemaining: () => 5 });
    },
    loaded,
    getTarget: renderer.getRenderTarget,
    stop: warm.dispose,
    scene,
    sun,
    jobs,
    released,
    cancellations,
  };
}

test("warmup submits both PCF variants and two surface variants without mutating the live scene", (t) => {
  const p = pipeline(t);
  const before = [...p.scene.children];
  assert.equal(p.loaded.length, 0);
  p.run();
  assert.equal(p.loaded.length, 4);
  assert.equal(p.jobs.length, 2);
  const [shadow, surface] = p.jobs;
  assert.equal(shadow.target, p.sun.shadow.map);
  assert.equal((shadow.source as THREE.Scene).fog, null);
  assert.equal(
    shadow.source.children.filter((x) => x instanceof THREE.Light).length,
    4,
  );
  const [mapped, solid] = shadow.source.children.filter(
    (x) => x instanceof THREE.Mesh,
  );
  assert.ok(mapped instanceof THREE.InstancedMesh);
  assert.ok(
    mapped.material instanceof THREE.MeshDepthMaterial && mapped.material.map,
  );
  assert.equal(mapped.material.side, THREE.BackSide);
  assert.ok(
    solid.material instanceof THREE.MeshDepthMaterial && !solid.material.map,
  );
  assert.equal(solid.material.side, THREE.DoubleSide);
  assert.equal(surface.target, p.sun.shadow.map);
  assert.equal(surface.lightScene, p.scene);
  assert.ok(
    surface.source.children[0] instanceof THREE.Mesh &&
      surface.source.children[0].material instanceof THREE.MeshStandardMaterial,
  );
  assert.ok(surface.source.children[1] instanceof THREE.Sprite);
  assert.equal(p.getTarget(), null);
  assert.deepEqual(p.scene.children, before);
  assert.equal(p.released.length, 0);
  p.stop();
  p.stop();
  assert.equal(p.released.length, 4);
  assert.equal(new Set(p.released).size, 4);
  assert.deepEqual(p.cancellations, []);
});
test("low quality submits surfaces with screen encoding", (t) => {
  const p = pipeline(t, { offscreen: false });
  p.run();
  assert.equal(p.jobs[1].target, null);
  p.stop();
});
test("pending links are polled without early uniform reads", (t) => {
  const p = pipeline(t, { wait: true });
  p.run();
  assert.equal(p.loaded.length, 0);
  p.resume();
  assert.equal(p.loaded.length, 4);
  p.stop();
});
test("exiting with pending programs cancels even a late idle callback", (t) => {
  const p = pipeline(t, { wait: true });
  p.run();
  p.stop();
  p.stop();
  p.resume();
  assert.deepEqual(p.cancellations, [9]);
  assert.equal(p.loaded.length, 0);
  assert.equal(p.released.length, 4);
});
test("a failed optimization restores output and releases partially compiled programs", (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const p = pipeline(t, { fail: true });
  p.run();
  assert.equal(warn.mock.callCount(), 1);
  assert.equal(p.getTarget(), null);
  p.stop();
  assert.equal(p.released.length, 2);
});

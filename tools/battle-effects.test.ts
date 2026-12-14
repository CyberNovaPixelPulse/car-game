import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three";
import { BattleEffects } from "../web/tank-battle-effects";
import { TankCore } from "../web/tank-core";
import { createEnemyTarget } from "../web/tank-weapons";

test("fixed battle timeline preserves sprite ordering, wreck transitions, reset and disposal", (t) => {
  // Stub the external textures only. The real effect pool and its output
  // attributes run without creating a WebGL context.
  const oldDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: {
      createElement: () => ({
        getContext: () => ({
          createRadialGradient: () => ({ addColorStop() {} }),
          fillRect() {},
        }),
      }),
    },
  });
  t.after(() => {
    if (oldDocument) Object.defineProperty(globalThis, "document", oldDocument);
    else Reflect.deleteProperty(globalThis, "document");
  });
  t.mock.method(
    THREE.TextureLoader.prototype,
    "load",
    () => new THREE.Texture(),
  );
  const scene = new THREE.Scene();
  const fx = new BattleEffects(scene, "medium");
  const core = new TankCore(() => "driver");
  core.start({ participants: [0], seed: 1000 });
  const state = core.view();
  const enemy = createEnemyTarget("panzer", 101, 9, -18, 0);
  state.weapon.targets = [enemy];
  const anchors = { enemyMuzzle: () => undefined, view: "driver" as const };
  const meshes = scene.children.filter(
    (o): o is THREE.Mesh => o instanceof THREE.Mesh,
  );
  const sprites = meshes.filter((m) => m.geometry.getAttribute("offset"));
  const lights = scene.children.filter(
    (o): o is THREE.PointLight => o instanceof THREE.PointLight,
  );
  const marks = meshes.filter(
    (m) => m.material instanceof THREE.MeshBasicMaterial,
  );
  assert.equal(sprites.length, 2);
  const sample = () => [
    ...sprites.flatMap(({ geometry }) => {
      const count = (geometry as THREE.InstancedBufferGeometry).instanceCount;
      const p = geometry.getAttribute("offset");
      return [count, count ? Math.round(1000 * p.getX(0)) : 0];
    }),
    marks.filter((m) => m.visible).length,
    lights.filter((l) => l.intensity > 0).length,
    fx.busy,
  ];
  // Seed after Three object creation so UUID allocation cannot alter the trace.
  const original = Math.random;
  let seed = 12345;
  Math.random = () =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  t.after(() => {
    Math.random = original;
  });
  const trace = [];
  for (let frame = 0; frame <= 240; frame++) {
    state.time = frame / 60;
    if (frame === 1)
      state.weapon.impacts.push({
        shell: "he",
        id: 1,
        x: 1,
        y: 0,
        z: -12,
        until: 0.6,
      });
    if (frame === 36) state.weapon.impacts = [];
    if (frame === 60) enemy.hp = 0;
    fx.update(state, anchors);
    if ([0, 1, 24, 59, 60, 90, 180, 240].includes(frame))
      trace.push([frame, ...sample()]);
  }
  // Recorded before extraction. Columns: frame, smoke count / first X (mm),
  // glow count / first X (mm), visible decals, active lights, busy flag.
  assert.deepEqual(trace, [
    [0, 0, 0, 0, 0, 0, 0, false],
    [1, 150, 2055, 25, 1000, 1, 1, true],
    [24, 280, 2974, 248, 2106, 1, 1, true],
    [59, 443, 3661, 229, 7763, 1, 1, true],
    [60, 504, 3676, 269, 7763, 2, 2, true],
    [90, 522, 4125, 1075, 8948, 2, 2, true],
    [180, 140, 5405, 18, 7626, 2, 2, true],
    [240, 86, 6255, 22, 7623, 2, 2, true],
  ]);
  state.time = 0;
  state.weapon.targets = [];
  fx.update(state, anchors);
  assert.deepEqual(sample(), [0, 0, 0, 0, 0, 0, false]);
  const resources = new Set(
    meshes.flatMap((m) => [m.geometry, ...[m.material].flat()]),
  );
  const releases = new Map([...resources].map((r) => [r, 0]));
  for (const resource of resources)
    resource.addEventListener("dispose", () => {
      releases.set(resource, releases.get(resource)! + 1);
    });
  fx.dispose();
  fx.dispose();
  for (const count of releases.values()) assert.equal(count, 1);
  assert.equal(scene.children.length, 0);
});

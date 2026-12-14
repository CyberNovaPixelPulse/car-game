import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { PerspectiveCamera, Vector3, Box3 } from "three";
import {
  checkFixedViews,
  installFixedViews,
  patchFixedViews,
  viewPlan,
} from "./fixed-views.mjs";

const sample =
  "for(const[g,b]of this.targetMeshes)t.weapon.targets.some(x=>x.id===g);this.wideField?.art.cull?.(this.camera),this.post.render()";
test("preview hooks are ordered around the original LOD selection and refuse ambiguous bundles", () => {
  const js = patchFixedViews(sample);
  assert.ok(
    js.indexOf("__qaLens(this,t,false)") < js.indexOf("this.targetMeshes"),
  );
  assert.ok(js.indexOf("__qaLens(this,t,true)") > js.indexOf(".cull?.("));
  assert.ok(
    js.indexOf("__qaLens(this,t,true)") < js.indexOf("this.post.render()"),
  );
  for (const invalid of [
    "",
    sample + sample,
    js,
    sample.replace("this.targetMeshes", "missing"),
  ])
    assert.throws(() => patchFixedViews(invalid), /Unexpected/);
  assert.throws(() => viewPlan("unknown"), /Expected/);
});

function fixture(map) {
  const window = {};
  vm.runInNewContext(`(${installFixedViews.toString()})(map)`, { window, map });
  const camera = new PerspectiveCamera(65, 16 / 9, 0.1, 740);
  const tile = {
    name: "HillTerrain",
    geometry: {
      boundingBox: new Box3(
        new Vector3(-120, 0, -90),
        new Vector3(-80, 6, -60),
      ),
      index: { count: 900 },
    },
  };
  const t = { x: -20, y: 5, z: 25, id: 7 };
  const detail = { near: [{ visible: true }], far: [{ visible: false }] };
  const scene = {
    view: "gunner",
    camera,
    scene: { traverse: (fn) => fn(tile) },
    renderer: { toneMappingExposure: 1 },
    quality: "high",
    canvas: { width: 1280, height: 720 },
    enemyModels: new Map([[7, { detail }]]),
  };
  return viewPlan(map).map(({ frame }) => {
    window.qaFrame = frame;
    const state = {
      time: frame / 60,
      tank: { x: 0, y: 0, z: frame / 10 },
      weapon: { targets: [t] },
    };
    const saved = structuredClone(state);
    window.__qaLens(scene, state, false);
    const near =
      Math.hypot(t.x - camera.position.x, t.z - camera.position.z) < 28;
    detail.near[0].visible = near;
    detail.far[0].visible = !near;
    const distance = tile.geometry.boundingBox.distanceToPoint(camera.position);
    tile.geometry.index.count =
      distance > (tile.geometry.index.count === 900 ? 84 : 76) ? 300 : 900;
    window.__qaLens(scene, state, true);
    assert.deepEqual(state, saved);
    return structuredClone(window.qaView);
  });
}

test("serialized camera preview records both sides of the vehicle and terrain switches", () => {
  for (const map of ["hill", "village"]) {
    const views = fixture(map);
    assert.equal(views.length, map === "hill" ? 30 : 14);
    assert.deepEqual(checkFixedViews(map, views, fixture(map)), []);
  }
});

test("reject mismatched camera, time, shadow pair, missing frame and unready LOD", () => {
  const base = fixture("hill");
  for (const mutate of [
    (rows) => rows[0].eye[0]++,
    (rows) => (rows[1].time += 0.016),
    (rows) => (rows[2].exposure -= 0.1),
    (rows) => (rows[2].quality = "medium"),
    (rows) => rows[4].orientation[0]++,
    (rows) => rows.pop(),
    (rows) => rows.push(rows[1]),
    (rows) => (rows.find((r) => r.frame === 764).lod.far = 0),
    (rows) =>
      rows
        .filter((r) => r.kind === "terrain")
        .forEach((r) => (r.lod.indices = 900)),
  ]) {
    const rows = structuredClone(base);
    mutate(rows);
    assert.ok(checkFixedViews("hill", base, rows).length);
  }
  const wrong = structuredClone(base);
  wrong
    .filter((r) => r.kind === "terrain")
    .forEach((r) => (r.lod.indices = 900));
  assert.ok(
    checkFixedViews("hill", wrong, wrong).some((error) =>
      error.includes("84/76"),
    ),
  );
});

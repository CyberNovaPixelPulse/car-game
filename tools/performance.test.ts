import { test } from "node:test";
import assert from "node:assert/strict";
import { packHeights } from "./height-plugin";
import { decodeHeights } from "../web/decode-heights";
import { samples, side } from "../web/hill192-height";
import { setText, setAttribute, setIfChanged } from "../web/hud-dom";
import { loadOccupationMap, occupationMap } from "../web/occupation-maps";

test("G16 preserves the original Unreal grid and wraparound across row boundaries", async () => {
  const packed = packHeights(Buffer.from(samples), side);
  assert(packed.length <= 150000);
  assert.deepEqual(await decodeHeights(new Uint8Array(packed), side), samples);
  const raw = Buffer.from([255, 255, 0, 0, 255, 255, 1, 0]);
  const small = new Uint8Array(packHeights(raw, 2));
  assert(raw.equals(await decodeHeights(small, 2)));
  assert.throws(() => packHeights(raw, 3));
  await assert.rejects(decodeHeights(small, 3));
  await assert.rejects(decodeHeights(small.slice(0, -3), 2));
  const corrupt = small.slice();
  corrupt[corrupt.length - 8] ^= 1;
  await assert.rejects(decodeHeights(corrupt, 2));
  small[3]++;
  await assert.rejects(decodeHeights(small, 2));
});

test("village preparation shares concurrent requests without preparing the hill", async () => {
  const first = loadOccupationMap("bocage-village");
  assert.equal(loadOccupationMap("bocage-village"), first);
  assert.equal((await first).level.id, "bocage-village");
  assert.throws(() => occupationMap("hill-192"));
  assert.equal((await loadOccupationMap("hill-192")).level.id, "hill-192");
});

test("unchanged readouts, visibility and SVG transforms skip writes for 600 frames", () => {
  let count = 0,
    text = "",
    attribute = "",
    hidden = false;
  const element = {
    get textContent() {
      return text;
    },
    set textContent(v: string) {
      count++;
      text = v;
    },
    get hidden() {
      return hidden;
    },
    set hidden(v: boolean) {
      count++;
      hidden = v;
    },
    getAttribute() {
      return attribute;
    },
    setAttribute(_: string, v: string) {
      count++;
      attribute = v;
    },
  } as unknown as HTMLElement;
  function draw(value: string) {
    setText(element, value);
    setAttribute(element, "transform", value);
    setIfChanged(element, "hidden", value === "a");
  }
  draw("a");
  for (let i = 0; i < 600; i++) draw("a");
  assert.equal(count, 3);
  draw("b");
  assert.equal(count, 6);
});

test("compressed model loading preserves bytes, falls back on corruption and respects cancellation", async () => {
  const { loadModel } = await import("../web/load-model");
  const { modelUrls } = await import("../web/model-urls");
  const { gzipSync } = await import("node:zlib");
  const raw = Buffer.from("model bytes");
  const path = "/art/test/test.glb";
  const urls = modelUrls as Record<string, string>;
  const requests: string[] = [];
  const loader = {
    async loadAsync(url: string) {
      requests.push(url);
    },
    async parseAsync(bytes: ArrayBuffer, dir: string) {
      assert.equal(dir, "/art/test/");
      assert(raw.equals(new Uint8Array(bytes)));
      requests.push("packed");
    },
  } as unknown as import("three/addons/loaders/GLTFLoader.js").GLTFLoader;
  try {
    urls[path] =
      "data:application/octet-stream;base64," +
      gzipSync(raw).toString("base64");
    await loadModel(loader, path);
    urls[path] = "data:application/octet-stream;base64,AAAA";
    await loadModel(loader, path);
    await assert.rejects(loadModel(loader, path, AbortSignal.abort()));
    assert.deepEqual(requests, ["packed", path]);
  } finally {
    delete urls[path];
  }
});

test("late scene assets invalidate the frame once per batch, never after cancel", async () => {
  const { ArtPreparation } = await import("../web/tank-art-preparation");
  let invalidations = 0;
  const assets = new ArtPreparation(() => invalidations++);
  for (let i = 0; i < 2; i++) {
    assets.manager.itemStart("first");
    assets.manager.itemStart("second");
    const ready = assets.wait();
    assets.manager.itemEnd("first");
    assert.equal(invalidations, i);
    assets.manager.itemEnd("second");
    await ready;
    assert.equal(invalidations, i + 1);
  }
  assets.manager.itemStart("old");
  assets.cancel();
  assets.manager.itemEnd("old");
  assert.equal(invalidations, 2);
});

test("asset limits include the boundary but reject missing and oversized builds", async () => {
  const { checkAssetBudgets } = await import("./performance-limits");
  checkAssetBudgets(100_000, 150_000);
  assert.throws(() => checkAssetBudgets(100_001, 132_415), /initial JS gzip/);
  assert.throws(() => checkAssetBudgets(90_000, 150_001), /packed terrain/);
  assert.throws(() => checkAssetBudgets(NaN, 132_415), /initial JS gzip/);
  assert.throws(() => checkAssetBudgets(90_000, 0), /packed terrain/);
});

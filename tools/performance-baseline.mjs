// Run from the repository root with node --import tsx tools/performance-baseline.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gzipSync, gunzipSync } from "node:zlib";
import { build } from "vite";
import { decodeHeights } from "../web/decode-heights.ts";
import { modelPaths } from "./packed-models.ts";
import { GameRuntime } from "../web/game-runtime.ts";
import { DRIVE, TankCore } from "../web/tank-core.ts";
import { checkAssetBudgets } from "./performance-limits.ts";

const gzipBytes = (input) => gzipSync(input).length;
const result = await build({ build: { write: false }, logLevel: "error" });
const chunks = new Map(
  result.output.filter((x) => x.type === "chunk").map((x) => [x.fileName, x]),
);
const initial = new Set();
function visit(name) {
  if (initial.has(name)) return;
  const chunk = chunks.get(name);
  assert(chunk, "Unexpected external import " + name);
  initial.add(name);
  chunk.imports.forEach(visit);
}
const entries = [...chunks.values()].filter((x) => x.isEntry);
assert.equal(entries.length, 1);
visit(entries[0].fileName);
const initialChunks = [...initial].map((name) => chunks.get(name));
const heightFile = "web/levels/hill192-pasture-height.json";
const original = readFileSync(heightFile);
const { side, data } = JSON.parse(original);
const raw = Buffer.from(data, "base64");
assert.equal(raw.length, side * side * 2);
const assets = result.output.filter(
  (x) => x.type === "asset" && x.fileName.includes("hill192-g16-v1"),
);
assert.equal(assets.length, 1);
const packed = new Uint8Array(assets[0].source);
const restored = await decodeHeights(packed, side);
assert(raw.equals(restored), "G16 round trip failed");
const entryBytes = initialChunks.reduce((n, x) => n + gzipBytes(x.code), 0);
checkAssetBudgets(entryBytes, packed.length);
const models = modelPaths.map((path) => {
  const raw = readFileSync("public" + path);
  const prefix = path.split("/").at(-1) + "-";
  const file = result.output.find(
    (x) => x.type === "asset" && x.fileName.startsWith("assets/" + prefix),
  );
  assert(file, "missing packed model " + path);
  assert(raw.equals(gunzipSync(file.source)), path);
  assert(file.source.length <= raw.length * 0.75);
  return { path, raw: raw.length, packed: file.source.length };
});
const isHill = (id) =>
  id.includes("/web/hill192-") || id.endsWith("/" + heightFile);
const initialIncludesHeight = initialChunks.some((x) =>
  Object.keys(x.modules).some(isHill),
);
assert(!initialIncludesHeight);
for (const chunk of chunks.values()) {
  if (
    Object.keys(chunk.modules).some(
      (id) => id.endsWith("/tank-scene.ts") || id.includes("/web/bocage-"),
    )
  )
    visit(chunk.fileName);
}
for (const name of initial)
  assert(
    !Object.keys(chunks.get(name).modules).some(isHill),
    name + " eagerly imports Hill 192",
  );

// Count payloads at the real runtime's Session boundary, without opening peers.
function simulate(hz, driving = false) {
  const sizes = [];
  let now = 0,
    snapshots = 0,
    bytes = 0;
  const members = ["driver", "gunner", "loader"].map((role, slot) => ({
    role,
    slot,
    connected: true,
  }));
  const receiver = new TankCore((slot) => members[slot]?.role);
  const session = {
    isHost: true,
    slot: 0,
    room: { phase: "battle", members },
    state(payload) {
      receiver.restore(payload);
      assert.equal(receiver.snapshot(), payload, "full snapshot round trip");
      const size = Buffer.byteLength(payload);
      sizes.push(size);
      bytes += size;
      snapshots++;
    },
  };
  const runtime = new GameRuntime(session, () => now);
  session.onStart([0, 1, 2], 1000);
  for (let frame = 1; frame <= 60 * hz; frame++) {
    // Change held input on exact second boundaries, before advancing time.
    if (driving && (frame - 1) % hz === 0) {
      const second = (frame - 1) / hz;
      runtime.setInput(
        [DRIVE.forward, DRIVE.forward | DRIVE.left, 0, DRIVE.reverse][
          second % 4
        ],
      );
    }
    now = (frame * 1000) / hz;
    runtime.frame(now);
  }
  assert(snapshots > 0);
  sizes.sort((a, b) => a - b);
  return {
    hz,
    snapshots,
    bytesPerPeer: bytes,
    bytesForTwoPeers: 2 * bytes,
    p95PayloadBytes: sizes[Math.ceil(snapshots * 0.95) - 1],
    maxPayloadBytes: sizes.at(-1),
  };
}
console.log(
  JSON.stringify(
    {
      node: process.version,
      initialJsGzipBytes: entryBytes,
      initialIncludesHeight,
      models,
      terrain: {
        samples: side * side,
        jsonGzipBytes: gzipBytes(original),
        rawGzipBytes: gzipBytes(raw),
        packedAssetBytes: packed.length,
        exact: true,
      },
      simulated60Seconds: [30, 60, 120].map((hz) => simulate(hz)),
      simulatedDriving60Seconds: simulate(60, true),
    },
    null,
    2,
  ),
);

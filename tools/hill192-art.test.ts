import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  HILL_192_COVER,
  HILL_192_RUINS,
  HILL_192_SURVEY_TERRAIN,
  HILL_192_TERRAIN,
  HILL_192_WALL,
  HILL_192_WALLS,
  HILL_192_WRECKS,
} from "../web/hill192-level.ts";
import {
  HILL_192_HEDGE_CURVES,
  bankPieces,
  hedgePlanting,
  masonryPlacements,
  wreckPlacements,
} from "../web/hill192-cover-layout.ts";
import {
  COVER_PROTOTYPES,
  bankRange,
  coverRange,
  hedgeBands,
} from "../web/hill192-cover.ts";
import { terrainHeightAt } from "../web/tank-terrain.ts";

const folder = new URL("../public/art/hill192/", import.meta.url);
const read = (name: string) => readFileSync(new URL(name, folder));

test("the Hill 192 Blender exports cover every instanced landscape part", () => {
  const guide = JSON.parse(read("layout.json").toString());
  const glb = read("vegetation.glb");
  assert.equal(glb.toString("utf8", 0, 4), "glTF");
  const { nodes } = JSON.parse(
    glb.toString("utf8", 20, 20 + glb.readUInt32LE(12)),
  ) as { nodes: { name: string }[] };
  const names = new Set(nodes.map((node) => node.name));
  for (const kind of [
    "OakTrunk",
    "OakCrown",
    "OakLeafMasses",
    "Bocage",
    "Flint",
    "Verge",
    "Stubble",
  ])
    assert.ok(names.has(kind), `missing Blender prototype ${kind}`);
  assert.equal(guide.stride, 6);
  for (const [kind, placements] of Object.entries(guide.placements) as [
    string,
    number[],
  ][]) {
    assert.ok(placements.length > 0 && placements.length % guide.stride === 0);
    for (let i = 0; i < placements.length; i += guide.stride) {
      const [x, y, z, , size] = placements.slice(i, i + guide.stride);
      assert.ok(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z));
      assert.ok(size > 0);
      assert.ok(
        Math.abs(y - terrainHeightAt(HILL_192_SURVEY_TERRAIN, x, z)) < 0.23,
      );
      // The designated long approach runs along X = -110. No tree canopy or
      // full hedge placement may cross the shared open corridor.
      if (z > -87 && z < 145 && kind === "oak")
        assert.ok(Math.abs(x + 110) >= 14.49);
      if (z > -87 && z < 145 && kind === "bocage")
        assert.ok(Math.abs(x + 110) >= 5.79);
    }
  }
  const direction: number[] = guide.light.sun;
  assert.ok(Math.abs(Math.hypot(...direction) - 1) < 1e-5);
  assert.ok(
    direction[1] > 0.65,
    "summer-afternoon light must sit over the field",
  );
});

test("the authored field and flint masks use opaque PNG channels", () => {
  const ground = read("ground-weights.png");
  const flint = read("flint-weights.png");
  assert.equal(ground.readUInt32BE(16), 1536);
  assert.equal(flint.readUInt32BE(16), 768);
  // Non-colour masks must survive native browser image upload without RGB
  // values being impacted by an alpha channel and premultiplied decoding.
  assert.equal(ground.readUInt8(25), 2);
  assert.equal(flint.readUInt8(25), 0);
});

test("the Unreal world ships every prototype without an extra texture decoder", () => {
  const glb = read("pasture-blend/world.glb");
  assert.equal(glb.toString("utf8", 0, 4), "glTF");
  const model = JSON.parse(
    glb.toString("utf8", 20, 20 + glb.readUInt32LE(12)),
  ) as {
    extensionsRequired: string[];
    nodes: { name: string }[];
  };
  assert.ok(!model.extensionsRequired.includes("KHR_texture_basisu"));
  const names = new Set(model.nodes.map((node) => node.name));
  const layout = JSON.parse(read("pasture-blend/world.json").toString()) as {
    sourceMap: string;
    meshes: Record<string, { far?: boolean; instances: number[][] }>;
  };
  assert.equal(
    layout.sourceMap,
    "/Game/Hill192PastureBlend/Hill192PastureBlend",
  );
  for (const [name, part] of Object.entries(layout.meshes)) {
    assert.ok(names.has(name), name);
    assert.ok(!part.far || names.has(name + "_far"), name);
    assert.ok(part.instances.length > 0);
    assert.ok(
      part.instances.every(
        (pose) => pose.length === 12 && pose.every(Number.isFinite),
      ),
    );
  }

  // Loose flint was placed on the native collision surface. The browser's
  // north-up height field must stay under those same meshes after conversion.
  const flint = layout.meshes.SM_Flint.instances;
  assert.ok(flint.length > 1000);
  for (const pose of flint) {
    const [x, y, z] = pose.slice(9);
    assert.ok(Math.abs(terrainHeightAt(HILL_192_TERRAIN, x, z) - y) < 0.015);
  }
});

function glbJson(name: string) {
  const glb = read(name);
  assert.equal(glb.toString("utf8", 0, 4), "glTF");
  return {
    bytes: glb.length,
    model: JSON.parse(glb.toString("utf8", 20, 20 + glb.readUInt32LE(12))) as {
      extensionsRequired?: string[];
      nodes: {
        name: string;
        mesh?: number;
        translation?: number[];
        rotation?: number[];
        scale?: number[];
      }[];
      meshes: { primitives: { attributes: { POSITION: number } }[] }[];
      accessors: { min?: number[]; max?: number[] }[];
    },
  };
}

/** Local bounds of a cover.glb prototype (glTF: +y up, +z south). */
function bounds(model: ReturnType<typeof glbJson>["model"], name: string) {
  const node = model.nodes.find((n) => n.name === name);
  assert.ok(node && node.mesh !== undefined, `missing cover prototype ${name}`);
  assert.ok(
    !node.rotation && !node.scale && !node.translation,
    `${name} must sit at its origin`,
  );
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const primitive of model.meshes[node.mesh!].primitives) {
    const { min, max } = model.accessors[primitive.attributes.POSITION];
    for (let i = 0; i < 3; i++) {
      lo[i] = Math.min(lo[i], min![i]);
      hi[i] = Math.max(hi[i], max![i]);
    }
  }
  return { lo, hi };
}

test("the asset manifest records the shipped cover.glb SHA-256", () => {
  const manifest = JSON.parse(
    readFileSync(
      new URL("../public/art/asset-manifest.json", import.meta.url),
      "utf8",
    ),
  );
  assert.equal(
    manifest.generated_hill192_cover.shipped_sha256,
    createHash("sha256").update(read("cover.glb")).digest("hex"),
  );
});

test("cover.glb ships every placed prototype, sized to its collision box", () => {
  const { bytes, model } = glbJson("cover.glb");
  assert.ok(bytes < 8e6, `cover.glb is ${bytes} bytes`);
  // Loaded by the plain GLTFLoader: no Draco, Basis or meshopt decoder.
  for (const name of model.extensionsRequired ?? [])
    assert.equal(name, "EXT_texture_webp");
  const names = new Set(model.nodes.map((n) => n.name));
  for (const name of COVER_PROTOTYPES) assert.ok(names.has(name), name);
  for (const set of [
    masonryPlacements(),
    hedgePlanting(HILL_192_HEDGE_CURVES, {}),
  ])
    for (const name of Object.keys(set))
      assert.ok(
        names.has(name) || name.startsWith("SM_"),
        `placed ${name} is not shipped`,
      );

  // Visible masonry fills the whole box: no invisible wall above or beside it,
  // and only low rubble strays a little outside.
  const fits = (name: string, width: number, depth: number, height: number) => {
    const { lo, hi } = bounds(model, name);
    assert.ok(
      lo[0] <= -width / 2 + 0.1 && hi[0] >= width / 2 - 0.1,
      `${name} width`,
    );
    assert.ok(
      lo[2] <= -depth / 2 + 0.1 && hi[2] >= depth / 2 - 0.1,
      `${name} depth`,
    );
    assert.ok(hi[1] >= height - 0.1, `${name} height ${hi[1]}`);
    assert.ok(lo[1] < -0.2, `${name} needs a footing below ground`);
    assert.ok(hi[1] <= height + 0.3, `${name} rises above its box`);
    for (const i of [0, 2])
      assert.ok(
        -lo[i] <= (i ? depth : width) / 2 + 1.2 &&
          hi[i] <= (i ? depth : width) / 2 + 1.2,
        `${name} spills too far out of its box`,
      );
  };
  const { length, thickness, height } = HILL_192_WALL;
  fits("Wall_Intact", length, thickness, height);
  fits("Wall_Broken", length, thickness, height);
  const ruinNode = {
    farm: "Ruin_Farm",
    barn: "Ruin_Barn",
    farmhouse: "Ruin_Farmhouse",
  };
  for (const ruin of HILL_192_RUINS)
    fits(ruinNode[ruin.kind], ruin.width, ruin.depth, ruin.height);
  // Bank segments tile: 4 m long, ends matching.
  for (const name of ["Bank_A", "Bank_B", "Bank_C"]) {
    const { lo, hi } = bounds(model, name);
    assert.ok(Math.abs(lo[0] + 2) < 0.01 && Math.abs(hi[0] - 2) < 0.01, name);
  }
});

test("every wall, ruin and wreck box has its model on it", () => {
  const placed = masonryPlacements();
  const at = (names: string[], x: number, z: number) =>
    names.some((name) =>
      (placed[name] ?? []).some((p) => p.x === x && p.z === z),
    );
  for (const wall of HILL_192_WALLS)
    assert.ok(
      at(["Wall_Intact", "Wall_Broken"], wall.x, wall.z),
      `wall ${wall.x},${wall.z}`,
    );
  for (const ruin of HILL_192_RUINS)
    assert.ok(
      at(["Ruin_Farm", "Ruin_Barn", "Ruin_Farmhouse"], ruin.x, ruin.z),
      ruin.kind,
    );
  const wrecks = wreckPlacements();
  assert.equal(wrecks.length, HILL_192_WRECKS.length);
  HILL_192_WRECKS.forEach((wreck, i) => {
    assert.equal(wrecks[i].x, wreck.x);
    assert.equal(wrecks[i].z, wreck.z);
    assert.ok(
      Math.abs(wrecks[i].pitch) < 0.05 && Math.abs(wrecks[i].roll) < 0.05,
    );
  });
});

test("hedge banks and shrubs cover every hedge collision box to its full height", () => {
  // Bank pieces tile each curve without gaps.
  const pieces = bankPieces(HILL_192_HEDGE_CURVES);
  HILL_192_HEDGE_CURVES.forEach((curve, index) => {
    const segments = pieces.filter((p) => p.curve === index && !p.end);
    const covered = segments.reduce((sum, p) => sum + 4 * p.stretch, 0);
    assert.ok(Math.abs(covered - curve.length) < 1e-6);
    assert.equal(pieces.filter((p) => p.curve === index && p.end).length, 2);
  });
  // World prototype heights and spreads at scale 1 (from world.glb bounds).
  const sizes = {
    SM_CommonHazel: { top: 4.5, radius: 3.3 },
    SM_Eco_HazelOldStool: { top: 3.3, radius: 2.4 },
    SM_Eco_HazelCoppice: { top: 2.6, radius: 1.3 },
  };
  const planting = hedgePlanting(HILL_192_HEDGE_CURVES, sizes);
  const shrubs = Object.entries(sizes).flatMap(([name, size]) =>
    (planting[name] ?? []).map((p) => ({
      ...p,
      top: p.y + size.top * p.scale,
      reach: size.radius * p.scale,
    })),
  );
  let checked = 0;
  for (const box of HILL_192_COVER.filter((b) => b.kind === "hedge")) {
    const top = (box.y ?? 0) + box.height;
    for (const u of [-0.4, 0, 0.4])
      for (const v of [-0.4, 0, 0.4]) {
        const x = box.x + box.width * u,
          z = box.z + box.depth * v;
        checked++;
        assert.ok(
          shrubs.some(
            (s) =>
              Math.hypot(s.x - x, s.z - z) <= Math.max(1.8, s.reach) &&
              s.top >= top - 0.3,
          ),
          `hedge box at ${box.x},${box.z} is bare at ${x.toFixed(1)},${z.toFixed(1)}`,
        );
      }
    assert.ok(box.height >= 3.5);
  }
  assert.ok(checked > 100);
});

test("each quality tier draws the cover to its own distances, low cutting the banks", () => {
  const tiers = ["low", "medium", "high"] as const;
  const banks = tiers.map(bankRange);
  assert.ok(banks[0] < banks[1] && banks[1] <= banks[2], `banks ${banks}`);
  for (const name of ["Fern_A", "Roots", "Wall_Intact"]) {
    const far = tiers.map((tier) => coverRange(name, tier));
    assert.ok(far[0] <= far[1] && far[1] <= far[2], `${name} ${far}`);
  }
  assert.ok(coverRange("Fern_A", "low") < coverRange("Fern_A", "medium"));
  for (const name of ["SM_CommonHazel", "SM_Eco_IvyToe"])
    for (const layered of [true, false]) {
      const reach = tiers.map((tier) =>
        Math.max(...hedgeBands(name, layered, tier).map((band) => band.far)),
      );
      assert.ok(
        reach[0] < reach[1] && reach[1] < reach[2],
        `${name} ${layered} ${reach}`,
      );
      // The bands meet: the light version takes over where the full one ends.
      const bands = hedgeBands(name, layered, "medium");
      assert.equal(bands[0].near, 0);
      for (let i = 1; i < bands.length; i++)
        assert.equal(bands[i].near, bands[i - 1].far);
    }
});

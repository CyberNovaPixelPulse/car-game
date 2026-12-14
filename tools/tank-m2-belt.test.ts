import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three";
import { M2Belt } from "../web/tank-m2-belt";
import { MG_RELOAD_MOTION, MG_RULES } from "../web/tank-settings";

/** The belt nodes as tools/blender/m2hb.py exports them (public/art/weapons/m2hb.glb). */
const PATH = [
  [-0.195, -0.168, -0.393],
  [-0.2, 0.085, -0.393],
  [-0.0545, 0.031, -0.393],
] as const;

function gun() {
  const art = new THREE.Group();
  art.name = "m2hb";
  PATH.forEach((p, i) => {
    const node = new THREE.Object3D();
    node.name = `belt_p${i}`;
    node.position.set(p[0], p[1], p[2]);
    art.add(node);
  });
  for (const name of ["belt_round_ap", "belt_round_tracer"]) {
    const round = new THREE.Mesh(
      new THREE.BoxGeometry(0.02, 0.02, 0.138),
      new THREE.MeshBasicMaterial(),
    );
    round.name = name;
    art.add(round);
  }
  return M2Belt.from(art)!;
}

const total = (belt: M2Belt) => belt.drawn[0] + belt.drawn[1];

/** Lets the feed and the slack's sway settle. */
function settle(belt: M2Belt, shots: number, rounds: number, fresh?: number) {
  for (let i = 0; i < 240; i++) belt.update(shots, rounds, fresh, 1 / 60);
}

/** Every drawn round's placement, AP then tracers. */
function placed(belt: M2Belt) {
  const { ap, tracer } = belt as unknown as {
    ap: THREE.InstancedMesh;
    tracer: THREE.InstancedMesh;
  };
  return [ap, tracer].map((mesh) =>
    Array.from(mesh.instanceMatrix.array.slice(0, mesh.count * 16)),
  );
}

test("a full belt hangs from the can to the feedway, four AP to a tracer", () => {
  const belt = gun();
  settle(belt, 0, MG_RULES.beltCapacity);
  const [ap, tracer] = belt.drawn;
  assert.ok(ap + tracer >= 10 && ap + tracer <= 16, `${ap + tracer} rounds`);
  assert.ok(tracer >= 2 && ap >= 3 * tracer, `${ap} AP, ${tracer} tracers`);
});

test("only the rounds left are drawn, and the last one runs into the gun", () => {
  const belt = gun();
  settle(belt, 0, MG_RULES.beltCapacity);
  const full = total(belt);
  // Fire the belt down round by round at the gun's cadence.
  let shots = 0;
  for (let rounds = MG_RULES.beltCapacity - 1; rounds >= 0; rounds--) {
    shots++;
    for (let t = 0; t < MG_RULES.interval; t += 1 / 60)
      belt.update(shots, rounds, undefined, 1 / 60);
    assert.ok(total(belt) <= Math.max(full, rounds + 1));
    if (rounds === 5) {
      settle(belt, shots, rounds);
      assert.equal(total(belt), 5);
    }
  }
  settle(belt, shots, 0);
  assert.equal(total(belt), 0, "an empty belt leaves nothing hanging");
});

test("a fresh belt comes up out of the can and lies as the loaded belt will", () => {
  const belt = gun();
  settle(belt, 36, 0);
  belt.update(36, 0, 0, 1 / 60);
  assert.equal(total(belt), 0, "still inside the can");
  belt.update(36, 0, 0.5, 1 / 60);
  const half = total(belt);
  settle(belt, 36, 0, 1);
  const inFeedway = placed(belt);
  const drawn = total(belt);
  assert.ok(half > 0 && half < drawn, `${half} of ${drawn} rounds out`);
  // The host finishes the reload: the same rounds, in the same places.
  belt.update(36, MG_RULES.beltCapacity, undefined, 1 / 60);
  assert.equal(total(belt), drawn);
  assert.deepEqual(placed(belt), inFeedway);
});

test("his hand holds the fresh belt's first round from the can's mouth to the feedway", () => {
  const belt = gun();
  const at = (fresh: number) => belt.holdPoint(fresh, new THREE.Vector3());
  const [can, , feedway] = PATH;
  assert.ok(
    at(0).distanceTo(new THREE.Vector3(can[0], can[1], can[2] - 0.03)) < 1e-3,
  );
  assert.ok(
    at(1).distanceTo(
      new THREE.Vector3(feedway[0], feedway[1], feedway[2] - 0.03),
    ) < 1e-3,
  );
  assert.ok(at(0.5).y > at(0).y, "the round rises out of the can");
});

test("the belt change racks the slide home before the gun may fire again", () => {
  const { grab, lift, cover, pull, back, release, done } = MG_RELOAD_MOTION;
  const sequence = [0, grab, lift, cover, pull, back, release];
  sequence
    .slice(1)
    .forEach((t, i) => assert.ok(t > sequence[i], `step ${i + 1}`));
  // The bolt is home (0.035 s slam) before MG_RULES.reload lets him fire.
  assert.ok(release + 0.035 < MG_RULES.reload);
  assert.ok(done > release);
});

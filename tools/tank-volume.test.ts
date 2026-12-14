import assert from "node:assert/strict";
import test from "node:test";
import {
  audioBus,
  audioOutput,
  loadVolume,
  saveVolume,
  setVolume,
  volume,
} from "../web/tank-volume.ts";

function storage(initial?: string) {
  const values = new Map<string, string>();
  if (initial !== undefined) values.set("tank-volume-v1", initial);
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  };
  return values;
}

function fakeContext() {
  const gains: { value: number; targets: number[]; to: unknown[] }[] = [];
  const context = {
    currentTime: 0,
    destination: { name: "speakers" },
    createGain() {
      const gain = {
        value: 1,
        targets: [] as number[],
        to: [] as unknown[],
        setTargetAtTime(value: number) {
          gain.targets.push(value);
          gain.value = value;
        },
      };
      gains.push(gain);
      return {
        gain,
        connect(node: unknown) {
          gain.to.push(node);
          return node;
        },
      };
    },
  };
  return { context: context as unknown as BaseAudioContext, gains };
}

test("saved volume survives a reload and bad values fall back", () => {
  storage(JSON.stringify({ master: 0.4, combat: 2, vehicle: "x", voice: -1 }));
  assert.deepEqual(loadVolume(), {
    master: 0.4,
    combat: 1,
    vehicle: 1,
    voice: 0,
  });
  storage("not json");
  assert.deepEqual(loadVolume(), {
    master: 1,
    combat: 1,
    vehicle: 1,
    voice: 1,
  });
  const values = storage();
  saveVolume({ master: 0.25, combat: 0.5, vehicle: 0.75, voice: 1 });
  assert.equal(
    values.get("tank-volume-v1"),
    JSON.stringify({ master: 0.25, combat: 0.5, vehicle: 0.75, voice: 1 }),
  );
  storage(values.get("tank-volume-v1"));
  assert.equal(loadVolume().vehicle, 0.75);
});

test("one master stage per context feeds the speakers and follows the slider", () => {
  storage();
  setVolume({ master: 0.5, combat: 1, vehicle: 1, voice: 1 });
  const { context, gains } = fakeContext();
  const out = audioOutput(context);
  assert.equal(audioOutput(context), out, "built once per context");
  assert.equal(gains.length, 1);
  assert.equal(gains[0].value, 0.5);
  assert.deepEqual(gains[0].to, [context.destination]);
  setVolume({ ...volume(), master: 0.2 });
  assert.equal(gains[0].value, 0.2);
});

test("each part has its own level ahead of the master", () => {
  storage();
  setVolume({ master: 1, combat: 0.3, vehicle: 0.6, voice: 0.9 });
  const { context, gains } = fakeContext();
  const master = audioOutput(context);
  const combat = audioBus(context, "combat");
  const vehicle = audioBus(context, "vehicle");
  assert.equal(audioBus(context, "combat"), combat);
  assert.notEqual(combat, vehicle);
  assert.equal(gains.length, 3);
  const [out, combatGain, vehicleGain] = gains;
  assert.equal(combatGain.value, 0.3);
  assert.equal(vehicleGain.value, 0.6);
  assert.deepEqual(combatGain.to, [master]);
  assert.deepEqual(out.to, [context.destination]);
  setVolume({ ...volume(), combat: 0 });
  assert.equal(combatGain.value, 0, "muting weapons leaves the engine");
  assert.equal(vehicleGain.value, 0.6);
});

test("a context without gain nodes plays straight to its output", () => {
  const destination = {};
  const bare = { destination } as unknown as BaseAudioContext;
  assert.equal(audioOutput(bare), destination);
  assert.equal(audioBus(bare, "combat"), destination);
});

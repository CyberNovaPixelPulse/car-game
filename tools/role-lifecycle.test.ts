import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import { ArtPreparation } from "../web/tank-art-preparation";
import type { TankState } from "../web/tank-core";
import { TankRoleViews, type RoleViewContext } from "../web/tank-role-views";

const state = {} as TankState; // Only the scene renderer reads this.
const loader: RoleViewContext = { match: Symbol(), role: "loader" };

function fixture(t: TestContext) {
  class Canvas {
    connected = false;
    setAttribute() {}
    remove() {
      this.connected = false;
    }
  }
  for (const name of ["document", "requestAnimationFrame"]) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
  Object.assign(globalThis, {
    document: { createElement: () => new Canvas() },
    requestAnimationFrame: (paint: () => void) => queueMicrotask(paint),
  });

  const scenes: Scene[] = [];
  class Scene {
    assets = new ArtPreparation();
    prepares = 0;
    disposals = 0;
    constructor(readonly canvas: Canvas) {
      scenes.push(this);
      this.assets.manager.itemStart("asset");
    }
    prepare() {
      this.prepares++;
      return this.assets.wait();
    }
    finish() {
      this.assets.manager.itemEnd("asset");
    }
    dispose() {
      this.disposals++;
      this.assets.cancel();
    }
  }
  // Seed only this owner's import cache. Keep the actual loadScenes fast
  // path, role transitions, Three loading barriers and callbacks intact.
  const views = new TankRoleViews();
  Object.assign(views, { interiorClass: Scene, exteriorClass: Scene });
  const callbacks = { onReady: t.mock.fn(), onError: t.mock.fn() };
  const station = {
    dataset: { role: "loader" },
    querySelector() {
      return this;
    },
    prepend(canvas: Canvas) {
      canvas.connected = true;
    },
  } as unknown as HTMLElement;
  return { views, scenes, callbacks, station };
}

test("clearing before the first paint creates no scene or ready vote", async (t) => {
  const { views, scenes, callbacks } = fixture(t);
  const pending = views.prepare(loader, state, callbacks);
  views.clear();
  await pending;
  assert.equal(scenes.length, 0);
  assert.equal(callbacks.onError.mock.callCount(), 0);
  assert.equal(callbacks.onReady.mock.callCount(), 0);
});

test("replacing a pending role ignores stale rejection and late asset completion", async (t) => {
  const { views, scenes, callbacks } = fixture(t);
  const first = views.prepare(loader, state, callbacks);
  await nextTurn();
  const [interior, exterior] = scenes;
  const second = views.prepare(
    { match: Symbol(), role: "driver" },
    state,
    callbacks,
  );
  await first;
  await nextTurn();
  assert.equal(views.preparing, true);
  assert.equal(exterior.prepares, 0);
  interior.finish();
  exterior.finish();
  assert.equal(callbacks.onReady.mock.callCount(), 0);
  scenes[2].finish();
  await second;
  assert.equal(callbacks.onReady.mock.callCount(), 1);
  assert.equal(callbacks.onError.mock.callCount(), 0);
  assert.deepEqual(
    scenes.map((s) => s.disposals),
    [1, 1, 0],
  );
  views.clear();
  assert.equal(scenes[2].disposals, 1);
});

test("exterior asset failure releases both scenes and a clean retry can mount", async (t) => {
  const { views, scenes, callbacks, station } = fixture(t);
  const pending = views.prepare(loader, state, callbacks);
  await nextTurn();
  scenes[0].finish();
  await nextTurn();
  assert.equal(scenes[1].prepares, 1);
  scenes[1].assets.manager.itemError("asset");
  scenes[1].finish();
  await pending;
  assert.equal(views.preparing, false);
  assert.equal(views.mount(loader, station), false);
  assert.equal(callbacks.onError.mock.callCount(), 1);
  assert.equal(callbacks.onReady.mock.callCount(), 0);
  assert.deepEqual(
    scenes.map((s) => s.disposals),
    [1, 1],
  );

  for (let cycle = 0; cycle < 14; cycle++) {
    const retry = views.prepare(loader, state, callbacks);
    await nextTurn();
    const [interior, exterior] = scenes.slice(-2);
    interior.finish();
    exterior.finish();
    await retry;
    assert.equal(views.mount({ ...loader, match: Symbol() }, station), false);
    assert.equal(views.mount(loader, station), true);
    assert.equal(interior.canvas.connected, true);
    assert.equal(exterior.canvas.connected, false);
    views.clear();
    views.clear();
    assert.equal(interior.canvas.connected, false);
  }
  assert.equal(callbacks.onReady.mock.callCount(), 14);
  assert.equal(callbacks.onError.mock.callCount(), 1);
  assert.equal(scenes.length, 30);
  assert.ok(scenes.every((scene) => scene.disposals === 1));
});

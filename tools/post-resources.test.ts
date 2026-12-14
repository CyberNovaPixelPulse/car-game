import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three";
import { PostPipeline } from "../web/tank-post";
import { disposeArt } from "../web/tank-art-materials";

// Execute the installed Three passes, recording draws without a WebGL context.
// This verifies target routing and lifetime, not device memory or pixel output.
function recordingPipeline(occlusion: boolean, float = true) {
  const scene = new THREE.Scene();
  let target: THREE.WebGLRenderTarget | null = null;
  const draws: {
    target: THREE.WebGLRenderTarget | null;
    main: boolean;
    shader?: THREE.ShaderMaterial;
  }[] = [];
  const renderer = {
    outputColorSpace: THREE.SRGBColorSpace,
    extensions: { has: () => float },
    getPixelRatio: () => 1,
    getRenderTarget: () => target,
    setRenderTarget(next: THREE.WebGLRenderTarget | null) {
      target = next;
    },
    getClearColor: () => new THREE.Color(),
    getClearAlpha: () => 1,
    setClearAlpha() {},
    setClearColor() {},
    clear() {},
    render(object: THREE.Object3D) {
      draws.push({
        target,
        main: object === scene && !scene.overrideMaterial,
        shader: object instanceof THREE.Mesh ? object.material : undefined,
      });
    },
  } as unknown as THREE.WebGLRenderer;
  const pipeline = new PostPipeline(
    renderer,
    scene,
    new THREE.PerspectiveCamera(),
    {
      bloom: 0.3,
      radius: 0.32,
      threshold: 1.35,
      occlusion,
    },
  );
  return { pipeline, draws };
}

for (const ao of [false, true]) {
  test(`high-quality scene target routing (GTAO ${ao})`, () => {
    const { pipeline, draws } = recordingPipeline(ao);
    pipeline.configure("high", 1280, 720, 2);
    const targets = new Set<THREE.WebGLRenderTarget>();
    const shaders = new Set<THREE.ShaderMaterial>();
    for (let frame = 0; frame < 4; frame++) {
      draws.length = 0;
      pipeline.render();
      const sceneTarget = draws.find((draw) => draw.main)?.target;
      assert.ok(sceneTarget);
      assert.equal(sceneTarget.samples, 4);
      assert.equal(sceneTarget.depthBuffer, true);
      assert.equal(sceneTarget.texture.type, THREE.HalfFloatType);
      assert.deepEqual([sceneTarget.width, sceneTarget.height], [2560, 1440]);
      const output = draws.at(-1)!;
      assert.equal(output.target, null);
      const bloomTarget = draws.at(-2)!.target;
      assert.ok(bloomTarget);
      assert.equal(output.shader?.uniforms.tDiffuse.value, bloomTarget.texture);
      assert.equal(bloomTarget === sceneTarget, !ao);
      if (ao) {
        assert.equal(bloomTarget.samples, 0);
        assert.equal(bloomTarget.depthBuffer, false);
        assert.equal(bloomTarget.texture.type, THREE.HalfFloatType);
        assert.ok(draws.some((draw) => draw.target?.depthTexture));
      }
      for (const draw of draws) {
        if (draw.target) targets.add(draw.target);
        if (draw.shader) shaders.add(draw.shader);
      }
    }
    assert.equal([...targets].filter((t) => t.samples > 0).length, ao ? 1 : 2);
    const releases = [...targets, ...shaders].map((resource) => {
      let count = 0;
      resource.addEventListener("dispose", () => count++);
      return () => count;
    });
    pipeline.configure("low", 1280, 720, 1);
    pipeline.dispose();
    assert.ok(releases.every((count) => count() === 1));
    draws.length = 0;
    pipeline.render();
    assert.deepEqual(
      draws.map((draw) => draw.target),
      [null],
    );
  });
}

test("no float extension keeps the original non-MSAA fallback and software bypass", () => {
  const { pipeline, draws } = recordingPipeline(false, false);
  pipeline.configure("medium", 1280, 720, 1);
  pipeline.render();
  assert.equal(draws.find((draw) => draw.main)?.target?.samples, 0);
  pipeline.configure("high", 1280, 720, 1, true);
  draws.length = 0;
  pipeline.render();
  assert.deepEqual(
    draws.map((draw) => draw.target),
    [null],
  );
  pipeline.dispose();
});

test("both objective rings release shared line art exactly once", () => {
  const geometry = new THREE.BufferGeometry();
  const material = new THREE.LineBasicMaterial();
  const group = new THREE.Group();
  group.add(
    new THREE.LineLoop(geometry, material),
    new THREE.LineLoop(geometry, material),
  );
  let geometryReleases = 0,
    materialReleases = 0;
  geometry.addEventListener("dispose", () => geometryReleases++);
  material.addEventListener("dispose", () => materialReleases++);
  disposeArt(group);
  assert.equal(geometryReleases, 1);
  assert.equal(materialReleases, 1);
});

test("scene-local materials release once without touching the source or another renderer", async () => {
  const { SceneAmmo } = await import("../web/tank-ammo-art");
  const source = new THREE.Group();
  const map = new THREE.Texture();
  const paint = new THREE.MeshStandardMaterial({ map });
  const geometry = new THREE.BoxGeometry();
  const piece = new THREE.Group();
  piece.name = "case_spent";
  piece.add(
    new THREE.Mesh(geometry, paint),
    new THREE.Mesh(geometry, [paint, paint]),
  );
  source.add(piece);
  let sharedReleases = 0;
  for (const shared of [map, paint, geometry])
    shared.addEventListener("dispose", () => sharedReleases++);
  const other = new SceneAmmo();
  const get = (owner: InstanceType<typeof SceneAmmo>) =>
    owner.piece("case_spent", source)!.children[0] as THREE.Mesh<
      THREE.BoxGeometry,
      THREE.MeshStandardMaterial
    >;
  const retained = get(other).material;
  let retainedReleases = 0;
  retained.addEventListener("dispose", () => retainedReleases++);
  for (let cycle = 0; cycle < 14; cycle++) {
    const scene = new SceneAmmo();
    const copy = get(scene);
    assert.notEqual(copy.material, paint);
    assert.notEqual(copy.material, retained);
    assert.equal(copy.geometry, geometry);
    assert.equal(copy.material.map, map);
    assert.equal(get(scene).material, copy.material);
    const multi = copy.parent!.children[1] as THREE.Mesh;
    assert.ok(Array.isArray(multi.material));
    assert.ok(multi.material.every((m) => m === copy.material));
    let count = 0;
    copy.material.addEventListener("dispose", () => count++);
    scene.dispose();
    scene.dispose();
    assert.equal(count, 1);
  }
  assert.equal(retainedReleases, 0);
  other.dispose();
  assert.equal(retainedReleases, 1);
  assert.equal(sharedReleases, 0);
});

test("the paired arms and their enclosing scene release each local resource once", async () => {
  const { LoaderHands } = await import("../web/tank-loader-hands");
  const hands = new LoaderHands();
  const local = new Set<THREE.Material | THREE.BufferGeometry>();
  hands.group.traverse((node) => {
    if (node instanceof THREE.Mesh) {
      local.add(node.geometry);
      local.add(node.material);
    }
  });
  const counts = [...local].map((resource) => {
    let count = 0;
    resource.addEventListener("dispose", () => count++);
    return () => count;
  });
  assert.ok(counts.length > 0);
  hands.dispose();
  hands.dispose();
  disposeArt(hands.group);
  assert.equal(hands.group.children.length, 0);
  assert.ok(counts.every((count) => count() === 1));
});

for (const level of ["hill", "bocage"]) {
  test(`${level} releases partial and late assets on failure before scene exit`, async (t) => {
    const build =
      level === "hill"
        ? (await import("../web/hill192-environment")).buildHill192
        : (await import("../web/bocage-environment")).buildBocage;
    const { GLTFLoader } = await import("three/addons/loaders/GLTFLoader.js");
    const released = new Set<THREE.Texture | THREE.BufferGeometry>();
    let events = 0;
    function track<T extends THREE.Texture | THREE.BufferGeometry>(
      resource: T,
    ) {
      resource.addEventListener("dispose", () => {
        events++;
        released.add(resource);
      });
      return resource;
    }
    const early = track(new THREE.Texture());
    const late = track(new THREE.Texture());
    let resolveLate!: (texture: THREE.Texture) => void;
    const pending = new Promise<THREE.Texture>(
      (resolve) => (resolveLate = resolve),
    );
    let textures = 0;
    t.mock.method(THREE.TextureLoader.prototype, "loadAsync", async () => {
      textures++;
      if (textures === 1) return early;
      if (textures === 2) throw new Error("decode failed");
      return textures === 3 ? pending : new THREE.Texture();
    });
    t.mock.method(GLTFLoader.prototype, "loadAsync", async () => {
      const scene = new THREE.Group();
      scene.add(new THREE.Mesh(track(new THREE.BoxGeometry())));
      return { scene };
    });
    t.mock.method(globalThis, "fetch", async () => Response.json({}));
    const warn = t.mock.method(console, "warn", () => {});
    const scene = new THREE.Scene();
    const manager = new THREE.LoadingManager();
    const finished = t.mock.fn();
    manager.onLoad = finished;
    const cancelled = new AbortController();
    cancelled.abort();
    assert.equal(await build(scene, cancelled.signal, manager).ready, false);
    assert.equal(textures, 0);
    const controller = new AbortController();
    assert.equal(await build(scene, controller.signal, manager).ready, false);
    assert.equal(warn.mock.callCount(), 1);
    assert.equal(finished.mock.callCount(), 1);
    assert.ok(released.has(early));
    assert.equal(released.size, level === "hill" ? 3 : 1);
    assert.equal(released.has(late), false);
    resolveLate(late);
    await new Promise((resolve) => setImmediate(resolve));
    controller.abort();
    assert.ok(released.has(late));
    assert.equal(scene.children.length, 0);
    assert.equal(events, released.size);
  });
}

test("an unsuccessful shared model is retried once for concurrent scene owners", async (t) => {
  const { GLTFLoader } = await import("three/addons/loaders/GLTFLoader.js");
  const { loadAmmo } = await import("../web/tank-ammo-art");
  let calls = 0;
  const scene = new THREE.Group();
  t.mock.method(GLTFLoader.prototype, "loadAsync", async () => {
    if (++calls === 1) throw new Error("offline");
    return { scene };
  });
  t.mock.method(console, "warn", () => {});
  const done = t.mock.fn();
  const manager = new THREE.LoadingManager(done);
  assert.equal(await loadAmmo(manager), null);
  const second = new THREE.LoadingManager(done);
  const retry = loadAmmo(manager);
  assert.equal(loadAmmo(second), retry);
  assert.equal(await retry, scene);
  assert.equal(await loadAmmo(second), scene);
  assert.equal(calls, 2);
  assert.equal(done.mock.callCount(), 3);
});

test("vehicle preload retries only a failed kind and retains at most the three source models", async (t) => {
  const { GLTFLoader } = await import("three/addons/loaders/GLTFLoader.js");
  const { preloadVehicles } = await import("../web/tank-vehicle-model");
  const calls = new Map<string, number>();
  let invalidDisposals = 0;
  t.mock.method(console, "warn", () => {});
  t.mock.method(GLTFLoader.prototype, "loadAsync", async (path: string) => {
    const attempt = (calls.get(path) ?? 0) + 1;
    calls.set(path, attempt);
    const scene = new THREE.Group();
    const tank = new THREE.Mesh(
      new THREE.BoxGeometry(),
      new THREE.MeshStandardMaterial(),
    );
    tank.name = "tank";
    scene.add(tank);
    if (path.endsWith("sherman.glb") && attempt === 1) {
      tank.geometry.addEventListener("dispose", () => invalidDisposals++);
    } else {
      tank.userData.track_path = [0, 0, 0, 1, 1, 1];
    }
    return { scene };
  });
  const { ArtPreparation } = await import("../web/tank-art-preparation");
  for (let i = 0; i < 14; i++) {
    const owner = new ArtPreparation();
    preloadVehicles(owner.manager);
    preloadVehicles(owner.manager);
    await owner.wait();
  }
  assert.equal(invalidDisposals, 1);
  assert.deepEqual([...calls.values()].sort(), [1, 1, 2]);
});

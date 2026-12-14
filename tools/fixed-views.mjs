// Isolated visual comparisons only. Never include these hooks in a build,
// a performance run, or a normal gameplay regression.
export function patchFixedViews(js) {
  const start =
    /for\(const\[\w+,\w+\]of this\.targetMeshes\)\w+\.weapon\.targets\.some/g;
  const end = "this.wideField?.art.cull?.(this.camera),this.post.render()";
  const matches = [...js.matchAll(start)];
  if (
    matches.length !== 1 ||
    js.split(end).length !== 2 ||
    matches[0].index >= js.indexOf(end) ||
    js.includes("window.__qaLens")
  )
    throw new Error(
      "Unexpected scene bundle. Inspect the camera and culling order.",
    );
  const state = matches[0][0].split(")")[1].split(".")[0];
  return js
    .replace(
      matches[0][0],
      `window.__qaLens(this,${state},false);${matches[0][0]}`,
    )
    .replace(
      end,
      end.replace(
        "this.post.render()",
        `window.__qaLens(this,${state},true),this.post.render()`,
      ),
    );
}

export function viewPlan(map) {
  if (!["hill", "village"].includes(map))
    throw new Error("Expected hill or village");
  return [
    { frame: 180, label: "近景材質" },
    { frame: 360, label: "中景遮擋" },
    { frame: 480, label: "遠景輪廓" },
    { frame: 600, label: "動態陰影 A" },
    { frame: 630, label: "動態陰影 B" },
    ...Array.from({ length: 9 }, (_, i) => ({
      frame: 760 + i,
      label: "車模分級 " + i,
    })),
    ...Array.from({ length: map === "hill" ? 16 : 0 }, (_, i) => ({
      frame: 1040 + i,
      label: "地形分級 " + i,
    })),
  ];
}

// Serialize this function alone into the preview, before the game's module.
// No writes to the simulation, level, visibility, materials, lights or LOD.
export function installFixedViews(map) {
  if (!["hill", "village"].includes(map))
    throw new Error("Expected hill or village");
  const hill = map === "hill";
  let anchor, tile, pose;
  window.__qaLens = (scene, state, after) => {
    const frame = window.qaFrame;
    if (scene.view !== "gunner" || !Number.isInteger(frame) || frame < 1)
      return;
    const camera = scene.camera;
    if (after) {
      const view = {
        map,
        frame,
        time: state.time,
        kind: pose.kind,
        eye: camera.position.toArray(),
        orientation: camera.quaternion.toArray(),
        fov: camera.fov,
        aspect: camera.aspect,
        exposure: scene.renderer.toneMappingExposure,
        quality: scene.quality,
        width: scene.canvas.width,
        height: scene.canvas.height,
      };
      if (pose.kind === "model") {
        const model = scene.enemyModels.get(pose.id);
        view.lod = {
          id: pose.id,
          distance: pose.distance,
          near: model?.detail?.near.filter((m) => m.visible).length ?? 0,
          far: model?.detail?.far.filter((m) => m.visible).length ?? 0,
        };
      }
      if (pose.kind === "terrain") {
        const box = tile.geometry.boundingBox;
        view.lod = {
          min: box.min.toArray(),
          max: box.max.toArray(),
          distance: box.distanceToPoint(camera.position),
          indices: tile.geometry.index.count,
        };
      }
      window.qaView = view;
      return;
    }
    pose = { kind: "native" };
    const { x, z, y = 0 } = state.tank;
    function look(kind, eye, point) {
      pose = { kind };
      camera.position.set(...eye);
      camera.lookAt(...point);
    }
    if (frame === 180) {
      look("near", [x + 4.9, y + 2.1, z + 2.6], [x, y + 1.5, z]);
    } else if (frame === 360) {
      // A building corner against other roofs and the treeline.
      const t = state.weapon.targets[0];
      if (t) {
        const h = t.y ?? 0;
        if (hill) look("middle", [-106, h + 4, -96], [-84, h + 2, -72]);
        else look("middle", [7, h + 3, -22], [20, h + 3, -51]);
      }
    } else if (frame === 480) {
      look("far", [x, y + 20, z], [x, y + 6, z + (hill ? 130 : -130)]);
    } else if (frame >= 600 && frame <= 630) {
      if (!anchor || frame === 600)
        anchor = [
          [x + 12, y + 10, z + 4],
          [x, y, z],
        ];
      look("shadow", ...anchor);
    } else if (frame >= 760 && frame <= 768) {
      const t = state.weapon.targets[0];
      if (t) {
        const h = t.y ?? 0;
        const distance = 27 + (frame - 760) * 0.25;
        look(
          "model",
          [t.x, h + 6, t.z + (hill ? -1 : 1) * distance],
          [t.x, h + 1.5, t.z],
        );
        pose.id = t.id;
        pose.distance = Math.hypot(
          t.x - camera.position.x,
          t.z - camera.position.z,
        );
      }
    } else if (hill && frame >= 1040 && frame <= 1055) {
      if (!tile)
        scene.scene.traverse((mesh) => {
          if (mesh.name !== "HillTerrain" || !mesh.geometry?.boundingBox)
            return;
          const { min, max } = mesh.geometry.boundingBox;
          if (min.x <= -110 && max.x > -110 && min.z <= -75 && max.z > -75)
            tile = mesh;
        });
      if (tile) {
        const { min, max } = tile.geometry.boundingBox;
        const d = [
          74, 80, 83, 83.5, 83.9, 84.1, 84.5, 85, 82, 79, 77, 76.5, 76.1, 75.9,
          75.5, 75,
        ][frame - 1040];
        const cx = (min.x + max.x) / 2;
        look(
          "terrain",
          [cx, max.y + 24, min.z - Math.sqrt(d * d - 24 * 24)],
          [cx, (min.y + max.y) / 2, (min.z + max.z) / 2],
        );
      }
    }
  };
}

// Compare recorded metadata, independently of the human review of the images.
// A missing visual, an unready worker or identical fallback geometry must not
// look like a successful matched pair.
export function checkFixedViews(map, baseViews, candidateViews) {
  const problems = [];
  const baseline = new Map();
  const finite = (array, n) =>
    Array.isArray(array) && array.length === n && array.every(Number.isFinite);
  const equal = (left, right) =>
    Number.isFinite(left) &&
    Number.isFinite(right) &&
    Math.abs(left - right) < 1e-7;
  const samePose = (a, b) =>
    a.eye.every((x, i) => equal(x, b.eye[i])) &&
    a.orientation.every((x, i) => equal(x, b.orientation[i]));
  for (const [index, views] of [baseViews, candidateViews].entries()) {
    let shadow, id, full, reduced, bounds;
    const seen = new Map();
    for (const view of views) {
      if (!view || !Number.isInteger(view.frame)) continue;
      if (seen.has(view.frame))
        problems.push(`${index}/${view.frame}: duplicate`);
      seen.set(view.frame, view);
    }
    for (const { frame } of viewPlan(map)) {
      const key = `${index}/${frame}`;
      const view = seen.get(frame);
      const kind =
        frame === 180
          ? "near"
          : frame === 360
            ? "middle"
            : frame === 480
              ? "far"
              : frame < 760
                ? "shadow"
                : frame < 1040
                  ? "model"
                  : "terrain";
      if (
        !view ||
        view.kind !== kind ||
        view.map !== map ||
        !["high", "medium", "low"].includes(view.quality) ||
        !finite(view.eye, 3) ||
        !finite(view.orientation, 4) ||
        !Number.isFinite(view.time) ||
        ![view.fov, view.aspect, view.exposure, view.width, view.height].every(
          (n) => Number.isFinite(n) && n > 0,
        )
      ) {
        problems.push(key + ": missing or invalid view");
        continue;
      }
      if (!index) baseline.set(frame, view);
      else {
        const before = baseline.get(frame);
        if (
          !before ||
          !samePose(before, view) ||
          before.quality !== view.quality ||
          !["fov", "aspect", "exposure", "width", "height", "time"].every(
            (field) => equal(before[field], view[field]),
          )
        )
          problems.push(key + ": camera, settings or time differ");
        if (before && ["model", "terrain"].includes(kind)) {
          const fields =
            kind === "model"
              ? ["distance", "near", "far", "id"]
              : ["distance", "indices"];
          if (
            !fields.every((field) =>
              equal(before.lod?.[field], view.lod?.[field]),
            ) ||
            (kind === "terrain" &&
              ["min", "max"].some(
                (field) =>
                  JSON.stringify(before.lod?.[field]) !==
                  JSON.stringify(view.lod?.[field]),
              ))
          )
            problems.push(key + ": different LOD evidence");
        }
      }
      if (kind === "shadow") {
        if (shadow && (!samePose(shadow, view) || shadow.time >= view.time))
          problems.push(
            key + ": shadow pair not locked or time did not advance",
          );
        shadow = view;
      }
      const lod = view.lod;
      if (kind === "model") {
        const near = frame < 764;
        if (
          !lod ||
          !Number.isInteger(lod.id) ||
          (id !== undefined && lod.id !== id) ||
          !equal(lod.distance, 27 + (frame - 760) * 0.25) ||
          !(lod[near ? "near" : "far"] > 0 && lod[near ? "far" : "near"] === 0)
        )
          problems.push(key + ": expected vehicle detail switch at 28 m");
        id = lod?.id;
      }
      if (kind === "terrain") {
        const expected = [
          74, 80, 83, 83.5, 83.9, 84.1, 84.5, 85, 82, 79, 77, 76.5, 76.1, 75.9,
          75.5, 75,
        ];
        if (
          !lod ||
          !Number.isInteger(lod.indices) ||
          lod.indices <= 0 ||
          !finite(lod.min, 3) ||
          !finite(lod.max, 3) ||
          !equal(lod.distance, expected[frame - 1040])
        ) {
          problems.push(key + ": missing terrain measurement");
          continue;
        }
        const current = JSON.stringify([lod.min, lod.max]);
        if (bounds && current !== bounds)
          problems.push(key + ": different terrain tile");
        bounds = current;
        const low = frame >= 1045 && frame <= 1052;
        if (low) reduced ??= lod.indices;
        else full ??= lod.indices;
        if (
          lod.indices !== (low ? reduced : full) ||
          (low && !(reduced < full))
        )
          problems.push(key + ": expected terrain switch at 84/76 m");
      }
    }
  }
  return problems;
}

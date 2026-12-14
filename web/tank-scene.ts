import { Rubble } from "./tank-rubble";
import { activeField } from "./tank-structures";
import * as THREE from "three";
import { PostPipeline } from "./tank-post";
import { STILL_HEAD } from "./tank-camera-motion";
import { applyHeadOffset, headStamp } from "./tank-head-camera";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";
import { BATTLEFIELD, type TankState } from "./tank-core";
import type { TankBattlefield } from "./tank-occupation";
import { terrainSegmentHit } from "./tank-terrain";
import { restingHullPitch, restingHullRoll } from "./tank-suspension";
import { boxHit } from "./tank-weapons";
import {
  VehicleModel,
  preloadVehicles,
  noteRenderer,
} from "./tank-vehicle-model";
import { M2Mount } from "./tank-m2-mount";
import type { buildHill192 } from "./hill192-environment";

import { occupationMap } from "./occupation-maps";
import { buildNormandy } from "./tank-environment";
import { ArtPreparation, finishPreparation } from "./tank-art-preparation";
import { disposeArt } from "./tank-art-materials";
import { SmokeScene } from "./tank-smoke-scene";
import { MuzzleFlash } from "./tank-muzzle-flash";
import {
  PlayerCannonBlast,
  CANNON_BLAST_SECONDS,
  cannonShotAge,
} from "./tank-cannon-blast";
import { BattleEffects } from "./tank-battle-effects";
import { charLevel, heatLevel } from "./tank-wreck";
import { ShellFlights } from "./tank-shell-flights";
import { FIRING_FEEDBACK } from "./tank-settings";
import { battleProjection, battleView, gunLine } from "./tank-battle-view";
import { buildDriverArmour } from "./tank-driver-armour";
import { DriverCockpit } from "./tank-driver-cockpit";
import { DRIVER_VIEW } from "./tank-driver-view";
import { scenePixelRatio, type SceneQuality } from "./tank-scene-quality";

/** Metres from the eye within which an enemy tank keeps full detail. */
const LOD_RANGE = 28;

/** Role-specific exterior presentation; authority alone moves the shared hull. */
export class TankScene {
  private renderer!: THREE.WebGLRenderer;
  private warmPrograms?: { finish(): void; dispose(): void };
  private disposed = false;
  private sky?: THREE.DataTexture;
  private post!: PostPipeline;
  private software = false;
  private rubble = new Rubble();
  private lastVisual = "";
  private lastShadow = "";
  private lastDraw = -Infinity;
  private scene = new THREE.Scene();
  private smoke = new SmokeScene(this.scene);
  private cannonBlast!: PlayerCannonBlast;
  private effects!: BattleEffects;
  private mgFlash!: MuzzleFlash;
  /** The loader's M2 on its cradle; it bucks back with every round. */
  private m2?: M2Mount;
  /** Strength of recoil and hit shake, from the crew's 鏡頭震動 settings. */
  private shakeScale = 1;
  private enemyFlashes = new Map<number, MuzzleFlash>();
  private camera = new THREE.PerspectiveCamera(65, 1, 0.1, 180);
  private mount = new THREE.Group();
  private sightDirection = new THREE.Vector3();
  private sight?: HTMLElement;
  private frozenFrame = false;
  private assets = new ArtPreparation(() => {
    this.lastVisual = "";
    this.lastShadow = "";
  });
  private environment = new AbortController();
  private fieldPrepared = false;
  private landscape?:
    | typeof import("./hill192-environment")
    | typeof import("./bocage-environment");
  /** A large occupation map: its sun and shadow map follow our tank. */
  private groundTerrain?: TankBattlefield["terrain"];
  private wideField?: {
    name: string;
    art: Omit<ReturnType<typeof buildHill192>, "setQuality" | "cull"> & {
      cull?(camera: THREE.PerspectiveCamera): void;
      setQuality?(quality: SceneQuality): void;
    };
    sun: readonly number[];
  };
  private sun!: THREE.DirectionalLight;
  private player!: VehicleModel;
  private width = 0;
  private height = 0;
  private tank!: THREE.Group;
  private turret!: THREE.Group;
  private elevation!: THREE.Group;
  private observer?: ResizeObserver;
  private targetMeshes = new Map<number, THREE.Group>();
  private enemyModels = new Map<number, VehicleModel>();
  private shells!: ShellFlights;
  private lensSize = new THREE.Vector2();
  /** Instruments, levers and pedals under the driver's slit. */
  private cockpit?: DriverCockpit;
  constructor(
    private canvas: HTMLCanvasElement,
    private view: "gunner" | "machine-gun" | "driver" = "gunner",
    private quality: SceneQuality = "medium",
  ) {
    try {
      this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
      this.build();
    } catch (error) {
      this.dispose();
      throw error;
    }
  }
  private build() {
    this.cannonBlast = new PlayerCannonBlast(this.scene, this.assets.manager);
    this.effects = new BattleEffects(
      this.scene,
      this.quality,
      this.assets.manager,
    );
    this.shells = new ShellFlights(this.scene, this.assets.manager);
    this.mgFlash = new MuzzleFlash(this.scene, 0.22);
    const software = (this.software = noteRenderer(this.renderer));
    // Hot things bloom; tone mapping waits for the end of the pipeline.
    this.post = new PostPipeline(this.renderer, this.scene, this.camera, {
      bloom: 0.3,
      radius: 0.32,
      threshold: 1.35,
    });
    preloadVehicles(this.assets.manager);
    this.player = new VehicleModel("sherman", this.assets.manager);
    this.tank = this.player.root;
    this.turret = this.player.turret;
    this.elevation = this.player.elevation;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.98;
    this.scene.background = new THREE.Color(0xb9c7c7);
    this.scene.fog = new THREE.Fog(0xb9c7c7, 65, 190);
    this.scene.add(new THREE.HemisphereLight(0xd9e3e9, 0x64654c, 1.25));
    const sun = (this.sun = new THREE.DirectionalLight(0xffefd6, 2.3));
    sun.position.set(-25, 40, 15);
    sun.castShadow = true;
    // Baked tank detail needs a finer shadow map on the target discrete GPU;
    // a software rasteriser keeps the old coarse map (and procedural tanks).
    const shadow = software ? 512 : 2048;
    sun.shadow.mapSize.set(shadow, shadow);
    Object.assign(sun.shadow.camera, {
      left: -48,
      right: 48,
      top: 48,
      bottom: -48,
      far: 110,
    });
    this.scene.add(sun);
    new HDRLoader(this.assets.manager).load(
      "/art/sky/kloofendal_48d_partly_cloudy_puresky_1k.hdr",
      (texture) => {
        if (this.disposed) {
          texture.dispose();
          return;
        }
        texture.mapping = THREE.EquirectangularReflectionMapping;
        this.sky = texture;
        this.scene.background = texture;
        this.scene.environment = texture;
        this.scene.environmentIntensity = 0.35;
        this.scene.backgroundIntensity = 0.8;
      },
    );
    this.scene.add(this.tank);
    this.scene.add(this.mount);
    if (this.view === "driver") {
      buildDriverArmour(this.camera);
      this.cockpit = new DriverCockpit();
      this.scene.add(this.camera);
    }
    if (this.view === "machine-gun") {
      this.m2 = new M2Mount(
        this.camera,
        this.assets.manager,
        () => this.disposed,
      );
      this.scene.add(this.camera);
    }
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(this.canvas);
    this.resize();
  }
  private sightPoint = new THREE.Vector3();

  /**
   * The gunner watches from the commander's hatch, so his crosshair is not
   * the middle of the screen: it is drawn where the 75 mm's bore line meets
   * the first wall, enemy tank or ground, as the host's shell will.
   */
  private aimSight(state: TankState) {
    if (this.view !== "gunner") return;
    this.sight ??=
      this.canvas.parentElement?.querySelector<HTMLElement>(".sight") ??
      undefined;
    const sight = this.sight;
    if (!sight?.isConnected) {
      this.sight = undefined;
      return;
    }
    const line = gunLine(state.tank, state.turret);
    const field: TankBattlefield = state.occupation
      ? activeField(
          occupationMap(state.occupation.levelId).level.battlefield,
          state.weapon.structures,
        )
      : activeField(BATTLEFIELD, state.weapon.structures);
    const reach = 250;
    const from = [line.x, line.y, line.z];
    const to = [
      line.x + line.dx * reach,
      line.y + line.dy * reach,
      line.z + line.dz * reach,
    ];
    let hit = (terrainSegmentHit(field.terrain, from, to) ?? 1) * reach;
    for (const box of [
      ...field.cover,
      ...state.weapon.targets.filter((t) => t.hp > 0),
    ]) {
      const base = "y" in box ? (box.y ?? 0) : 0;
      const f = boxHit(
        from,
        to,
        [box.x - box.width / 2, base, box.z - box.depth / 2],
        [box.x + box.width / 2, base + box.height, box.z + box.depth / 2],
      );
      if (f !== undefined) hit = Math.min(hit, f * reach);
    }
    const p = this.sightPoint
      .set(
        line.x + line.dx * hit,
        line.y + line.dy * hit,
        line.z + line.dz * hit,
      )
      .project((this.camera.updateMatrixWorld(), this.camera));
    if (p.z > 1 || Math.abs(p.x) > 1.1 || Math.abs(p.y) > 1.1) {
      sight.style.visibility = "hidden";
      return;
    }
    sight.style.visibility = "";
    sight.style.left = `${50 + p.x * 50}%`;
    sight.style.top = `${50 - p.y * 50}%`;
  }

  /** Recoil and hit shake strength, 0 to 1 (the 鏡頭震動 settings). */
  setShake(scale: number) {
    if (scale !== this.shakeScale) this.lastVisual = "";
    this.shakeScale = scale;
    this.effects.setShake(scale);
  }

  /** The loader has just taken the machine gun again: he racks it. */
  takeGun() {
    this.m2?.rack();
    this.lastVisual = "";
  }

  setQuality(quality: SceneQuality) {
    if (this.quality === quality) return;
    this.quality = quality;
    this.wideField?.art.setQuality?.(quality);
    this.resize(true);
  }
  private resize(force = false) {
    // Hidden/detached retained canvases keep their real buffer. Never reallocate at 1px.
    const w = this.canvas.clientWidth,
      h = this.canvas.clientHeight;
    const width = w || this.width || 1024,
      height = h || this.height || 576;
    if (!force && width === this.width && height === this.height) return;
    this.width = width;
    this.height = height;
    const ratio = scenePixelRatio(width, height, this.quality);
    this.renderer.setDrawingBufferSize(width, height, ratio);
    this.post?.configure(this.quality, width, height, ratio, this.software);
    this.camera.aspect = width / height;
    this.camera.fov = THREE.MathUtils.radToDeg(
      battleProjection(this.view, this.camera.aspect).verticalFov,
    );
    this.camera.updateProjectionMatrix();
    this.lastVisual = "";
  }
  private prepareField(state: TankState) {
    if (this.fieldPrepared) return;
    this.fieldPrepared = true;
    const levelId = state.occupation?.levelId;
    if (levelId) {
      const hill = levelId === "hill-192";
      this.groundTerrain = occupationMap(levelId).level.battlefield.terrain;
      const landscape = this.landscape!;
      const light =
        "buildHill192" in landscape
          ? landscape.HILL_192_LIGHT
          : landscape.BOCAGE_LIGHT;
      this.wideField = {
        name: hill ? "192 高地" : "樹籬村莊",
        art:
          "buildHill192" in landscape
            ? landscape.buildHill192(
                this.scene,
                this.environment.signal,
                this.assets.manager,
                this.quality,
              )
            : landscape.buildBocage(
                this.scene,
                this.environment.signal,
                this.assets.manager,
              ),
        sun: light.sun,
      };
      this.scene.fog = hill
        ? new THREE.Fog(0xb9c2bf, 162, 715)
        : new THREE.Fog(0xbcc6c4, 140, 520);
      this.scene.backgroundRotation.y = light.skyYaw;
      this.scene.environmentRotation.y = light.skyYaw;
      this.sun.intensity = 1.24;
      this.sun.color.setHex(0xffedce);
      this.sun.shadow.normalBias = 0.025;
      this.sun.shadow.radius = 2;
      this.camera.far = 740;
      this.camera.updateProjectionMatrix();
      this.scene.add(this.sun.target);
    } else {
      buildNormandy(this.scene, this.environment.signal, this.assets.manager);
    }
  }
  async prepare(state: TankState) {
    if (state.occupation) {
      this.landscape =
        state.occupation.levelId === "hill-192"
          ? await import("./hill192-environment")
          : await import("./bocage-environment");
      if (this.disposed) throw new Error("視野準備已取消。");
    }
    this.prepareField(state);
    await this.assets.wait();
    if (this.wideField && !(await this.wideField.art.ready))
      throw new Error(`無法載入${this.wideField.name}場景，請重試準備。`);
    if (this.disposed) throw new Error("視野準備已取消。");
    this.render(state); // Instantiate authority-provided vehicle art, without advancing any rules.
    await this.assets.wait();
    if (this.disposed) throw new Error("視野準備已取消。");
    if (
      !this.software &&
      this.landscape &&
      "warmHillPrograms" in this.landscape
    ) {
      this.warmPrograms ??= this.landscape.warmHillPrograms(
        this.renderer,
        this.scene,
        this.camera,
        this.sun,
        () => this.quality !== "low",
      );
    }
    await this.renderer.compileAsync(this.scene, this.camera);
    if (this.disposed) throw new Error("視野準備已取消。");
    this.warmPrograms?.finish();
    this.lastVisual = "";
    this.render(state);
    await finishPreparation(this.renderer, () => this.disposed);
  }
  /** `held` are this client's held keys; only the driver's cockpit reads them. */
  render(state: TankState, offset = STILL_HEAD, held = 0, frozen = false) {
    // Only a locally paused session is frozen. A reconnect can still receive
    // snapshots. Resizing, a quality change and late assets clear lastVisual.
    if (frozen && this.frozenFrame && this.lastVisual) return;
    if (frozen !== this.frozenFrame) this.lastVisual = "";
    this.frozenFrame = frozen;
    this.prepareField(state);
    const t = state.tank;
    const height = t.y ?? 0;
    this.cockpit?.present(state, held, performance.now() / 1000);
    // Render state is a local GPU concern. Simulation/network clocks keep running at full cadence.
    const pose = [
      t.x,
      height,
      t.z,
      t.yaw,
      t.pitch,
      t.roll,
      state.turret.yaw,
      state.turret.pitch,
      ...state.weapon.structures.map((m) => m.id + ":" + m.damage),
      ...state.weapon.targets.flatMap((e) => [
        e.id,
        e.x,
        e.z,
        e.yaw,
        e.turretYaw,
        e.hp > 0,
      ]),
    ].join(":");
    const shotAge = cannonShotAge(state);
    const animated =
      state.weapon.structures.some((m) => state.time - m.at <= 5) ||
      state.weapon.smoke.some((c) => state.time < c.until) ||
      state.weapon.impacts.length > 0 ||
      shotAge < CANNON_BLAST_SECONDS ||
      state.time < state.weapon.mg.flashUntil ||
      state.weapon.targets.some((e) => state.time < e.flashUntil) ||
      state.weapon.targets.some((e) => e.hp <= 0) ||
      this.effects.busy ||
      Boolean(this.cockpit?.busy) ||
      Boolean(this.m2?.busy(state));
    const aimState =
      this.view === "machine-gun" ? state.weapon.mg : state.turret;
    const visual = [
      pose,
      headStamp(offset),
      aimState.yaw,
      aimState.pitch,
      state.weapon.targets.map((e) => e.phase).join(),
      state.weapon.projectiles.map((p) => [p.id, p.x, p.y, p.z].join()).join(),
      state.battle.projectiles.map((p) => [p.id, p.x, p.y, p.z].join()).join(),
      state.weapon.mg.tracers.map((p) => p.id).join(),
      (state.weapon.bow?.tracers ?? []).map((p) => p.id).join(),
      state.weapon.shotsFired,
      state.battle.lastHitAt,
      animated ? state.time : 0,
      this.cockpit?.pose ?? "",
    ].join("|");
    const now = performance.now();
    // A periodic quiet refresh admits asynchronous texture completions without a global loader hook.
    if (visual === this.lastVisual && now - this.lastDraw < 250) return;
    if (pose !== this.lastShadow) {
      this.renderer.shadowMap.needsUpdate = true;
      this.lastShadow = pose;
    }
    this.lastVisual = visual;
    this.lastDraw = now;
    // The gunner sees our own hull from his hatch, the loader from the roof;
    // the loader's first-person .50 stands in for the one on the model.
    const roof = this.view === "machine-gun";
    this.tank.visible = this.view === "gunner" || roof;
    this.player.roofGun.visible = !roof;
    this.player.animate(t.x, t.z, t.yaw);
    const fired =
      shotAge < CANNON_BLAST_SECONDS ? state.weapon.lastShotPose : undefined;
    // Sample the model's own pivots at fire time, then draw it at the current pose.
    this.posePlayer(
      fired?.x ?? t.x,
      fired?.z ?? t.z,
      fired ? (fired.y ?? 0) : height,
      fired?.hullYaw ?? t.yaw,
      fired?.turretYaw ??
        (fired ? fired.yaw - fired.hullYaw : state.turret.yaw),
      fired?.turretPitch ?? fired?.pitch ?? state.turret.pitch,
      fired ? fired.hullPitch : t.pitch,
      fired ? fired.hullRoll : t.roll,
    );
    this.cannonBlast.present(
      this.player.muzzle,
      state.weapon.shotsFired,
      shotAge,
    );
    if (fired)
      this.posePlayer(
        t.x,
        t.z,
        height,
        t.yaw,
        state.turret.yaw,
        state.turret.pitch,
        t.pitch,
        t.roll,
      );
    const view = battleView(
      t,
      this.view === "machine-gun"
        ? { ...state.weapon.mg, turretYaw: state.turret.yaw }
        : state.turret,
      this.view,
    );
    this.camera.position.set(view.x, view.y, view.z);
    // Yaw, then pitch, then roll about the line of sight, the hull's own
    // "YXZ" order, so the horizon leans and climbs with the ground. The
    // driver's camera is fixed to the hull and looks down to his controls.
    this.camera.rotation.set(view.pitch, -view.yaw, view.roll, "YXZ");
    if (this.view === "driver") this.camera.rotateX(-DRIVER_VIEW.cameraPitch);
    if (this.wideField) {
      const [east, up, south] = this.wideField.art.sun ?? this.wideField.sun;
      this.sun.position.set(
        t.x + east * 68,
        height + up * 68,
        t.z + south * 68,
      );
      this.sun.target.position.set(t.x, height, t.z);
      this.wideField.art.update(t.x, t.z, state.occupation?.stage);
    }
    this.rubble.update(
      this.scene,
      state.occupation
        ? occupationMap(state.occupation.levelId).level.battlefield
        : BATTLEFIELD,
      state.weapon.structures,
      state.time,
    );
    this.mount.position.copy(this.camera.position);
    this.mount.quaternion.copy(this.camera.quaternion);
    this.camera.getWorldDirection(this.sightDirection);
    applyHeadOffset(this.camera, offset, this.view === "driver");
    if (this.view === "machine-gun") {
      this.sight ??=
        this.canvas.parentElement?.querySelector<HTMLElement>(".sight") ??
        undefined;
      if (this.sight) {
        // Project a direction, independent of range or obscured geometry.
        this.sightDirection.add(this.camera.position);
        this.camera.updateMatrixWorld();
        this.sightDirection.project(this.camera);
        this.sight.style.left = `${50 + this.sightDirection.x * 50}%`;
        this.sight.style.top = `${50 - this.sightDirection.y * 50}%`;
      }
    }
    // Wave IDs belong to authority. Remove retired groups instead of leaving phantom enemies.
    for (const [id, mesh] of this.targetMeshes) {
      if (!state.weapon.targets.some((target) => target.id === id)) {
        this.scene.remove(mesh);
        this.enemyModels.get(id)?.dispose();
        this.enemyFlashes.get(id)?.dispose();
        this.enemyFlashes.delete(id);
        this.targetMeshes.delete(id);
        this.enemyModels.delete(id);
      }
    }
    for (const target of state.weapon.targets) {
      let model = this.enemyModels.get(target.id);
      if (!model) {
        model = new VehicleModel(target.kind, this.assets.manager);
        this.enemyModels.set(target.id, model);
        this.enemyFlashes.set(target.id, new MuzzleFlash(this.scene, 0.85));
        this.targetMeshes.set(target.id, model.root);
        this.scene.add(model.root);
      }
      const mesh = model.root;
      model.animate(target.x, target.z, target.yaw);
      // Decimated meshes past close range keep many baked tanks affordable.
      model.setDetail(
        Math.hypot(
          target.x - this.camera.position.x,
          target.z - this.camera.position.z,
        ) < LOD_RANGE,
      );
      mesh.position.set(target.x, target.y ?? 0, target.z);
      // On the hill an enemy hull lies on the ground under its tracks too.
      const ground = this.groundTerrain;
      if (ground)
        mesh.rotation.set(
          restingHullPitch(ground, target),
          -target.yaw,
          restingHullRoll(ground, target),
          "YXZ",
        );
      else mesh.rotation.y = -target.yaw;
      model.turret.rotation.y = -(target.turretYaw - target.yaw);
      model.setCondition(target.hp > 0, target.phase === "warning");
      model.elevation.rotation.x = 0;
      // A knocked-out tank stays a recognisable wreck: heaved by the blast
      // inside, turret dropped back crooked, gun sagging, its paint charring
      // as it burns (tank-wreck.ts).
      this.effects.poseWreck(target, model);
      const age = this.effects.wreckAge(target.id, target.hp);
      if (age !== undefined)
        model.setBurn(
          charLevel(age),
          heatLevel(age) *
            (0.85 + 0.15 * Math.sin(state.time * 7.3 + target.id)),
        );
      this.enemyFlashes
        .get(target.id)!
        .present(
          model.muzzle,
          target.flashUntil,
          state.time,
          FIRING_FEEDBACK.cannon,
        );
    }
    this.shells.update(state);
    this.m2?.update(state);
    if (this.m2)
      this.mgFlash.present(
        this.m2.muzzle,
        state.weapon.mg.flashUntil,
        state.time,
        FIRING_FEEDBACK.machineGun,
      );
    this.smoke.render(state.weapon.smoke, state.time);
    this.effects.update(state, {
      enemyMuzzle: (id) => this.enemyModels.get(id)?.muzzle,
      view: this.view,
      mg: this.m2
        ? { muzzle: this.m2.muzzle, eject: this.m2.eject }
        : undefined,
    });
    this.effects.recoilBarrel(this.elevation);
    this.effects.rockHull(this.tank, t.pitch, t.roll);
    this.effects.recoilView(this.camera, t);
    this.m2?.view.apply(this.camera, this.shakeScale);
    this.aimSight(state);
    this.effects.setLens(
      this.camera,
      this.renderer.getDrawingBufferSize(this.lensSize).y,
    );
    this.wideField?.art.cull?.(this.camera);
    this.post.render();
    this.cockpit?.render(this.renderer, this.camera);
  }
  private posePlayer(
    x: number,
    z: number,
    height: number,
    hullYaw: number,
    turretYaw: number,
    pitch: number,
    hullPitch?: number,
    hullRoll?: number,
  ) {
    this.tank.position.set(x, height, z);
    if (hullPitch === undefined && hullRoll === undefined)
      this.tank.rotation.y = -hullYaw;
    else this.tank.rotation.set(hullPitch ?? 0, -hullYaw, hullRoll ?? 0, "YXZ");
    this.turret.rotation.y = -turretYaw;
    this.elevation.rotation.x = pitch;
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.warmPrograms?.dispose();
    this.post?.dispose();
    this.assets.cancel();
    this.environment.abort();
    this.sky?.dispose();
    this.cannonBlast?.dispose();
    this.effects?.dispose();
    this.shells?.dispose();
    this.m2?.dispose();
    this.mgFlash?.dispose();
    this.cockpit?.dispose();
    for (const flash of this.enemyFlashes.values()) flash.dispose();
    this.enemyFlashes.clear();
    this.observer?.disconnect();
    if (this.player) {
      this.scene.remove(this.player.root);
      this.player.dispose();
    }
    for (const model of this.enemyModels.values()) {
      this.scene.remove(model.root);
      model.dispose();
    }
    this.enemyModels.clear();
    this.targetMeshes.clear();
    disposeArt(this.scene);
    this.renderer?.dispose();
    this.renderer?.forceContextLoss();
  }
}

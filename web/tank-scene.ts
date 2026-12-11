import * as THREE from "three";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";
import { BATTLEFIELD, type TankState } from "./tank-core";
import { boxHit } from "./tank-weapons";
import {
  VehicleModel,
  preloadVehicles,
  noteRenderer,
} from "./tank-vehicle-model";
import { M2Mount } from "./tank-m2-mount";
import { buildNormandy } from "./tank-environment";
import { ArtPreparation, finishPreparation } from "./tank-art-preparation";
import { disposeArt } from "./tank-art-materials";
import { SmokeScene } from "./tank-smoke-scene";
import { MuzzleFlash } from "./tank-muzzle-flash";
import { BattleEffects } from "./tank-battle-effects";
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
  private disposed = false;
  private sky?: THREE.DataTexture;
  private lastVisual = "";
  private lastShadow = "";
  private lastDraw = -Infinity;
  private scene = new THREE.Scene();
  private smoke = new SmokeScene(this.scene);
  private cannonFlash!: MuzzleFlash;
  private effects!: BattleEffects;
  private mgFlash!: MuzzleFlash;
  /** The loader's M2 on its cradle; it bucks back with every round. */
  private m2?: M2Mount;
  private still = false;
  private enemyFlashes = new Map<number, MuzzleFlash>();
  private camera = new THREE.PerspectiveCamera(65, 1, 0.1, 180);
  private assets = new ArtPreparation();
  private environment = new AbortController();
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
    this.cannonFlash = new MuzzleFlash(this.scene, 0.6);
    this.effects = new BattleEffects(
      this.scene,
      this.quality,
      this.assets.manager,
    );
    this.shells = new ShellFlights(this.scene, this.assets.manager);
    this.mgFlash = new MuzzleFlash(this.scene, 0.22);
    const software = noteRenderer(this.renderer);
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
    const sun = new THREE.DirectionalLight(0xffefd6, 2.3);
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
    buildNormandy(this.scene, this.environment.signal, this.assets.manager);
    preloadVehicles(this.assets.manager);
    this.scene.add(this.tank);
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
  private sight?: HTMLElement | null;
  private sightPoint = new THREE.Vector3();

  /**
   * The gunner watches from the commander's hatch, so his crosshair is not
   * the middle of the screen: it is drawn where the 75 mm's bore line meets
   * the first wall, enemy tank or ground, as the host's shell will.
   */
  private aimSight(state: TankState) {
    if (this.view !== "gunner") return;
    this.sight ??=
      this.canvas.parentElement?.querySelector<HTMLElement>(".sight") ?? null;
    const sight = this.sight;
    if (!sight?.isConnected) {
      this.sight = undefined;
      return;
    }
    const line = gunLine(state.tank, state.turret);
    const reach = 150;
    let hit = reach;
    if (line.dy < -1e-4) hit = Math.min(hit, -line.y / line.dy);
    const from = [line.x, line.y, line.z];
    const to = [
      line.x + line.dx * reach,
      line.y + line.dy * reach,
      line.z + line.dz * reach,
    ];
    for (const box of [
      ...BATTLEFIELD.cover,
      ...state.weapon.targets.filter((t) => t.hp > 0),
    ]) {
      const f = boxHit(
        from,
        to,
        [box.x - box.width / 2, 0, box.z - box.depth / 2],
        [box.x + box.width / 2, box.height, box.z + box.depth / 2],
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
    sight.style.translate = `${((p.x * this.canvas.clientWidth) / 2).toFixed(1)}px ${((-p.y * this.canvas.clientHeight) / 2).toFixed(1)}px`;
  }

  /** Camera shake on or off (the station's 畫面晃動 button). */
  setShake(enabled: boolean) {
    this.still = !enabled;
    this.effects.setShake(enabled);
  }

  /** The loader has just taken the machine gun again: he racks it. */
  takeGun() {
    this.m2?.rack();
    this.lastVisual = "";
  }

  setQuality(quality: SceneQuality) {
    if (this.quality === quality) return;
    this.quality = quality;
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
    this.renderer.setDrawingBufferSize(
      width,
      height,
      scenePixelRatio(width, height, this.quality),
    );
    this.camera.aspect = width / height;
    this.camera.fov = THREE.MathUtils.radToDeg(
      battleProjection(this.view, this.camera.aspect).verticalFov,
    );
    this.camera.updateProjectionMatrix();
    this.lastVisual = "";
  }
  async prepare(state: TankState) {
    await this.assets.wait();
    if (this.disposed) throw new Error("視野準備已取消。");
    this.render(state); // Instantiate authority-provided vehicle art, without advancing any rules.
    await this.assets.wait();
    if (this.disposed) throw new Error("視野準備已取消。");
    await this.renderer.compileAsync(this.scene, this.camera);
    if (this.disposed) throw new Error("視野準備已取消。");
    this.lastVisual = "";
    this.render(state);
    await finishPreparation(this.renderer, () => this.disposed);
  }
  /** `keys` are this client's held keys; only the driver's cockpit reads them. */
  render(state: TankState, keys = 0) {
    const t = state.tank;
    this.cockpit?.present(state, keys, performance.now() / 1000);
    // Render state is a local GPU concern. Simulation/network clocks keep running at full cadence.
    const pose = [
      t.x,
      t.z,
      t.yaw,
      state.turret.yaw,
      state.turret.pitch,
      ...state.weapon.targets.flatMap((e) => [
        e.id,
        e.x,
        e.z,
        e.yaw,
        e.turretYaw,
        e.hp > 0,
      ]),
    ].join(":");
    const animated =
      state.weapon.smoke.some((c) => state.time < c.until) ||
      state.weapon.impacts.length > 0 ||
      state.time < state.weapon.flashUntil ||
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
    this.tank.visible = this.view === "gunner";
    this.player.animate(t.x, t.z, t.yaw);
    this.tank.position.set(t.x, 0, t.z);
    this.tank.rotation.y = -t.yaw;
    this.turret.rotation.y = -state.turret.yaw;
    this.elevation.rotation.x = state.turret.pitch;
    const view = battleView(
      t,
      this.view === "machine-gun" ? state.weapon.mg : state.turret,
      this.view,
    );
    this.camera.position.set(view.x, view.y, view.z);
    // Only the driver's render camera tilts down to his controls.
    const pitch =
      this.view === "driver" ? -DRIVER_VIEW.cameraPitch : view.pitch;
    this.camera.lookAt(
      view.x + Math.sin(view.yaw) * Math.cos(pitch) * 40,
      view.y + Math.sin(pitch) * 40,
      view.z - Math.cos(view.yaw) * Math.cos(pitch) * 40,
    );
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
      mesh.position.set(target.x, 0, target.z);
      mesh.rotation.y = -target.yaw;
      model.turret.rotation.y = -(target.turretYaw - target.yaw);
      model.setCondition(target.hp > 0, target.phase === "warning");
      // A disabled vehicle stays a recognisable wreck rather than flattening into a toy.
      model.elevation.rotation.x = target.hp > 0 ? 0 : -0.12;
      this.effects.popTurret(target.id, model.turret);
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
    this.cannonFlash.present(
      this.player.muzzle,
      state.weapon.flashUntil,
      state.time,
      FIRING_FEEDBACK.cannon,
    );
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
      playerMuzzle: this.player.muzzle,
      enemyMuzzle: (id) => this.enemyModels.get(id)?.muzzle,
      mg: this.m2
        ? { muzzle: this.m2.muzzle, eject: this.m2.eject }
        : undefined,
      view: this.view,
    });
    // After the effects have taken this frame's shot into account: the barrel
    // recoils, the hull rocks, and the crew view rides on the hull.
    this.effects.recoilBarrel(this.elevation);
    this.effects.rockHull(this.tank);
    this.effects.shakeCamera(this.camera, state.tank);
    this.m2?.view.apply(this.camera, this.still ? 0 : 1);
    this.aimSight(state);
    this.effects.setLens(
      this.camera,
      this.renderer.getDrawingBufferSize(this.lensSize).y,
    );
    this.renderer.render(this.scene, this.camera);
    this.cockpit?.render(this.renderer, this.camera);
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.assets.cancel();
    this.environment.abort();
    this.sky?.dispose();
    this.cannonFlash?.dispose();
    this.effects?.dispose();
    this.shells?.dispose();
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

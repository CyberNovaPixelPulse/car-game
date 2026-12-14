import * as THREE from "three";
import { PostPipeline } from "./tank-post";
import { noteRenderer } from "./tank-vehicle-model";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { SceneAmmo, loadAmmo, type AmmoPiece } from "./tank-ammo-art";
import { disposeArt } from "./tank-art-materials";
import { ArtPreparation, finishPreparation } from "./tank-art-preparation";
import type { TankState } from "./tank-core";
import { LoaderHands } from "./tank-loader-hands";
import { scenePixelRatio, type SceneQuality } from "./tank-scene-quality";
import type { ShellType } from "./tank-weapons";
import { HullRock, ViewJolt, barrelTravel } from "./tank-recoil";
import { WEAPON_TIMING } from "./tank-settings";

/**
 * How much of the hull's tilt the loader's head takes out by holding itself
 * level (0 rides the turret exactly, 1 stays dead level). Standing on the
 * basket floor he keeps himself upright more than the seated crew can.
 */
const HEAD_LEVELLING = 0.5;

/** The loader's eye, standing at his place behind the breech or ducked down.
 * Keep in step with CAMERA in tools/blender/interior.py. */
const STANCE = {
  standing: {
    eye: new THREE.Vector3(0.46, 1.62, 0.72),
    look: new THREE.Vector3(-0.05, 1.3, -0.55),
  },
  crouching: {
    eye: new THREE.Vector3(0.44, 1.1, 0.66),
    look: new THREE.Vector3(-0.05, 1.22, -0.55),
  },
};
/** Vertical sliding block: how far it drops to open the chamber, metres. */
const BLOCK_DROP = 0.17;
/** Rearward travel of the breech ring on firing (the M3 recoils about 12 in). */
const RECOIL = 0.26;
const ROUND_OF: Record<ShellType, AmmoPiece> = {
  ap: "round_ap",
  he: "round_he",
  smoke: "round_smoke",
};

/**
 * Enclosed loader workspace inside the M4A4's 75 mm turret, built in Blender
 * (tools/blender/interior.py) at true scale: breech of the 75 mm M3, the M34A1
 * cradle, coaxial Browning, ready rack, white-enamelled cast walls. The rounds
 * are the shared models of tank-ammo-art. Deliberately owns no battlefield
 * geometry or rules.
 */
export class TankInteriorScene {
  private renderer!: THREE.WebGLRenderer;
  private assets = new ArtPreparation();
  private disposed = false;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(70, 1, 0.03, 16);
  private observer?: ResizeObserver;
  private recoil = new THREE.Object3D();
  private block = new THREE.Object3D();
  /** The round in the loader's hands: one model per shell type, one shown. */
  private round = new THREE.Group();
  private roundModels = new Map<ShellType, THREE.Object3D>();
  private case = new THREE.Group();
  private hands = new LoaderHands();
  /** The ready-rack round the loader takes; it leaves the rack while he carries it. */
  private rackRound?: THREE.Object3D;
  /** Shared ammunition instances, taken out before the scene's own art is freed. */
  private borrowed: THREE.Object3D[] = [];
  private ammo = new SceneAmmo();
  private textures: THREE.Texture[] = [];
  private materials: THREE.Material[] = [];
  private roomTarget?: THREE.WebGLRenderTarget;
  private post?: PostPipeline;
  private software = false;
  private dirty = true;
  private visualStamp = "";
  /** The tank rocking under the loader, and his head jarred by the breech. */
  private hull = new HullRock();
  private jolt = new ViewJolt();
  private shots = -1;
  private hitAt = Number.NaN;
  /** Strength of the breech and hit shake, 0 to 1 (the 鏡頭震動 settings). */
  private shake = 1;
  private width = 0;
  private height = 0;
  private reducedMotion = matchMedia("(prefers-reduced-motion: reduce)")
    .matches;
  constructor(
    private canvas: HTMLCanvasElement,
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
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    // The lamp and hot brass glow; on high quality the turret's crevices and
    // the contact shadows of everything stowed in it deepen.
    this.software = noteRenderer(this.renderer);
    this.post = new PostPipeline(this.renderer, this.scene, this.camera, {
      bloom: 0.35,
      radius: 0.4,
      threshold: 1.1,
      occlusion: true,
    });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.scene.background = new THREE.Color(0x0d0f0e);
    // Soft room reflections so brass and oiled steel read as metal.
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    try {
      this.roomTarget = pmrem.fromScene(room, 0.04);
      this.scene.environment = this.roomTarget.texture;
    } finally {
      room.dispose();
      pmrem.dispose();
    }
    this.scene.environmentIntensity = 0.32;
    this.scene.add(new THREE.HemisphereLight(0xf1eedf, 0x2e2a22, 0.55));
    // The dome lamp over the loader's side, a cool fill from the far side.
    // The lamp hangs under a metre from everything the loader handles, so it is a
    // modest bulb: about as bright on the breech as the old far-off spotlight.
    const lamp = new THREE.SpotLight(0xffd9a0, 4.5, 6, Math.PI / 2.4, 0.75, 2);
    lamp.castShadow = true;
    lamp.shadow.mapSize.set(1024, 1024);
    lamp.shadow.bias = -0.0015;
    lamp.shadow.normalBias = 0.02;
    lamp.position.set(0.4, 1.8, 0.28);
    lamp.target.position.set(0.0, 1.1, -0.45);
    this.scene.add(lamp, lamp.target);
    const fill = new THREE.PointLight(0xbfd0cc, 1.5, 4, 2);
    fill.position.set(-0.4, 1.55, 0.25);
    this.scene.add(fill);
    // Daylight down the loader's periscope (tools/blender/interior.py): its
    // lower window glows bright and lays a faint cool light into the turret,
    // against the lamp's warmth.
    const daylight = new THREE.Mesh(
      new THREE.PlaneGeometry(0.095, 0.05),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(2.3, 2.6, 2.9) }),
    );
    daylight.position.set(0.42, 1.755, -0.36);
    this.materials.push(daylight.material);
    this.scene.add(daylight);
    const sky = new THREE.SpotLight(
      0xd8e6ff,
      1.4,
      3.2,
      Math.PI / 4.5,
      0.9,
      1.6,
    );
    sky.position.set(0.42, 1.72, -0.33);
    sky.target.position.set(0.25, 0.9, 0.35);
    this.scene.add(sky, sky.target);
    const bulb = new THREE.Mesh(
      new THREE.SphereGeometry(0.035, 16, 10),
      new THREE.MeshStandardMaterial({
        color: 0xffefc7,
        emissive: 0xffd490,
        emissiveIntensity: 3,
      }),
    );
    this.materials.push(bulb.material);
    this.scene.add(bulb);

    const loader = new GLTFLoader(this.assets.manager);
    loader.load("/art/interior/sherman_turret.glb", (gltf) => {
      if (this.disposed) {
        disposeArt(gltf.scene);
        return;
      }
      const art = gltf.scene;
      art.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.castShadow = true;
          o.receiveShadow = true;
          const material = o.material as THREE.MeshStandardMaterial;
          if (!this.materials.includes(material)) {
            this.materials.push(material);
            for (const map of [
              material.map,
              material.normalMap,
              material.roughnessMap,
            ])
              if (map && !this.textures.includes(map)) this.textures.push(map);
          }
        }
      });
      this.scene.add(art);
      this.recoil = art.getObjectByName("recoil") ?? this.recoil;
      this.block = art.getObjectByName("breech_block") ?? this.block;
      const lampAt = art.getObjectByName("lamp");
      if (lampAt) {
        lampAt.getWorldPosition(bulb.position);
        lamp.position.copy(bulb.position).y -= 0.05;
      }
      art.getObjectByName("rack_take")?.getWorldPosition(this.hands.rack);
      void loadAmmo(this.assets.manager).then(() => this.placeAmmo(art));
      this.invalidate();
    });
    this.scene.add(this.round, this.case, this.hands.group);
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(this.canvas);
    this.resize();
  }
  /** Stand the shared rounds in the rack, brass on the floor, rounds for the hands. */
  private placeAmmo(art: THREE.Object3D) {
    if (this.disposed) return;
    const borrow = (piece: AmmoPiece, parent: THREE.Object3D) => {
      const model = this.ammo.piece(piece);
      if (model) {
        parent.add(model);
        this.borrowed.push(model);
      }
      return model;
    };
    const take = art.getObjectByName("rack_take");
    for (let i = 0; ; i++) {
      const slot = art.getObjectByName(`rack_slot_${i}`);
      if (!slot) break;
      const shell = slot.userData.shell === "ap" ? "round_ap" : "round_he";
      const round = borrow(shell, slot);
      if (!round) continue;
      round.rotation.x = Math.PI / 2; // nose up
      if (take && i === Number(take.userData.slot ?? 0)) this.rackRound = round;
    }
    for (let i = 0; ; i++) {
      const spot = art.getObjectByName(`floor_case_${i}`);
      if (!spot) break;
      borrow("case_spent", spot);
    }
    for (const [type, piece] of Object.entries(ROUND_OF) as [
      ShellType,
      AmmoPiece,
    ][]) {
      const model = borrow(piece, this.round);
      if (model) this.roundModels.set(type, model);
    }
    borrow("case_spent", this.case);
    this.invalidate();
  }
  invalidate() {
    this.dirty = true;
  }
  setShake(scale: number) {
    if (scale === this.shake) return;
    this.shake = scale;
    this.dirty = true;
  }

  setQuality(quality: SceneQuality) {
    if (this.quality === quality) return;
    this.quality = quality;
    this.resize(true);
  }
  private resize(force = false) {
    // Retain the drawing buffer while this mode is hidden. Shrinking it to
    // 1px would allocate it again on every Tab and stall ordinary input.
    const w = this.canvas.clientWidth || this.width || 1024,
      h = this.canvas.clientHeight || this.height || 576;
    this.invalidate();
    if (!force && w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;
    const ratio = scenePixelRatio(w, h, this.quality);
    this.renderer.setDrawingBufferSize(w, h, ratio);
    this.post?.configure(this.quality, w, h, ratio, this.software);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }
  async prepare(state: TankState) {
    await this.assets.wait();
    if (this.disposed) throw new Error("視野準備已取消。");
    this.render(state);
    await this.renderer.compileAsync(this.scene, this.camera);
    if (this.disposed) throw new Error("視野準備已取消。");
    this.invalidate();
    this.render(state);
    await finishPreparation(this.renderer, () => this.disposed);
  }
  render(state: TankState) {
    const w = state.weapon;
    this.hull.update(state);
    this.jolt.step(state.time);
    // The breech slams back right beside him.
    if (this.shots >= 0 && w.shotsFired > this.shots) this.jolt.hit(0.6);
    this.shots = w.shotsFired;
    // A shell striking the armour throws him against the turret wall.
    if (!Number.isNaN(this.hitAt) && state.battle.lastHitAt !== this.hitAt)
      this.jolt.hit(1.7);
    this.hitAt = state.battle.lastHitAt;
    const sinceShot = state.time - (w.ejectAt - WEAPON_TIMING.eject);
    const shaking = this.shake > 0 && (this.jolt.moving || this.hull.moving);
    // An enclosed, motionless workplace does not need to redraw the world at
    // every host/UI tick. All authority clocks still advance outside this view.
    const tail =
      w.shotsFired > 0 &&
      state.time >= w.ejectAt &&
      state.time < w.ejectAt + 0.25;
    const motion = w.chamber === "ejecting" || tail;
    const stunned = state.time < w.stunnedUntil;
    const hullPitch = state.tank.pitch ?? 0;
    const hullRoll = state.tank.roll ?? 0;
    const tilted = Math.abs(hullPitch) + Math.abs(hullRoll) > 0.0005;
    const stamp = [
      w.chamber,
      w.selectedShell,
      Math.floor(w.loadProgress * 90),
      w.crouching,
      stunned,
      shaking || (w.shotsFired > 0 && sinceShot >= 0 && sinceShot < 0.8)
        ? Math.floor(state.time * 60)
        : motion || w.jam.active
          ? Math.floor(state.time * 30)
          : "still",
      // Driving over the hill tilts the turret around him: redraw as it leans.
      tilted
        ? [
            Math.round(hullPitch * 400),
            Math.round(hullRoll * 400),
            Math.round(state.turret.yaw * 60),
          ].join()
        : "level",
    ].join(":");
    if (!this.dirty && stamp === this.visualStamp) return;
    this.dirty = false;
    this.visualStamp = stamp;
    const eject =
      w.chamber === "ejecting"
        ? THREE.MathUtils.clamp(1 - (w.ejectAt - state.time) / 0.8, 0, 1)
        : 1;
    const recovery = state.time - w.ejectAt;
    // The ring slams back, dwells, then the recuperator runs it out again.
    this.recoil.position.z =
      w.shotsFired > 0 ? barrelTravel(sinceShot, RECOIL) : 0;
    this.block.position.y = w.chamber === "loaded" ? 0 : -BLOCK_DROP;
    const tilt = stunned && !this.reducedMotion ? 0.025 : 0;
    const stance = w.crouching ? STANCE.crouching : STANCE.standing;
    this.camera.position.copy(stance.eye);
    this.camera.lookAt(stance.look);
    this.camera.rotation.z += tilt;
    if (tilted) {
      // On a slope he rides the steel with his body but holds his head part
      // of the way level, so the turret around him leans the other way: the
      // hull's tilt, turned into the turret's frame.
      const yaw = state.turret.yaw;
      this.camera.rotateX(
        -HEAD_LEVELLING *
          (hullPitch * Math.cos(yaw) + hullRoll * Math.sin(yaw)),
      );
      this.camera.rotateZ(
        -HEAD_LEVELLING *
          (hullRoll * Math.cos(yaw) - hullPitch * Math.sin(yaw)),
      );
    }
    if (this.shake > 0) {
      this.jolt.apply(this.camera, this.shake);
      // His head lags the rocking turret a little, so the steel around him
      // seems to sway: the hull's rock, turned into the turret's frame.
      const yaw = state.turret.yaw;
      const p = this.hull.pitch.x,
        r = this.hull.roll.x;
      const lag = 0.4 * this.shake;
      this.camera.rotateX(-lag * (p * Math.cos(yaw) + r * Math.sin(yaw)));
      this.camera.rotateZ(-lag * (r * Math.cos(yaw) - p * Math.sin(yaw)));
    }
    this.round.visible = w.chamber === "loading";
    for (const [type, model] of this.roundModels)
      model.visible = type === w.selectedShell;
    if (this.round.visible)
      this.hands.pose(
        this.camera,
        this.round,
        w.loadProgress,
        w.jam.active && !this.reducedMotion ? state.time : 0,
        w.crouching,
      );
    else this.hands.hide();
    if (this.rackRound) this.rackRound.visible = !this.round.visible;
    this.case.visible =
      w.chamber === "ejecting" ||
      (w.shotsFired > 0 && recovery >= 0 && recovery < 0.25);
    // The spent case is kicked out of the open breech, back past the loader
    // and down to the basket floor, tumbling.
    const flight =
      w.chamber === "ejecting" ? eject : 1 + Math.max(0, recovery) * 3;
    this.case.position.set(
      flight * 0.22,
      1.47 + flight * 0.1 - flight * flight * 0.95,
      -0.5 + flight * 1.05,
    );
    this.case.rotation.set(flight * 1.3, 0, flight * 0.6);
    this.renderer.shadowMap.needsUpdate = true;
    if (this.post) this.post.render();
    else this.renderer.render(this.scene, this.camera);
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.assets.cancel();
    this.observer?.disconnect();
    this.hands.dispose();
    // Shared ammunition art outlives this scene: detach it before freeing ours.
    for (const model of this.borrowed) model.removeFromParent();
    this.borrowed = [];
    this.ammo.dispose();
    this.roundModels.clear();
    this.rackRound = undefined;
    disposeArt(this.scene, {
      materials: this.materials,
      textures: this.textures,
    });
    this.roomTarget?.dispose();
    this.post?.dispose();
    this.renderer?.dispose();
    this.renderer?.forceContextLoss();
  }
}

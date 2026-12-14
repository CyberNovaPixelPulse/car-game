import {
  WreckEffects,
  type GroundFire,
  type Ember,
} from "./tank-wreck-effects";
import { BlastDebris, type BlastSurface } from "./tank-debris";
import { ATLAS, Particles, random } from "./tank-particles";
import * as THREE from "three";
import { occupationMap } from "./occupation-maps";
import type { TankState } from "./tank-core";
import type { SceneQuality } from "./tank-scene-quality";
import { BOW_MG, MG_RULES } from "./tank-settings";
import { M1919_TRACER, M2_TRACER, TracerRounds } from "./tank-tracers";
import { HullRock, ViewJolt, barrelTravel } from "./tank-recoil";
import { SparkShower, type SparkSurface } from "./tank-sparks";
import { terrainHeightAt, type TerrainHeightGrid } from "./tank-terrain";
import { restingHullPitch, restingHullRoll } from "./tank-suspension";
import { hullPoint, type HullPose } from "./tank-world-pose";
import type { EnemyTarget } from "./tank-weapons";
import { gunSag, hullHeave, turretJolt, wreckOf } from "./tank-wreck";

/**
 * Presentation-only battle effects in the spirit of arcade tank games:
 * muzzle blasts, glowing tracers, HE fireballs with dirt fountains, AP spark
 * showers, knocked-out tanks burning out (tank-wreck.ts), barrel recoil and
 * hull rock.
 * Everything is triggered by snapshot edges and aged by the snapshot clock, so
 * a paused battle freezes its effects and nothing feeds back into the rules.
 */

/** Particle budget and spawn multiplier per local quality setting. */
const BUDGET: Record<
  SceneQuality,
  { capacity: number; density: number; sparks: number }
> = {
  low: { capacity: 1400, density: 0.55, sparks: 600 },
  medium: { capacity: 3200, density: 1, sparks: 1500 },
  high: { capacity: 5000, density: 1.4, sparks: 2600 },
};

/**
 * The middle of each hull's engine deck, where a hit tank burns: right, up
 * and forward of its ground point, from the Blender builds (sherman.py's
 * engine doors, build_tank.py's Panzer IV engine roof and Tiger rear deck).
 */
const ENGINE_DECK = {
  sherman: [0, 1.9, -1.7],
  panzer: [0, 1.78, -1.75],
  tiger: [0, 1.94, -2.1],
} as const;

/** A steady breeze the smoke drifts on, metres per second. */
const WIND = new THREE.Vector3(0.85, 0, -0.35);
const UP = new THREE.Vector3(0, 1, 0);

/** Canvas-drawn decal textures (scorch marks); the sprites come from the atlases. */
function texture(draw: (c: CanvasRenderingContext2D, size: number) => void) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  draw(canvas.getContext("2d")!, 64);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return map;
}

export interface EffectAnchors {
  enemyMuzzle(id: number): THREE.Object3D | undefined;
  /** The loader's own M2, present only in the machine-gun view. */
  mg?: { muzzle: THREE.Object3D; eject: THREE.Object3D };
  /** Which crew seat this client is in; the eyepiece jolt depends on it. */
  view?: "driver" | "gunner" | "machine-gun";
}

export class BattleEffects {
  private disposed = false;
  private glow: Particles;
  private smoke: Particles;
  /** Machine-gun rounds in flight. */
  private rounds = new TracerRounds();
  private sparkShower: SparkShower;
  private level?: string;
  /** Enemy shells already seen striking cover. */
  private coverHits = new Set<number>();
  /** Our hull rocking on its suspension; every crew view rides on it. */
  private hull = new HullRock();
  /** The crew's eyepieces jarred by our own gun. */
  private jolt = new ViewJolt();
  /** Strength of our recoil shake, 0 to 1 (the crew's 鏡頭震動 settings). */
  private shakeScale = 1;
  private maps: THREE.Texture[];
  private lights: THREE.PointLight[] = [];
  private flashes: {
    light: THREE.PointLight;
    born: number;
    until: number;
    peak: number;
    length: number;
    /** Share of the peak the fire keeps flickering at after the flash. */
    tail: number;
  }[] = [];
  /** Ground height under a point: the hill's terrain, or the flat field. */
  private ground: (x: number, z: number) => number = () => 0;
  /** The hill, to lay an enemy hull on it as the scene draws it. */
  private terrain?: TerrainHeightGrid;
  /**
   * A hit tank's engine burning: one fire per hull on its engine deck, kept
   * in the hull's own frame (right, up, forward) so it rides with it as it
   * drives. Key: enemy id, 0 for our tank.
   */
  private hullFires: {
    key: number;
    right: number;
    up: number;
    forward: number;
    size: number;
    /** Flames until then; smoke only after, until `until`. */
    flames: number;
    until: number;
    flame: number;
    smoke: number;
  }[] = [];
  /** Badly hurt enemies smoking from the engine deck: emission carry-over. */
  private damage = new Map<number, { smoke: number; flame: number }>();
  private density: number;
  private time = 0;
  private primed = false;
  private shots = 0;
  private bowShots = 0;
  private mgShots = 0;
  private firedAt = -100;
  private hitAt = -100;
  private enemyFlash = new Map<number, number>();
  private enemyHp = new Map<number, number>();
  private impacts = new Set<number>();
  private trails = new Map<number, THREE.Vector3>();
  private delayed: { at: number; run: () => void }[] = [];
  private wreckFX: WreckEffects;
  private recoilOffset = new THREE.Vector3();
  private debris: BlastDebris;
  private get clods() {
    return this.debris.clods;
  }
  /** Small fires left burning in and around a crater or a wreck. */
  private fires: GroundFire[] = [];
  /** Burning fragments that streak fire behind them, like fireworks. */
  private embers: Ember[] = [];
  /** Scorch marks left on the ground, draped over it (layDecal). */
  private decals: {
    mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
    born: number;
    life: number;
  }[] = [];
  private decalPool: THREE.Mesh<
    THREE.BufferGeometry,
    THREE.MeshBasicMaterial
  >[] = [];
  private deathAt = new Map<number, number>();
  /** Last seen pose per vehicle (player is id 0) for exhaust and track dust. */
  private wakes = new Map<
    number,
    { x: number; z: number; speed: number; dust: number; smoke: number }
  >();
  private turretOffset = new Map<number, THREE.Vector3>();
  private scratch = new THREE.Vector3();
  private forward = new THREE.Vector3();

  constructor(
    private scene: THREE.Scene,
    quality: SceneQuality,
    manager?: THREE.LoadingManager,
  ) {
    const budget = BUDGET[quality];
    this.density = budget.density;
    const loader = new THREE.TextureLoader(manager);
    const atlas = (url: string) => {
      const map = loader.load(url);
      map.colorSpace = THREE.SRGBColorSpace;
      map.anisotropy = 4;
      return map;
    };
    const glowMap = atlas(ATLAS.glow.url);
    const smokeMap = atlas(ATLAS.smoke.url);
    const scorchMap = texture((c, n) => {
      const g = c.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2);
      g.addColorStop(0, "rgba(10,8,6,0.95)");
      g.addColorStop(0.55, "rgba(25,18,12,0.75)");
      g.addColorStop(1, "rgba(40,30,20,0)");
      c.fillStyle = g;
      c.fillRect(0, 0, n, n);
    });
    this.maps = [glowMap, smokeMap, scorchMap];
    scene.add(this.rounds.mesh);
    // Scorch marks. Their vertices are laid on the terrain each time
    // (layDecal), so they hug a slope instead of cutting into it.
    for (let i = 0; i < 9; i++) {
      const geometry = new THREE.PlaneGeometry(2, 2, 12, 12);
      geometry.userData.flat = Float32Array.from(
        geometry.getAttribute("position").array,
      );
      const mesh = new THREE.Mesh(
        geometry,
        new THREE.MeshBasicMaterial({
          map: scorchMap,
          transparent: true,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -4,
        }),
      );
      mesh.frustumCulled = false;
      mesh.visible = false;
      scene.add(mesh);
      this.decalPool.push(mesh);
    }
    this.glow = new Particles(
      Math.floor(budget.capacity * 0.45),
      glowMap,
      ATLAS.glow,
      "glow",
      true,
    );
    this.smoke = new Particles(
      Math.floor(budget.capacity * 0.55),
      smokeMap,
      ATLAS.smoke,
      "smoke",
      false,
    );
    this.smoke.wind.copy(WIND);
    this.debris = new BlastDebris(
      this.smoke,
      this.density,
      this.n.bind(this),
      this.decal.bind(this),
    );
    this.wreckFX = new WreckEffects({
      smoke: this.smoke,
      glow: this.glow,
      density: this.density,
      n: this.n.bind(this),
      poseOf: this.poseOf.bind(this),
      time: () => this.time,
      wreckAge: this.wreckAge.bind(this),
      flash: this.flash.bind(this),
      decal: this.decal.bind(this),
      ember: (e) => this.embers.push(e),
      fire: (f) => this.fires.push(f),
      delay: (d) => this.delayed.push(d),
    });
    scene.add(this.smoke.mesh, this.glow.mesh);
    this.sparkShower = new SparkShower(budget.sparks);
    scene.add(this.sparkShower.mesh);
    // Fixed light count: adding lights mid-battle would recompile every material.
    for (let i = 0; i < 2; i++) {
      const light = new THREE.PointLight(0xffb060, 0, 30, 1.6);
      light.castShadow = false;
      scene.add(light);
      this.lights.push(light);
    }
  }

  /** True while anything is still moving, so the scene keeps drawing frames. */
  get busy() {
    return (
      this.glow.alive + this.smoke.alive + this.sparkShower.alive > 0 ||
      this.rounds.flying > 0 ||
      this.hull.moving ||
      this.jolt.moving ||
      this.embers.length > 0 ||
      this.clods.length > 0 ||
      this.hullFires.length > 0 ||
      this.damage.size > 0 ||
      this.fires.length > 0 ||
      this.decals.length > 0 ||
      this.time - this.firedAt < 1.4 ||
      this.delayed.length > 0
    );
  }

  update(state: TankState, anchors: EffectAnchors) {
    const now = state.time;
    if (now < this.time - 0.5) this.reset();
    const dt = Math.min(0.1, Math.max(0, now - this.time));
    this.time = now;
    const w = state.weapon;
    if (!this.primed) {
      this.primed = true;
      this.shots = w.shotsFired;
      this.bowShots = w.bow?.shots ?? 0;
      this.mgShots = w.mg.shots;
      this.hitAt = state.battle.lastHitAt;
      for (const t of w.targets) {
        this.enemyFlash.set(t.id, t.flashUntil);
        this.enemyHp.set(t.id, t.hp);
      }
      for (const i of w.impacts) this.impacts.add(i.id);
      for (const e of state.battle.shellEvents ?? [])
        if (e.kind === "cover") this.coverHits.add(e.id);
    }
    const level = state.occupation?.levelId;
    if (level !== this.level) {
      this.level = level;
      const terrain =
        level === "hill-192"
          ? occupationMap(level).level.battlefield.terrain
          : undefined;
      this.terrain = terrain;
      this.ground = terrain
        ? (x, z) => terrainHeightAt(terrain, x, z)
        : () => 0;
      this.sparkShower.ground = this.ground;
      this.glow.ground = this.smoke.ground = this.ground;
    }

    if (w.shotsFired > this.shots) {
      this.firedAt = now;
      // The gunner's eyepiece is bolted to the gun mount and takes the full
      // jolt; the driver feels it through the hull; up in the hatch the
      // loader is beside the blast.
      this.jolt.hit(
        anchors.view === "driver" ? 0.45 : anchors.view === "gunner" ? 1 : 0.7,
      );
    }
    this.shots = w.shotsFired;
    this.hull.update(state);
    this.jolt.step(now);

    // M2 rounds race out from the muzzle the loader sees (the host traces
    // them from his eye, which the barrel converges on); elsewhere they leave
    // the cupola mount.
    if (w.mg.shots > this.mgShots) {
      const muzzle = anchors.mg?.muzzle.getWorldPosition(new THREE.Vector3());
      for (const t of w.mg.tracers.filter((t) => t.id > this.mgShots))
        this.roundFired(
          muzzle ?? new THREE.Vector3(t.x, t.y, t.z),
          t,
          M2_TRACER,
          MG_RULES.range,
        );
    }

    // The M2's own round: muzzle smoke and spent brass falling past the eye.
    if (anchors.mg && w.mg.shots > this.mgShots) {
      const muzzle = anchors.mg.muzzle.getWorldPosition(new THREE.Vector3());
      const eject = anchors.mg.eject.getWorldPosition(new THREE.Vector3());
      const forward = muzzle.clone().sub(eject).normalize();
      for (let i = 0; i < this.n(3); i++)
        this.smoke.spawn({
          position: muzzle.clone().addScaledVector(forward, 0.2),
          velocity: forward
            .clone()
            .multiplyScalar(random(1.5, 3.5))
            .add(
              new THREE.Vector3(
                random(-0.3, 0.3),
                random(0.2, 0.6),
                random(-0.3, 0.3),
              ),
            ),
          life: random(0.6, 1.1),
          size: [0.25, random(1.2, 1.8)],
          from: [0.72, 0.7, 0.66, 0.35],
          to: [0.8, 0.79, 0.76, 0],
          drag: 2.2,
          gravity: -0.3,
        });
      this.glow.spawn({
        position: eject.clone(),
        velocity: new THREE.Vector3(
          random(-0.4, 0.4),
          random(-1.5, -0.5),
          random(0.2, 0.8),
        ),
        life: 0.45,
        size: [0.05, 0.05],
        from: [0.95, 0.75, 0.35, 0.9],
        to: [0.7, 0.5, 0.2, 0],
        gravity: 9.8,
      });
    }
    this.mgShots = w.mg.shots;

    // Bow gun: a small flash at the ball mount, sparks where rounds glance
    // off armour, dust where they strike earth or walls.
    const bow = w.bow;
    if (bow && bow.shots > this.bowShots) {
      for (const t of bow.tracers.filter((t) => t.id > this.bowShots)) {
        const from = new THREE.Vector3(t.x, t.y, t.z);
        this.glow.spawn({
          position: from.clone(),
          velocity: new THREE.Vector3(),
          life: 0.06,
          size: [0.7, 1.1],
          from: [1, 0.85, 0.45, 1],
          to: [1, 0.4, 0.1, 0],
        });
        this.roundFired(from, t, M1919_TRACER, BOW_MG.range);
      }
    }
    this.bowShots = bow?.shots ?? 0;

    for (const t of w.targets) {
      const flash = this.enemyFlash.get(t.id);
      if (flash !== undefined && t.flashUntil > flash && t.flashUntil > now) {
        const muzzle = anchors.enemyMuzzle(t.id);
        if (muzzle) this.muzzleBlast(muzzle, t.kind === "tiger" ? 1.35 : 1.15);
      }
      const hp = this.enemyHp.get(t.id);
      if (hp !== undefined && hp > 0 && t.hp <= 0) {
        this.deathAt.set(t.id, now);
        // The wreck's own fires take over from the ones on its hull.
        this.hullFires = this.hullFires.filter((f) => f.key !== t.id);
        this.damage.delete(t.id);
        this.wreckFX.wreckBlast(t);
      }
      this.enemyFlash.set(t.id, t.flashUntil);
      this.enemyHp.set(t.id, t.hp);
    }

    for (const hit of w.impacts) {
      if (this.impacts.has(hit.id)) continue;
      this.impacts.add(hit.id);
      const ground = this.sparkShower.ground(hit.x, hit.z);
      const at = new THREE.Vector3(hit.x, Math.max(ground + 0.1, hit.y), hit.z);
      // Our own round: it came from our gun.
      const t = state.tank;
      const incoming = at
        .clone()
        .sub(new THREE.Vector3(t.x, (t.y ?? 0) + 2.4, t.z))
        .normalize();
      if (hit.shell === "he") {
        const struck = this.struck(at, w.targets, ground, incoming);
        this.explosion(at, 1.5, struck.surface);
        if (struck.target) this.ignite(state, struck.target.id, 1.3);
      } else if (hit.shell === "ap") {
        const struck = this.struck(at, w.targets, ground, incoming);
        this.strike(at, struck.surface, struck.normal, incoming, 1.4);
        // A round through the armour sets the tank's engine burning.
        if (struck.target) this.ignite(state, struck.target.id, 1.2);
      } else this.smokePop(at);
    }
    if (this.impacts.size > 64)
      this.impacts = new Set(w.impacts.map((i) => i.id));

    if (state.battle.lastHitAt !== this.hitAt) {
      // An enemy round on our hull, on the face it came at.
      const t = state.tank;
      let heading: number | undefined;
      for (const e of state.battle.shellEvents ?? [])
        if (e.kind === "hull-hit") heading = e.heading;
      heading ??= t.yaw + random(-1, 1);
      const incoming = new THREE.Vector3(
        Math.sin(heading),
        -0.05,
        -Math.cos(heading),
      ).normalize();
      const side = new THREE.Vector3(Math.cos(t.yaw), 0, Math.sin(t.yaw));
      const along = new THREE.Vector3(Math.sin(t.yaw), 0, -Math.cos(t.yaw));
      // Out to the hull's skin (3.8 m wide, 6.1 long) along the way it came.
      const reach = Math.min(
        1.9 / Math.max(0.2, Math.abs(incoming.dot(side))),
        3.05 / Math.max(0.2, Math.abs(incoming.dot(along))),
      );
      const at = new THREE.Vector3(
        t.x,
        (t.y ?? 0) + random(1.1, 2.1),
        t.z,
      ).addScaledVector(incoming, -Math.min(reach, 3) * 0.95);
      const normal = incoming.clone().negate().setY(0.15).normalize();
      this.strike(at, "armour", normal, incoming, 1.3);
      // Our engine catches too, behind the turret; it flares and soon dies down.
      this.ignite(state, 0, 0.8, true);
    }
    this.hitAt = state.battle.lastHitAt;
    // Enemy rounds that hit a wall or bank short of us.
    for (const e of state.battle.shellEvents ?? []) {
      if (e.kind !== "cover" || this.coverHits.has(e.id)) continue;
      this.coverHits.add(e.id);
      const ground = this.sparkShower.ground(e.x, e.z);
      const at = new THREE.Vector3(e.x, ground + random(0.6, 1.4), e.z);
      const toUs = new THREE.Vector3(state.tank.x - e.x, 0, state.tank.z - e.z);
      const normal =
        toUs.lengthSq() > 0.01 ? toUs.normalize() : new THREE.Vector3(0, 0, 1);
      this.strike(
        at,
        "cover",
        normal.setY(0.25).normalize(),
        normal.clone().negate(),
        1.2,
      );
    }
    if (this.coverHits.size > 64)
      this.coverHits = new Set(
        (state.battle.shellEvents ?? []).map((e) => e.id),
      );

    // Shell tracers: a glowing head that leaves a short, fading trail.
    const live = new Set<number>();
    const trail = (
      id: number,
      x: number,
      y: number,
      z: number,
      hot: boolean,
    ) => {
      live.add(id);
      const head = new THREE.Vector3(x, y, z);
      const last = this.trails.get(id);
      this.trails.set(id, head);
      if (!last) return;
      const steps = Math.min(8, Math.ceil(head.distanceTo(last) / 0.35));
      for (let s = 0; s < steps; s++) {
        this.glow.spawn({
          position: last.clone().lerp(head, (s + 1) / steps),
          velocity: new THREE.Vector3(),
          life: 0.16,
          size: [0.55, 0.15],
          from: hot ? [1, 0.82, 0.45, 0.9] : [1, 0.45, 0.2, 0.9],
          to: [1, 0.3, 0.08, 0],
        });
      }
    };
    for (const p of w.projectiles) trail(p.id, p.x, p.y, p.z, true);
    for (const p of state.battle.projectiles)
      trail(-p.id, p.x, p.y, p.z, false);
    for (const id of this.trails.keys())
      if (!live.has(id)) this.trails.delete(id);

    // Running vehicles breathe exhaust and throw dust off their tracks.
    if (dt > 0) {
      const t = state.tank;
      this.wake(0, t.x, t.z, t.yaw, 1, dt);
      for (const e of w.targets)
        if (e.hp > 0)
          this.wake(e.id, e.x, e.z, e.yaw, e.kind === "tiger" ? 1.3 : 1.1, dt);
    }

    // Knocked-out tanks burn out: fires at their hatches and engine,
    // rounds cooking off, then a long smoulder.
    if (dt > 0) this.wreckFX.tendWrecks(state, dt);

    if (dt > 0) {
      this.embers = this.embers.filter((e) => {
        e.age += dt;
        e.v.y -= 14 * dt;
        e.v.multiplyScalar(Math.exp(-0.6 * dt));
        const from = e.p.clone();
        e.p.addScaledVector(e.v, dt);
        const fade = 1 - e.age / e.life;
        for (let k = 1; k <= 2; k++) {
          const at = from.clone().lerp(e.p, k / 2);
          // The streak ends where it strikes the ground, not inside it.
          if (at.y < this.ground(at.x, at.z)) break;
          this.glow.spawn({
            position: at,
            velocity: new THREE.Vector3(),
            life: 0.32,
            size: [0.75 * fade + 0.2, 0.08],
            from: e.hot ? [1, 0.9, 0.55, 1] : [1, 0.6, 0.2, 1],
            to: [1, 0.2, 0.03, 0],
          });
        }
        return e.age < e.life && e.p.y > this.ground(e.p.x, e.p.z) + 0.05;
      });
      this.debris.flyClods(dt);
      this.tendFires(dt);
      this.tendHullFires(state, dt);
      this.tendDamage(state, dt);
    }
    this.decals = this.decals.filter((d) => {
      const t = (now - d.born) / d.life;
      if (t >= 1) {
        d.mesh.visible = false;
        return false;
      }
      d.mesh.material.opacity = Math.min(1, (1 - t) * 4) * 0.85;
      return true;
    });
    this.delayed = this.delayed.filter((d) => {
      if (now < d.at) return true;
      d.run();
      return false;
    });
    for (const f of this.flashes) {
      const k = Math.max(0, (f.until - now) / f.length);
      const age = now - f.born;
      // The blast's white flash dies in a blink; the fire behind it flickers on.
      const flicker =
        0.72 + 0.18 * Math.sin(age * 37) + 0.1 * Math.sin(age * 91 + 1.3);
      f.light.intensity = f.tail
        ? f.peak * (Math.exp(-age / 0.06) + f.tail * k * flicker)
        : f.peak * k * k;
    }
    this.flashes = this.flashes.filter((f) => now < f.until);
    this.glow.step(dt);
    this.smoke.step(dt);
    this.rounds.step(dt);
    this.sparkShower.step(dt);
  }

  setShake(scale: number) {
    this.shakeScale = scale;
  }

  /** Sprites are world-sized; only the tracer ribbons need the pixel size. */
  setLens(camera: THREE.PerspectiveCamera, bufferHeight: number) {
    this.rounds.setResolution(bufferHeight * camera.aspect, bufferHeight);
    this.sparkShower.setResolution(bufferHeight * camera.aspect, bufferHeight);
  }

  /** A tracer round down a hit-scan path, striking whatever ended it. */
  private roundFired(
    from: THREE.Vector3,
    t: {
      x: number;
      y: number;
      z: number;
      endX: number;
      endY: number;
      endZ: number;
      hit?: boolean;
    },
    spec: typeof M2_TRACER,
    range: number,
  ) {
    const end = new THREE.Vector3(t.endX, t.endY, t.endZ);
    const travelled = Math.hypot(t.endX - t.x, t.endY - t.y, t.endZ - t.z);
    const strike = t.hit
      ? "armour"
      : t.endY < 0.15
        ? "ground"
        : travelled < range - 0.5
          ? "cover"
          : undefined;
    const heading = end.clone().sub(from).normalize();
    this.rounds.fire(
      from,
      end,
      spec,
      strike ? () => this.bulletStrike(end, heading, strike) : undefined,
    );
  }

  /** Sparks off armour; a spurt of earth or masonry dust where rounds land. */
  private bulletStrike(
    at: THREE.Vector3,
    heading: THREE.Vector3,
    strike: "armour" | "ground" | "cover",
  ) {
    const back = heading.clone().negate();
    if (strike !== "ground")
      this.sparkShower.emit(
        {
          at,
          normal: back.clone().setY(Math.max(0.15, back.y)).normalize(),
          incoming: heading,
          surface: strike === "armour" ? "bullet" : "cover",
          scale: strike === "armour" ? 1 : 0.15,
        },
        this.density,
      );
    if (strike === "armour") {
      this.glow.spawn({
        position: at.clone(),
        velocity: new THREE.Vector3(),
        life: 0.05,
        size: [0.25, 0.45],
        from: [1, 0.9, 0.6, 0.9],
        to: [1, 0.5, 0.15, 0],
      });
      return;
    }
    const tone = strike === "ground" ? [0.5, 0.43, 0.33] : [0.62, 0.6, 0.56];
    this.smoke.spawn({
      position: at.clone().setY(at.y + 0.1),
      velocity: back
        .clone()
        .multiplyScalar(0.6)
        .add(
          new THREE.Vector3(
            random(-0.3, 0.3),
            random(0.6, 1.2),
            random(-0.3, 0.3),
          ),
        ),
      life: random(0.7, 1.2),
      size: [0.25, random(1, 1.5)],
      from: [tone[0], tone[1], tone[2], 0.55],
      to: [tone[0] + 0.12, tone[1] + 0.12, tone[2] + 0.12, 0],
      drag: 1.6,
    });
    for (let i = 0; i < this.n(4); i++) {
      const shade =
        strike === "ground" ? random(0.14, 0.26) : random(0.3, 0.42);
      this.smoke.spawn({
        sprite: "dirt",
        position: at.clone(),
        velocity: back
          .clone()
          .multiplyScalar(random(0.5, 1.5))
          .add(new THREE.Vector3(random(-1, 1), random(2.5, 5), random(-1, 1))),
        life: random(0.45, 0.8),
        size: [random(0.07, 0.13), random(0.05, 0.1)],
        from: [shade, shade * 0.9, shade * 0.75, 0.95],
        to: [shade, shade * 0.9, shade * 0.75, 0],
        gravity: 9.8,
      });
    }
  }

  /**
   * The gun recoils through its cradle: about 0.30 m in 45 ms, a short dwell,
   * then the recuperator runs it out into battery. Call after aim is posed.
   */
  recoilBarrel(elevation: THREE.Object3D) {
    elevation.position.sub(this.recoilOffset);
    const travel = barrelTravel(this.time - this.firedAt);
    this.recoilOffset.set(0, 0, travel).applyQuaternion(elevation.quaternion);
    elevation.position.add(this.recoilOffset);
  }

  /** The hull rocks back on its suspension from the shot, then settles. */
  rockHull(root: THREE.Object3D, hullPitch = 0, hullRoll = 0) {
    root.rotation.order = "YXZ";
    root.rotation.x = hullPitch + this.hull.pitch.x;
    root.rotation.z = hullRoll + this.hull.roll.x;
  }

  /**
   * Ride the crew view on the rocking hull and jar it with our own shots.
   * Hit and near-blast shake comes from the camera preferences instead.
   */
  recoilView(
    camera: THREE.PerspectiveCamera,
    tank?: { x: number; y?: number; z: number; yaw: number },
  ) {
    if (this.shakeScale <= 0) return;
    if (tank) this.hull.carry(camera, tank, this.shakeScale);
    this.jolt.apply(camera, this.shakeScale);
  }

  /**
   * Seconds since a tank was knocked out: Infinity for one already a wreck
   * when we first saw it, undefined while it still fights.
   */
  wreckAge(id: number, hp: number) {
    if (hp > 0) return undefined;
    const died = this.deathAt.get(id);
    if (died !== undefined) return Math.max(0, this.time - died);
    // Knocked out since our last update: it goes up next frame, not before.
    return (this.enemyHp.get(id) ?? 0) > 0 ? 0 : Infinity;
  }

  /**
   * Pose a knocked-out tank as its wreck (tank-wreck.ts): the hull heaving
   * on its springs with the blast inside, the turret lifted off its ring and
   * dropped back crooked, the gun sagging onto its stop. Call after posing it
   * as a live tank; a live one is left as it is.
   */
  poseWreck(
    target: Pick<EnemyTarget, "id" | "hp">,
    model: {
      root: THREE.Object3D;
      turret: THREE.Object3D;
      elevation: THREE.Object3D;
    },
  ) {
    const applied = this.turretOffset.get(target.id);
    if (applied) model.turret.position.sub(applied);
    this.turretOffset.delete(target.id);
    const age = this.wreckAge(target.id, target.hp);
    if (age === undefined) {
      model.turret.rotation.x = 0;
      model.turret.rotation.z = 0;
      return;
    }
    const jolt = turretJolt(wreckOf(target.id), age);
    model.root.position.y += hullHeave(age);
    model.turret.rotation.order = "YXZ";
    model.turret.rotation.y -= jolt.slew;
    model.turret.rotation.x = jolt.tiltX;
    model.turret.rotation.z = -jolt.tiltZ;
    const offset = new THREE.Vector3(
      jolt.shiftX,
      jolt.lift,
      jolt.shiftZ,
    ).applyAxisAngle(UP, model.turret.rotation.y);
    model.turret.position.add(offset);
    this.turretOffset.set(target.id, offset);
    model.elevation.rotation.x = gunSag(age);
  }

  /** A scorch mark on the ground; the oldest is reused when all are out. */
  private decal(at: THREE.Vector3, radius: number, life: number) {
    const mesh =
      this.decalPool.find((m) => !m.visible) ??
      [...this.decals].sort((a, b) => a.born - b.born)[0]?.mesh;
    if (!mesh) return;
    this.decals = this.decals.filter((d) => d.mesh !== mesh);
    this.layDecal(mesh, at.x, at.z, radius, Math.random() * Math.PI * 2);
    mesh.material.opacity = 0.85;
    mesh.visible = true;
    this.decals.push({ mesh, born: this.time, life });
  }

  /** Lay a decal's flat layout on the ground: turned, sized and draped. */
  private layDecal(
    mesh: THREE.Mesh,
    x: number,
    z: number,
    radius: number,
    angle: number,
  ) {
    const flat = mesh.geometry.userData.flat as Float32Array;
    const position = mesh.geometry.getAttribute(
      "position",
    ) as THREE.BufferAttribute;
    const c = Math.cos(angle) * radius,
      sn = Math.sin(angle) * radius;
    // The layout's +y runs north (-z), as a mark rotated flat would.
    for (let i = 0; i < position.count; i++) {
      const lx = flat[i * 3],
        ly = flat[i * 3 + 1];
      const wx = x + lx * c - ly * sn,
        wz = z - (lx * sn + ly * c);
      position.setXYZ(i, wx, this.ground(wx, wz) + 0.07, wz);
    }
    position.needsUpdate = true;
  }

  private flash(
    at: THREE.Vector3,
    peak: number,
    length: number,
    color: number,
    range = 30,
    tail = 0,
  ) {
    const light =
      this.lights.find((l) => !this.flashes.some((f) => f.light === l)) ??
      this.lights[0];
    this.flashes = this.flashes.filter((f) => f.light !== light);
    light.position.copy(at);
    light.color.setHex(color);
    light.distance = range;
    light.intensity = peak;
    this.flashes.push({
      light,
      born: this.time,
      until: this.time + length,
      peak,
      length,
      tail,
    });
  }

  private n(count: number) {
    return Math.max(1, Math.round(count * this.density));
  }

  /**
   * Gun blast in the manner of the tank games the crew knows: a star of flame
   * petals and a white core for a few frames, a flame cone rolling forward
   * (side jets too where a muzzle brake vents them), burning propellant
   * streaks, a lit cloud of gun smoke that keeps rolling and hangs about,
   * and a skirt of dust the blast lifts off the ground.
   */
  private muzzleBlast(muzzle: THREE.Object3D, scale: number) {
    muzzle.updateWorldMatrix(true, false);
    const at = muzzle.getWorldPosition(new THREE.Vector3());
    // Model forward is -Z.
    const dir = muzzle.getWorldDirection(this.forward).negate().clone();
    const side = new THREE.Vector3()
      .crossVectors(dir, new THREE.Vector3(0, 1, 0))
      .normalize();
    // The German guns carry double-baffle muzzle brakes; our M3 has none.
    const brake = scale > 1.05;
    const along = (speed: number, spread: number) =>
      dir
        .clone()
        .multiplyScalar(speed)
        .add(
          new THREE.Vector3(
            random(-1, 1),
            random(-0.6, 1),
            random(-1, 1),
          ).multiplyScalar(spread),
        );
    for (let i = 0; i < 2; i++)
      this.glow.spawn({
        sprite: "flash",
        position: at.clone().addScaledVector(dir, 0.5 + i * 1.1),
        velocity: dir.clone().multiplyScalar(5),
        life: 0.06 + i * 0.025,
        size: [(3.4 - i * 0.7) * scale, (4.8 - i * 0.9) * scale],
        from: [1, 0.96, 0.86, 1],
        to: [1, 0.62, 0.3, 0],
      });
    this.glow.spawn({
      position: at.clone(),
      velocity: new THREE.Vector3(),
      life: 0.07,
      size: [2.2 * scale, 3.2 * scale],
      from: [1, 0.98, 0.9, 1],
      to: [1, 0.75, 0.4, 0],
    });
    // Flame cone: fireball frames shot along the bore, braked hard by the air.
    for (let i = 0; i < this.n(8); i++)
      this.glow.spawn({
        sprite: "fire",
        position: at.clone().addScaledVector(dir, random(0.1, 1.2)),
        velocity: along(random(16, 40), 1.8),
        life: random(0.16, 0.3),
        size: [random(1.1, 1.6) * scale, random(2.8, 4) * scale],
        from: [1, 1, 1, 1],
        to: [1, 0.9, 0.8, 0.5],
        drag: 9,
      });
    if (brake)
      for (const s of [-1, 1])
        for (let i = 0; i < this.n(4); i++)
          this.glow.spawn({
            sprite: "fire",
            position: at.clone().addScaledVector(dir, -0.2),
            velocity: side
              .clone()
              .multiplyScalar(s * random(14, 26))
              .addScaledVector(dir, random(-2, 4))
              .add(new THREE.Vector3(0, random(-1, 2), 0)),
            life: random(0.12, 0.22),
            size: [0.9 * scale, random(2.2, 3) * scale],
            from: [1, 1, 1, 1],
            to: [1, 0.85, 0.7, 0.4],
            drag: 10,
          });
    // Burning propellant grains streaking out of the bore.
    for (let i = 0; i < this.n(16); i++)
      this.glow.spawn({
        sprite: "spark",
        position: at.clone(),
        velocity: along(random(22, 48), 7),
        life: random(0.2, 0.5),
        size: [0.1, 0.05],
        from: [1, 0.86, 0.5, 1],
        to: [1, 0.4, 0.1, 0],
        drag: 1.6,
        gravity: 9.8,
        stretch: 0.045,
      });
    // Gun smoke: lit billows rolling forward, slowing, rising, hanging about.
    for (let i = 0; i < this.n(20); i++) {
      const grey = random(0.66, 0.8);
      this.smoke.spawn({
        position: at.clone().addScaledVector(dir, random(0.3, 2.2)),
        velocity: along(random(3, 15), 2.4),
        life: random(2.4, 4.4),
        size: [random(1, 1.5) * scale, random(4.5, 7.5) * scale],
        from: [grey, grey * 0.98, grey * 0.94, 0.55],
        to: [grey + 0.08, grey + 0.08, grey + 0.07, 0],
        drag: 2.4,
        gravity: -0.45,
        spin: random(-0.5, 0.5),
      });
    }
    if (brake)
      for (const s of [-1, 1])
        for (let i = 0; i < this.n(4); i++) {
          const grey = random(0.66, 0.78);
          this.smoke.spawn({
            position: at.clone(),
            velocity: side
              .clone()
              .multiplyScalar(s * random(5, 11))
              .addScaledVector(dir, random(0, 3)),
            life: random(1.8, 3),
            size: [1 * scale, 4.5 * scale],
            from: [grey, grey, grey * 0.95, 0.5],
            to: [grey + 0.08, grey + 0.08, grey + 0.07, 0],
            drag: 2.6,
            gravity: -0.4,
          });
        }
    // The blast wave lifts a ring of dust off the ground under the muzzle.
    const ground = new THREE.Vector3(at.x, this.ground(at.x, at.z) + 0.3, at.z);
    const ring = this.n(20);
    for (let i = 0; i < ring; i++) {
      const a = (i / ring) * Math.PI * 2;
      const out = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
      // Thrown hardest along the line of fire.
      const push = 1 + Math.max(0, out.dot(dir)) * 0.8;
      this.smoke.spawn({
        position: ground.clone().addScaledVector(out, random(0.5, 1.5)),
        velocity: out
          .multiplyScalar(random(4, 9) * push)
          .add(new THREE.Vector3(0, random(0.3, 1.5), 0)),
        life: random(1.2, 2.2),
        size: [random(1, 1.6), random(3.2, 5)],
        from: [0.62, 0.53, 0.4, 0.45],
        to: [0.7, 0.62, 0.5, 0],
        drag: 2.4,
        gravity: -0.2,
      });
    }
    this.flash(at, 30 * scale, 0.13, 0xffb35c);
  }

  /**
   * A shell bursting the way war films show one. A white flash lights the
   * field and its pressure wave whips a ring of dust off the ground; a
   * rolling fireball chokes into its own
   * black soot, lit orange from below while it still burns. On earth, fingers
   * of soil and clods are flung up in a fountain and rain back trailing dust,
   * a skirt of dust rushes out over the ground and small fires are left in
   * the crater. On armour the burst is fire, sparks and smoke; a wreck going
   * up is the biggest of all.
   */
  private explosion(
    at: THREE.Vector3,
    scale: number,
    surface: BlastSurface = "ground",
  ) {
    const s = scale;
    const floor = this.ground(at.x, at.z);
    const earth = surface === "ground";
    this.blastFlash(at, s, surface);
    this.fireball(at, s, surface);
    this.debris.burst(at, s, floor, surface);
    // Burning fragments arcing out with fire trails.
    for (let i = 0; i < this.n(earth ? 6 : 11); i++)
      this.embers.push({
        p: at.clone().setY(at.y + 0.3),
        v: new THREE.Vector3(random(-1, 1), random(0.3, 1.2), random(-1, 1))
          .normalize()
          .multiplyScalar(random(11, 24) * Math.sqrt(s)),
        age: 0,
        life: random(0.8, 1.6),
        hot: Math.random() < 0.5,
      });
    // Casing fragments, white-hot, flung out of the fireball.
    this.sparkShower.emit(
      { at, normal: new THREE.Vector3(0, 1, 0), surface: "blast", scale: s },
      this.density,
    );
    // A few small fires keep burning where it struck, then smoulder.
    if (surface !== "armour")
      for (let i = 0; i < 2; i++) {
        const a = random(0, Math.PI * 2),
          r = random(0.4, 1.6) * s;
        const x = at.x + Math.cos(a) * r,
          z = at.z + Math.sin(a) * r;
        this.fires.push({
          p: new THREE.Vector3(x, this.ground(x, z) + 0.15, z),
          size: random(0.6, 1.1) * Math.sqrt(s),
          flames: this.time + random(1.4, 3.6),
          until: this.time + random(7, 11),
          flame: 0,
          smoke: 0,
        });
      }
  }

  /** The flash, the air lit round it and the light it throws on everything near. */
  private blastFlash(at: THREE.Vector3, s: number, surface: BlastSurface) {
    const still = () => new THREE.Vector3();
    this.glow.spawn({
      sprite: "flash",
      position: at.clone().setY(at.y + 0.5),
      velocity: still(),
      life: 0.09,
      size: [6 * s, 12 * s],
      from: [3, 2.7, 2.3, 1],
      to: [2, 1.1, 0.45, 0],
    });
    this.glow.spawn({
      position: at.clone(),
      velocity: still(),
      life: 0.18,
      size: [8 * s, 16 * s],
      from: [2.6, 2.2, 1.7, 1],
      to: [1.4, 0.6, 0.2, 0],
    });
    // The air lit up around it for an instant, wider than the fire.
    this.glow.spawn({
      sprite: "glow",
      position: at.clone().setY(at.y + 1),
      velocity: still(),
      life: 0.3,
      size: [14 * s, 24 * s],
      from: [0.9, 0.62, 0.36, 0.55],
      to: [0.5, 0.25, 0.1, 0],
    });
    // A hard white light for a blink, then the fire's flicker for a while.
    this.flash(
      at.clone().setY(at.y + 2.5),
      240 * s,
      1.5,
      0xffa850,
      30 + 16 * s,
      0.2,
    );
  }

  /**
   * Rolling flame that swells, stalls and climbs as it burns out. Each
   * flame's soot travels with it unseen and shows as the flame chokes, so
   * the fire turns into its own smoke rather than vanishing.
   */
  private fireball(at: THREE.Vector3, s: number, surface: BlastSurface) {
    const big = surface === "armour" ? 1.2 : 1;
    // Burning steel and fuel make black oily smoke; earth, grey-brown.
    const oily = surface !== "ground" && surface !== "cover";
    const count = this.n(Math.round(7 * big) + 3);
    for (let i = 0; i < count; i++) {
      const dir = new THREE.Vector3(
        random(-1, 1),
        random(-0.1, 1.1),
        random(-1, 1),
      ).normalize();
      const position = at.clone().addScaledVector(dir, random(0.2, 0.9) * s);
      const velocity = dir
        .clone()
        .multiplyScalar(random(3, 8.5) * s * big)
        .add(new THREE.Vector3(0, random(1, 3) * s, 0));
      const life = random(0.75, 1.2) * (0.8 + 0.2 * s) * Math.sqrt(big);
      const width = random(5.5, 8) * s * big;
      this.glow.spawn({
        sprite: "fireball",
        position,
        velocity,
        life,
        size: [width * 0.38, width],
        from: [2.4, 2.1, 1.8, 1],
        to: [1.4, 1.05, 0.9, 0.85],
        drag: 3.4,
        gravity: -2.6,
        spin: random(-0.8, 0.8),
      });
      const dark = oily ? random(0.05, 0.1) : random(0.16, 0.24);
      this.smoke.spawn({
        position: position.clone(),
        velocity: velocity.clone(),
        delay: life * 0.5,
        life: random(5, 9) * (0.75 + 0.25 * s),
        size: [width * 0.7, width * random(1.5, 2.4)],
        from: [dark, dark * 0.95, dark * 0.88, oily ? 0.92 : 0.8],
        to: [0.42, 0.4, 0.37, 0],
        drag: 3.4,
        // Hot smoke is buoyant: it climbs where the flame stalled, some of
        // it faster, so the cloud draws out into a column on the wind.
        gravity: random(-8.5, -4),
        spin: random(-0.4, 0.4),
      });
    }
    // Smoke round the base glowing orange from the flames under it, rising
    // out of the fire as it grows rather than ahead of it.
    for (let i = 0; i < this.n(Math.round(5 * big)); i++)
      this.smoke.spawn({
        sprite: "firelit",
        delay: random(0.12, 0.3),
        position: at
          .clone()
          .add(
            new THREE.Vector3(
              random(-1, 1),
              random(0.4, 1.4),
              random(-1, 1),
            ).multiplyScalar(s),
          ),
        velocity: new THREE.Vector3(
          random(-2, 2),
          random(2, 5),
          random(-2, 2),
        ).multiplyScalar(Math.sqrt(s)),
        life: random(1.1, 1.8),
        size: [random(3, 4.5) * s * big, random(7, 9) * s * big],
        from: [1.5, 0.74, 0.3, 0.7],
        to: [0.22, 0.19, 0.17, 0],
        drag: 2.6,
        gravity: -1.5,
        spin: random(-0.5, 0.5),
      });
  }

  /** A hull as the scene draws it: ours as the host poses it, an enemy laid on the hill. */
  private hullPose(state: TankState, key: number): HullPose | undefined {
    if (key === 0) return state.tank;
    const t = state.weapon.targets.find((t) => t.id === key);
    if (!t || t.hp <= 0) return undefined;
    return this.poseOf(t);
  }

  /** Where a hull's engine deck is: ours is a Sherman. */
  private engineDeck(state: TankState, key: number) {
    if (key === 0) return ENGINE_DECK.sherman;
    const t = state.weapon.targets.find((t) => t.id === key);
    return t ? ENGINE_DECK[t.kind] : undefined;
  }

  /**
   * A shell that struck a hull sets its engine burning. The fire sits on the
   * engine deck in the hull's frame and rides with it; a crew that drives on
   * trails its smoke. Another hit feeds the same fire rather than lighting a
   * second one.
   */
  private ignite(state: TankState, key: number, size: number, brief = false) {
    const deck = this.engineDeck(state, key);
    if (!deck || !this.hullPose(state, key)) return;
    const flames = this.time + (brief ? random(1.2, 1.8) : random(3, 5));
    const until = this.time + (brief ? 3.5 : random(8, 11));
    const burning = this.hullFires.find((f) => f.key === key);
    if (burning) {
      burning.size = Math.min(1.7, Math.max(burning.size, size) * 1.12);
      burning.flames = Math.max(burning.flames, flames);
      burning.until = Math.max(burning.until, until);
      return;
    }
    const [right, up, forward] = deck;
    this.hullFires.push({
      key,
      right,
      up,
      forward,
      size,
      flames,
      until,
      flame: 0,
      smoke: 0,
    });
  }

  /** Engine fires: flames licking up across the deck, then black smoke. */
  private tendHullFires(state: TankState, dt: number) {
    this.hullFires = this.hullFires.filter((f) => {
      const pose = this.hullPose(state, f.key);
      if (!pose || this.time >= f.until) return false;
      // Each flame and puff rises from somewhere across the engine doors.
      const across = () => {
        const p = hullPoint(
          pose,
          f.right + random(-0.45, 0.45),
          f.up,
          f.forward + random(-0.35, 0.35),
        );
        return new THREE.Vector3(p.x, p.y, p.z);
      };
      const burning = this.time < f.flames;
      f.flame += dt * (burning ? 16 : 0) * this.density;
      while (f.flame > 1) {
        f.flame -= 1;
        this.glow.spawn({
          sprite: "fire",
          position: across(),
          velocity: new THREE.Vector3(
            random(-0.3, 0.3),
            random(1.4, 2.6),
            random(-0.3, 0.3),
          ),
          life: random(0.3, 0.55),
          size: [f.size * 0.8, f.size * 2],
          from: [1.7, 1.45, 1.2, 0.95],
          to: [1, 0.75, 0.6, 0.4],
          gravity: -1.2,
        });
      }
      f.smoke += dt * (burning ? 5 : 2.5) * this.density;
      while (f.smoke > 1) {
        f.smoke -= 1;
        const tone = burning ? random(0.08, 0.15) : random(0.22, 0.32);
        const at = across();
        this.smoke.spawn({
          position: at.setY(at.y + 0.4 * f.size),
          velocity: new THREE.Vector3(
            random(-0.25, 0.25),
            random(1.2, 2.2),
            random(-0.25, 0.25),
          ),
          life: random(2.5, 4),
          size: [f.size * 0.7, f.size * random(3.5, 5)],
          from: [tone, tone * 0.97, tone * 0.94, burning ? 0.75 : 0.45],
          to: [0.45, 0.44, 0.42, 0],
          drag: 0.9,
          gravity: -0.6,
          spin: random(-0.4, 0.4),
        });
      }
      return true;
    });
  }

  /**
   * A crew badly hurt keeps smoking from its engine deck, more the worse it
   * is, and past seven tenths gone small flames lick out there too.
   */
  private tendDamage(state: TankState, dt: number) {
    for (const t of state.weapon.targets) {
      const harm = t.hp > 0 ? 1 - t.hp / t.maxHp : 0;
      if (harm < 0.4) {
        this.damage.delete(t.id);
        continue;
      }
      const pose = this.hullPose(state, t.id);
      if (!pose) continue;
      let carry = this.damage.get(t.id);
      if (!carry) this.damage.set(t.id, (carry = { smoke: 0, flame: 0 }));
      const [right, up, forward] = ENGINE_DECK[t.kind];
      const deck = () => {
        const p = hullPoint(
          pose,
          right + random(-0.45, 0.45),
          up,
          forward + random(-0.35, 0.35),
        );
        return new THREE.Vector3(p.x, p.y, p.z);
      };
      carry.smoke += dt * (2 + 7 * (harm - 0.4)) * this.density;
      while (carry.smoke > 1) {
        carry.smoke -= 1;
        const tone = random(0.1, 0.2) + (0.7 - Math.min(0.7, harm)) * 0.3;
        this.smoke.spawn({
          position: deck(),
          velocity: new THREE.Vector3(
            random(-0.2, 0.2),
            random(1, 2),
            random(-0.2, 0.2),
          ),
          life: random(3, 4.5),
          size: [0.7, random(3.5, 5)],
          from: [tone, tone * 0.97, tone * 0.94, 0.7],
          to: [0.46, 0.45, 0.43, 0],
          drag: 0.9,
          gravity: -0.6,
          spin: random(-0.4, 0.4),
        });
      }
      if (harm < 0.7) continue;
      carry.flame += dt * 9 * this.density;
      while (carry.flame > 1) {
        carry.flame -= 1;
        this.glow.spawn({
          sprite: "fire",
          position: deck(),
          velocity: new THREE.Vector3(
            random(-0.3, 0.3),
            random(1.2, 2.2),
            random(-0.3, 0.3),
          ),
          life: random(0.3, 0.5),
          size: [0.7, 1.7],
          from: [1.6, 1.35, 1.1, 0.9],
          to: [1, 0.7, 0.55, 0.35],
          gravity: -1,
        });
      }
    }
  }

  /** Little fires licking in the crater, then a thread of smoke. */
  private tendFires(dt: number) {
    this.fires = this.fires.filter((f) => {
      const burning = this.time < f.flames;
      f.flame += dt * (burning ? 14 : 0) * this.density;
      while (f.flame > 1) {
        f.flame -= 1;
        this.glow.spawn({
          sprite: "fire",
          position: f.p
            .clone()
            .add(
              new THREE.Vector3(
                random(-0.3, 0.3),
                0,
                random(-0.3, 0.3),
              ).multiplyScalar(f.size),
            ),
          velocity: new THREE.Vector3(
            random(-0.3, 0.3),
            random(1.2, 2.4),
            random(-0.3, 0.3),
          ),
          life: random(0.35, 0.65),
          size: [f.size * 0.7, f.size * 1.3],
          from: [1.6, 1.4, 1.2, 0.95],
          to: [1, 0.8, 0.7, 0.4],
          gravity: -1,
        });
      }
      f.smoke += dt * (burning ? 4 : 2.2) * this.density;
      while (f.smoke > 1) {
        f.smoke -= 1;
        const tone = burning ? random(0.12, 0.2) : random(0.32, 0.4);
        this.smoke.spawn({
          position: f.p.clone().setY(f.p.y + f.size),
          velocity: new THREE.Vector3(
            random(-0.2, 0.2),
            random(1, 1.8),
            random(-0.2, 0.2),
          ),
          life: random(2.5, 4),
          size: [f.size * 0.8, f.size * (burning ? 4.5 : 3.5)],
          from: [tone, tone * 0.97, tone * 0.94, burning ? 0.6 : 0.35],
          to: [0.5, 0.49, 0.47, 0],
          drag: 0.8,
          gravity: -0.35,
          spin: random(-0.4, 0.4),
        });
      }
      return this.time < f.until;
    });
  }

  /**
   * What a round that ended at `at` struck, and which way that face looks:
   * a vehicle's plate (side, front, back or roof), the ground, or cover.
   */
  private struck(
    at: THREE.Vector3,
    targets: TankState["weapon"]["targets"],
    ground: number,
    incoming: THREE.Vector3,
  ): {
    surface: "armour" | "cover" | "ground";
    normal: THREE.Vector3;
    /** The enemy whose armour it was. */
    target?: TankState["weapon"]["targets"][number];
  } {
    for (const t of targets) {
      const base = t.y ?? 0;
      const c = Math.cos(t.yaw),
        sn = Math.sin(t.yaw);
      const dx = at.x - t.x,
        dz = at.z - t.z;
      const right = dx * c + dz * sn,
        ahead = dx * sn - dz * c;
      const hw = t.width / 2 + 0.4,
        hd = t.depth / 2 + 0.4,
        top = t.height + 0.4;
      if (
        Math.abs(right) > hw ||
        Math.abs(ahead) > hd ||
        at.y > base + top ||
        at.y < base - 0.2
      )
        continue;
      const fx = Math.abs(right) / hw,
        fz = Math.abs(ahead) / hd,
        fy = (at.y - base) / top;
      const normal =
        fy > 0.9 && fy > fx && fy > fz
          ? new THREE.Vector3(0, 1, 0)
          : fx > fz
            ? new THREE.Vector3(c, 0, sn).multiplyScalar(Math.sign(right) || 1)
            : new THREE.Vector3(sn, 0, -c).multiplyScalar(
                Math.sign(ahead) || 1,
              );
      return { surface: "armour", normal, target: t };
    }
    if (at.y - ground < 0.35)
      return { surface: "ground", normal: new THREE.Vector3(0, 1, 0) };
    return {
      surface: "cover",
      normal: incoming.clone().negate().setY(0.2).normalize(),
    };
  }

  /**
   * A 75 mm round striking. On armour: a white flash, sparks fanned out along
   * the ricochet with spall flying off the face, molten drops, a splash of
   * red-hot steel cooling on the plate and a puff of smoke. On a wall: stone
   * chips, a dust plume and a few sparks. In the ground: a spurt of earth.
   */
  private strike(
    at: THREE.Vector3,
    surface: "armour" | "cover" | "ground",
    normal: THREE.Vector3,
    incoming: THREE.Vector3,
    scale = 1,
  ) {
    const kind: SparkSurface = surface;
    this.sparkShower.emit(
      { at, normal, incoming, surface: kind, scale },
      this.density,
    );
    const still = () => new THREE.Vector3();
    const out = (speed: number, lift: number) =>
      normal
        .clone()
        .multiplyScalar(speed)
        .add(
          new THREE.Vector3(
            random(-1, 1) * speed * 0.6,
            random(0.2, 1) * lift,
            random(-1, 1) * speed * 0.6,
          ),
        );
    if (surface === "armour") {
      this.glow.spawn({
        sprite: "flash",
        position: at.clone(),
        velocity: still(),
        life: 0.06,
        size: [2.4 * scale, 3.6 * scale],
        from: [1, 1, 0.95, 1],
        to: [1, 0.8, 0.5, 0],
      });
      this.glow.spawn({
        position: at.clone(),
        velocity: still(),
        life: 0.1,
        size: [3 * scale, 4.5 * scale],
        from: [1, 1, 0.92, 1],
        to: [1, 0.75, 0.4, 0],
      });
      // The air round the strike lit up for an instant, soft-edged.
      this.glow.spawn({
        sprite: "glow",
        position: at.clone().addScaledVector(normal, 0.4),
        velocity: still(),
        life: 0.22,
        size: [3 * scale, 7 * scale],
        from: [1, 0.78, 0.5, 0.6],
        to: [0.7, 0.35, 0.12, 0],
      });
      // Where the round struck, the plate glows red-hot and cools.
      this.glow.spawn({
        position: at.clone().addScaledVector(normal, 0.03),
        velocity: still(),
        life: 2.2,
        size: [0.5 * scale, 0.32 * scale],
        from: [1, 0.62, 0.25, 1],
        to: [0.45, 0.05, 0.01, 0],
      });
      for (let i = 0; i < this.n(8); i++)
        this.smoke.spawn({
          position: at.clone(),
          velocity: out(random(0.8, 2.2), 1.5),
          life: random(1.2, 2.2),
          size: [0.8, 3.2],
          from: [0.36, 0.34, 0.31, 0.55],
          to: [0.58, 0.56, 0.53, 0],
          drag: 1.8,
          gravity: -0.6,
        });
      // Fire bursts back out of the struck plate and chokes into soot.
      for (let i = 0; i < this.n(4); i++) {
        const velocity = out(random(2.5, 5.5), 2).add(
          new THREE.Vector3(0, random(0.5, 1.5), 0),
        );
        const life = random(0.4, 0.65);
        const width = random(2.2, 3.2) * scale;
        const position = at.clone().addScaledVector(normal, 0.25);
        this.glow.spawn({
          sprite: "fireball",
          position,
          velocity,
          life,
          size: [width * 0.35, width],
          from: [2.2, 1.85, 1.5, 1],
          to: [1.3, 0.95, 0.8, 0.8],
          drag: 4.5,
          gravity: -3,
          spin: random(-1, 1),
        });
        const dark = random(0.06, 0.12);
        this.smoke.spawn({
          position: position.clone(),
          velocity: velocity.clone(),
          delay: life * 0.5,
          life: random(3, 5),
          size: [width * 0.6, width * 1.8],
          from: [dark, dark * 0.95, dark * 0.9, 0.85],
          to: [0.42, 0.4, 0.38, 0],
          drag: 4.5,
          gravity: -5,
          spin: random(-0.4, 0.4),
        });
      }
      this.flash(at, 45 * scale, 0.6, 0xffb060, 30, 0.25);
      return;
    }
    const stone = surface === "cover";
    this.glow.spawn({
      sprite: "flash",
      position: at.clone(),
      velocity: still(),
      life: 0.05,
      size: [1.2 * scale, 1.8 * scale],
      from: [1, 0.95, 0.85, 0.9],
      to: [1, 0.7, 0.4, 0],
    });
    // Chips of stone or clods of earth thrown out of the face.
    for (let i = 0; i < this.n(stone ? 14 : 18); i++) {
      const shade = stone ? random(0.36, 0.55) : random(0.13, 0.24);
      this.smoke.spawn({
        sprite: "dirt",
        position: at.clone(),
        velocity: out(random(2.5, 8) * scale, random(3, 9) * scale),
        life: random(0.7, 1.4),
        size: stone
          ? [random(0.05, 0.14), random(0.05, 0.14)]
          : [random(0.1, 0.26), random(0.1, 0.22)],
        from: [shade, shade * 0.95, shade * 0.88, 1],
        to: [shade, shade * 0.95, shade * 0.88, 0.85],
        gravity: 9.8,
        spin: random(-6, 6),
      });
    }
    // The dust they leave hanging.
    const tone = stone ? [0.6, 0.58, 0.54] : [0.46, 0.4, 0.3];
    for (let i = 0; i < this.n(8); i++)
      this.smoke.spawn({
        position: at.clone(),
        velocity: out(random(0.8, 2.6), random(1, 3)),
        life: random(1.6, 3),
        size: [0.7 * scale, random(2.8, 4) * scale],
        from: [tone[0], tone[1], tone[2], 0.6],
        to: [tone[0] + 0.1, tone[1] + 0.1, tone[2] + 0.1, 0],
        drag: 1.6,
        gravity: -0.3,
        spin: random(-0.5, 0.5),
      });
    this.flash(at, (stone ? 16 : 10) * scale, 0.06, 0xffe2b0);
  }

  /** White phosphorus smoke round: a white burst that boils up into a screen. */
  private smokePop(at: THREE.Vector3) {
    this.glow.spawn({
      sprite: "flash",
      position: at.clone(),
      velocity: new THREE.Vector3(),
      life: 0.08,
      size: [2, 3.2],
      from: [1, 0.95, 0.85, 0.9],
      to: [1, 0.7, 0.4, 0],
    });
    for (let i = 0; i < this.n(18); i++)
      this.smoke.spawn({
        position: at.clone(),
        velocity: new THREE.Vector3(random(-4, 4), random(1, 6), random(-4, 4)),
        life: random(2, 3.6),
        size: [1, random(4.5, 6)],
        from: [0.92, 0.92, 0.9, 0.75],
        to: [0.96, 0.96, 0.94, 0],
        drag: 2,
        gravity: -0.4,
      });
    // Burning phosphorus streamers.
    for (let i = 0; i < this.n(8); i++)
      this.glow.spawn({
        sprite: "spark",
        position: at.clone(),
        velocity: new THREE.Vector3(
          random(-1, 1),
          random(0.4, 1.2),
          random(-1, 1),
        )
          .normalize()
          .multiplyScalar(random(6, 12)),
        life: random(0.5, 0.9),
        size: [0.12, 0.06],
        from: [1, 1, 0.95, 1],
        to: [1, 0.85, 0.7, 0],
        gravity: 6,
        stretch: 0.06,
      });
  }

  /** Where a tank stands or its wreck lies: on the hill, tilted on the ground under it. */
  private poseOf(t: EnemyTarget): HullPose {
    const ground = this.terrain;
    return ground
      ? {
          x: t.x,
          y: t.y,
          z: t.z,
          yaw: t.yaw,
          pitch: restingHullPitch(ground, t),
          roll: restingHullRoll(ground, t),
        }
      : { x: t.x, y: t.y, z: t.z, yaw: t.yaw };
  }

  private wake(
    id: number,
    x: number,
    z: number,
    yaw: number,
    size: number,
    dt: number,
  ) {
    let wake = this.wakes.get(id);
    if (!wake) {
      this.wakes.set(id, { x, z, speed: 0, dust: 0, smoke: 0 });
      return;
    }
    const moved = Math.hypot(x - wake.x, z - wake.z);
    const speed = moved / dt;
    wake.x = x;
    wake.z = z;
    if (moved > 5) return; // a reset or a teleport, not driving
    const surge = Math.max(0, speed - wake.speed) / dt;
    wake.speed += (speed - wake.speed) * Math.min(1, dt * 4);
    if (wake.speed < 0.4 && surge < 1) return;
    const sin = Math.sin(yaw),
      cos = Math.cos(yaw);
    const back = 2.9 * size;
    // On the hill the hull stands on the ground under it, not at sea level.
    const floor = this.ground(x, z);
    // Exhaust: thin blue-grey haze, a dark gulp when the driver opens up.
    wake.smoke += dt * (3 + Math.min(10, surge * 2)) * this.density;
    while (wake.smoke > 1) {
      wake.smoke -= 1;
      const dark = surge > 2 ? random(0.12, 0.22) : random(0.35, 0.5);
      this.smoke.spawn({
        position: new THREE.Vector3(
          x - sin * back + cos * random(-0.5, 0.5),
          floor + 0.9,
          z + cos * back + sin * random(-0.5, 0.5),
        ),
        velocity: new THREE.Vector3(
          -sin * random(0.6, 1.4),
          random(0.3, 0.9),
          cos * random(0.6, 1.4),
        ),
        life: random(1.4, 2.4),
        size: [0.5 * size, random(2.2, 3.2) * size],
        from: [dark, dark, dark + 0.03, surge > 2 ? 0.45 : 0.22],
        to: [0.6, 0.6, 0.62, 0],
        drag: 0.8,
        gravity: -0.25,
      });
    }
    // Track dust: rolls off the rear sprockets, grows with speed.
    if (wake.speed < 1.2) return;
    wake.dust += dt * Math.min(14, wake.speed * 1.6) * this.density;
    while (wake.dust > 1) {
      wake.dust -= 1;
      const side = Math.random() < 0.5 ? -1 : 1;
      const across = side * 1.2 * size;
      this.smoke.spawn({
        position: new THREE.Vector3(
          x - sin * (back - 0.3) + cos * across,
          floor + 0.25,
          z + cos * (back - 0.3) + sin * across,
        ),
        velocity: new THREE.Vector3(
          -sin * random(0.5, 1.5) + cos * side * random(0.2, 0.8),
          random(0.4, 1.2),
          cos * random(0.5, 1.5) + sin * side * random(0.2, 0.8),
        ),
        life: random(1.6, 2.8),
        size: [0.8 * size, random(3, 4.5) * size],
        from: [0.5, 0.43, 0.32, 0.38],
        to: [0.62, 0.57, 0.47, 0],
        drag: 1.1,
        gravity: -0.05,
        spin: random(-0.5, 0.5),
      });
    }
  }

  private reset() {
    this.rounds.clear();
    this.hull.reset();
    this.jolt.reset();
    this.glow.clear();
    this.smoke.clear();
    this.embers = [];
    this.clods.length = 0;
    this.fires = [];
    this.hullFires = [];
    this.damage.clear();
    for (const d of this.decals) d.mesh.visible = false;
    this.decals = [];
    this.deathAt.clear();
    this.wreckFX.clear();
    this.wakes.clear();
    this.turretOffset.clear();
    this.primed = false;
    this.firedAt = -100;
    this.delayed = [];
    this.flashes = [];
    for (const light of this.lights) light.intensity = 0;
    this.impacts.clear();
    this.coverHits.clear();
    this.sparkShower.clear();
    this.trails.clear();
    this.enemyFlash.clear();
    this.enemyHp.clear();
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.scene.remove(
      this.glow.mesh,
      this.smoke.mesh,
      ...this.lights,
      ...this.decalPool,
    );
    this.scene.remove(this.sparkShower.mesh);
    this.glow.dispose();
    this.smoke.dispose();
    this.rounds.dispose();
    this.sparkShower.dispose();
    for (const mesh of this.decalPool) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    for (const map of this.maps) map.dispose();
  }
}

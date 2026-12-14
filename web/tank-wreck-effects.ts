import * as THREE from "three";
import type { TankState } from "./tank-core";
import { random, type Particles } from "./tank-particles";
import { hullPoint, type HullPose } from "./tank-world-pose";
import type { EnemyTarget } from "./tank-weapons";
import {
  VENTS,
  cookOffsBetween,
  fireLevel,
  turretJolt,
  wreckOf,
  type WreckSpec,
} from "./tank-wreck";

export interface GroundFire {
  p: THREE.Vector3;
  size: number;
  /** Flames until then; smoke only after. */
  flames: number;
  until: number;
  flame: number;
  smoke: number;
}

export interface Ember {
  p: THREE.Vector3;
  v: THREE.Vector3;
  age: number;
  life: number;
  hot: boolean;
}

/** The scene owns the clock, particle pools, lights and lingering effects. */
interface WreckOutputs {
  smoke: Particles;
  glow: Particles;
  density: number;
  n(count: number): number;
  poseOf(t: EnemyTarget): HullPose;
  time(): number;
  wreckAge(id: number, hp: number): number | undefined;
  flash(
    at: THREE.Vector3,
    peak: number,
    length: number,
    color: number,
    range?: number,
    tail?: number,
  ): void;
  decal(at: THREE.Vector3, radius: number, life: number): void;
  ember(value: Ember): void;
  fire(value: GroundFire): void;
  delay(value: { at: number; run: () => void }): void;
}

export class WreckEffects {
  /** Knocked-out tanks burning: their wreck and what has been spawned for it. */
  private wrecks = new Map<
    number,
    { spec: WreckSpec; seen: number; flame: number; smoke: number }
  >();

  constructor(private fx: WreckOutputs) {}

  clear() {
    this.wrecks.clear();
  }

  /**
   * A point on a wreck in the world, in its own frame (right, up, forward):
   * on the hull, or on the turret turned on its ring as the blast left it.
   */
  private wreckPoint(
    t: EnemyTarget,
    pose: HullPose,
    [right, up, forward]: readonly [number, number, number],
    onTurret = false,
  ) {
    if (!onTurret) {
      const p = hullPoint(pose, right, up, forward);
      return new THREE.Vector3(p.x, p.y, p.z);
    }
    const jolt = turretJolt(
      this.wrecks.get(t.id)?.spec ?? wreckOf(t.id),
      this.fx.wreckAge(t.id, t.hp) ?? 0,
    );
    const yaw = t.turretYaw - t.yaw + jolt.slew;
    const c = Math.cos(yaw),
      s = Math.sin(yaw);
    const r = right + jolt.shiftX,
      f = forward - jolt.shiftZ;
    const p = hullPoint(pose, r * c + f * s, up + jolt.lift, -r * s + f * c);
    return new THREE.Vector3(p.x, p.y, p.z);
  }

  /** The hull's up and the way it faces, in the world, tilted on the hill. */
  private hullAxes(pose: HullPose) {
    const o = hullPoint(pose, 0, 0, 0);
    const u = hullPoint(pose, 0, 1, 0);
    const f = hullPoint(pose, 0, 0, 1);
    return {
      up: new THREE.Vector3(u.x - o.x, u.y - o.y, u.z - o.z),
      ahead: new THREE.Vector3(f.x - o.x, f.y - o.y, f.z - o.z),
    };
  }

  /**
   * Flame blasting out of a hatch along `up` for `seconds`: a roaring jet
   * of burning propellant with smoke rolling off its top, sparks in it.
   */
  private ventJet(
    at: THREE.Vector3,
    up: THREE.Vector3,
    power: number,
    seconds: number,
  ) {
    const burst = (fade: number) => {
      const p = power * fade;
      for (let i = 0; i < this.fx.n(2); i++)
        this.fx.glow.spawn({
          sprite: i === 0 ? "fireball" : "fire",
          position: at
            .clone()
            .add(
              new THREE.Vector3(random(-0.12, 0.12), 0, random(-0.12, 0.12)),
            ),
          velocity: up
            .clone()
            .multiplyScalar(random(8, 14) * Math.sqrt(p))
            .add(
              new THREE.Vector3(random(-1, 1), 0, random(-1, 1)).multiplyScalar(
                1.2,
              ),
            ),
          life: random(0.28, 0.45),
          size: [0.55 * p + 0.2, (1.5 + random(0, 0.8)) * p],
          from: [2.2, 1.7, 1.1, 1],
          to: [1.2, 0.6, 0.35, 0.5],
          drag: 2.2,
          gravity: -1.5,
          spin: random(-1.5, 1.5),
          // Drawn out along its rush, so the jet reads as a jet.
          stretch: 0.035,
        });
      if (Math.random() < 0.5 * this.fx.density) {
        const dark = random(0.05, 0.1);
        this.fx.smoke.spawn({
          position: at.clone().addScaledVector(up, random(2, 3.5) * p),
          velocity: up
            .clone()
            .multiplyScalar(random(2.5, 4.5))
            .add(new THREE.Vector3(random(-0.6, 0.6), 0, random(-0.6, 0.6))),
          life: random(3, 5),
          size: [1.1 * p + 0.4, random(4, 6) * p + 1],
          from: [dark, dark * 0.96, dark * 0.92, 0.85],
          to: [0.4, 0.39, 0.37, 0],
          drag: 1.1,
          gravity: -1.2,
          spin: random(-0.5, 0.5),
        });
      }
      if (Math.random() < 0.4 * this.fx.density)
        this.fx.ember({
          p: at.clone(),
          v: up
            .clone()
            .multiplyScalar(random(9, 15))
            .add(new THREE.Vector3(random(-3, 3), 0, random(-3, 3))),
          age: 0,
          life: random(0.5, 1.1),
          hot: Math.random() < 0.5,
        });
    };
    const ticks = Math.max(1, Math.round(seconds / 0.05));
    for (let k = 0; k < ticks; k++) {
      // Full at once, roaring on, then guttering.
      const fade = 1 - 0.65 * (k / ticks) ** 2;
      if (k === 0) burst(fade);
      else
        this.fx.delay({
          at: this.fx.time() + k * 0.05,
          run: () => burst(fade),
        });
    }
  }

  /**
   * The moment a tank is knocked out: the charges in its racks go up inside.
   * Flame and smoke blast out of every hatch and round the turret ring as
   * the turret lifts, the engine louvres cough smoke, sparks and bits of kit
   * fly and the hull's jolt shakes the dust off the ground round it. The
   * light of it flickers over the field. No fireball over the whole tank:
   * the armour holds the blast in and it comes out where it can.
   */
  wreckBlast(t: EnemyTarget) {
    const pose = this.fx.poseOf(t);
    const vents = VENTS[t.kind];
    const { up } = this.hullAxes(pose);
    const middle = this.wreckPoint(t, pose, [0, vents.ring.up + 0.5, 0]);
    this.fx.flash(middle, 1600, 0.6, 0xffa048, 45, 0.5);
    this.fx.glow.spawn({
      sprite: "glow",
      position: middle.clone(),
      velocity: new THREE.Vector3(),
      life: 0.3,
      size: [5, 9],
      from: [1.2, 0.7, 0.35, 0.65],
      to: [0.5, 0.2, 0.06, 0],
    });
    vents.turret.forEach((v, i) =>
      this.ventJet(this.wreckPoint(t, pose, v, true), up, i ? 1 : 1.3, 0.5),
    );
    for (const v of vents.hull)
      this.ventJet(this.wreckPoint(t, pose, v), up, 0.75, 0.3);
    // Black smoke coughed out of the engine louvres.
    const engine = this.wreckPoint(t, pose, vents.engine);
    for (let i = 0; i < this.fx.n(6); i++) {
      const dark = random(0.05, 0.11);
      this.fx.smoke.spawn({
        position: engine
          .clone()
          .add(new THREE.Vector3(random(-0.5, 0.5), 0.2, random(-0.5, 0.5))),
        velocity: up
          .clone()
          .multiplyScalar(random(3, 6))
          .add(new THREE.Vector3(random(-1, 1), 0, random(-1, 1))),
        life: random(3.5, 5.5),
        size: [1.2, random(4.5, 6.5)],
        from: [dark, dark * 0.96, dark * 0.92, 0.85],
        to: [0.4, 0.39, 0.37, 0],
        drag: 1.4,
        gravity: -1,
        spin: random(-0.5, 0.5),
      });
    }
    // The blast escaping under the lifted turret, all round the ring.
    const ring = vents.ring;
    const spokes = this.fx.n(18);
    for (let k = 0; k < spokes; k++) {
      const a = (k / spokes) * Math.PI * 2 + random(-0.1, 0.1);
      const rim = this.wreckPoint(t, pose, [
        Math.cos(a) * ring.radius,
        ring.up + 0.04,
        Math.sin(a) * ring.radius,
      ]);
      const out = rim
        .clone()
        .sub(this.wreckPoint(t, pose, [0, ring.up + 0.04, 0]))
        .normalize();
      const dark = random(0.06, 0.13);
      this.fx.smoke.spawn({
        position: rim.clone(),
        velocity: out
          .clone()
          .multiplyScalar(random(3.5, 6.5))
          .addScaledVector(up, random(0.4, 1.4)),
        life: random(1.6, 3),
        size: [0.5, random(2.2, 3.2)],
        from: [dark, dark * 0.96, dark * 0.92, 0.85],
        to: [0.42, 0.41, 0.39, 0],
        drag: 2.6,
        gravity: -1.2,
        spin: random(-0.6, 0.6),
      });
      if (k % 3 === 0)
        this.fx.glow.spawn({
          sprite: "fire",
          position: rim.clone(),
          velocity: out
            .clone()
            .multiplyScalar(random(2.5, 4.5))
            .addScaledVector(up, 0.8),
          life: random(0.22, 0.38),
          size: [0.45, 1.2],
          from: [2, 1.6, 1.1, 1],
          to: [1.1, 0.55, 0.3, 0],
          drag: 3,
          gravity: -1,
        });
    }
    // Sparks and burning scraps out of the turret's hatches...
    const hatch = this.wreckPoint(t, pose, vents.turret[0], true);
    for (let i = 0; i < this.fx.n(14); i++)
      this.fx.ember({
        p: hatch.clone(),
        v: up
          .clone()
          .multiplyScalar(random(0.7, 1.3))
          .add(new THREE.Vector3(random(-0.7, 0.7), 0, random(-0.7, 0.7)))
          .normalize()
          .multiplyScalar(random(9, 18)),
        age: 0,
        life: random(0.8, 1.6),
        hot: Math.random() < 0.5,
      });
    // ...and bits of kit and hatch fittings, dark against the flame.
    for (let i = 0; i < this.fx.n(8); i++) {
      const tone = random(0.09, 0.15);
      this.fx.smoke.spawn({
        sprite: "dirt",
        position: hatch.clone(),
        velocity: up
          .clone()
          .multiplyScalar(random(5, 10))
          .add(new THREE.Vector3(random(-3, 3), 0, random(-3, 3))),
        life: random(1.2, 2),
        size: [random(0.1, 0.25), random(0.1, 0.25)],
        from: [tone, tone, tone * 0.96, 1],
        to: [tone, tone, tone * 0.96, 1],
        drag: 0.2,
        gravity: 9.8,
        spin: random(-8, 8),
        stretch: 0.012,
      });
    }
    // Fuel thrown out of the burst tanks burns on the ground behind the
    // engine for a while, and the ground under the wreck is scorched.
    const { ahead } = this.hullAxes(pose);
    for (const side of [-1, 1]) {
      const spill = this.wreckPoint(t, pose, [
        side * random(0.9, 1.6),
        0,
        vents.engine[2] - random(0.9, 1.6),
      ]);
      this.fx.fire({
        p: spill.setY(this.fx.smoke.ground(spill.x, spill.z) + 0.15),
        size: random(0.7, 1.1),
        flames: this.fx.time() + random(25, 45),
        until: this.fx.time() + random(60, 90),
        flame: 0,
        smoke: 0,
      });
    }
    this.fx.decal(
      new THREE.Vector3(t.x, this.fx.smoke.ground(t.x, t.z), t.z),
      random(3.2, 3.8),
      240,
    );
    // The hull slamming on its springs shakes the dust off the ground.
    const side = new THREE.Vector3().crossVectors(ahead, up).normalize();
    for (let i = 0; i < this.fx.n(14); i++) {
      const a = random(0, Math.PI * 2);
      const out = side
        .clone()
        .multiplyScalar(Math.cos(a))
        .addScaledVector(ahead, Math.sin(a))
        .setY(0)
        .normalize();
      const x = t.x + out.x * random(1.8, 3),
        z = t.z + out.z * random(1.8, 3);
      this.fx.smoke.spawn({
        sprite: "dirt",
        position: new THREE.Vector3(x, this.fx.smoke.ground(x, z) + 0.25, z),
        velocity: out.multiplyScalar(random(1.2, 2.6)).setY(random(0.2, 0.6)),
        life: random(1.6, 2.6),
        size: [1, random(2.6, 3.6)],
        from: [0.5, 0.45, 0.37, 0.4],
        to: [0.56, 0.52, 0.45, 0],
        drag: 1.6,
        gravity: -0.1,
        spin: random(-0.4, 0.4),
      });
    }
  }

  /**
   * A round cooking off in the racks: a jet of flame roars out of the
   * turret's hatches for a second or so, sparks shower up and a gout of
   * smoke follows; the bigger ones flash over the field and blow out of
   * the driver's hatches too.
   */
  private cookOff(t: EnemyTarget, size: number) {
    const pose = this.fx.poseOf(t);
    const vents = VENTS[t.kind];
    const { up } = this.hullAxes(pose);
    const main = this.wreckPoint(t, pose, vents.turret[0], true);
    this.fx.flash(
      main.clone().addScaledVector(up, 1),
      700 * size,
      0.25 + 0.3 * size,
      0xff9840,
      30 + 10 * size,
      0.4,
    );
    vents.turret.forEach((v, i) =>
      this.ventJet(
        this.wreckPoint(t, pose, v, true),
        up,
        (i ? 0.7 : 1.1) * size,
        0.5 + 0.8 * size,
      ),
    );
    if (size > 1)
      for (const v of vents.hull)
        this.ventJet(this.wreckPoint(t, pose, v), up, 0.6, 0.5);
  }

  /**
   * Knocked-out tanks burning out (tank-wreck.ts fireLevel): flames at the
   * hatches and across the engine deck and a column of black smoke while it
   * burns full, rounds cooking off on their schedule, then a long smoulder
   * of thinning grey smoke.
   */
  tendWrecks(state: TankState, dt: number) {
    const targets = state.weapon.targets;
    for (const id of this.wrecks.keys())
      if (!targets.some((t) => t.id === id && t.hp <= 0))
        this.wrecks.delete(id);
    for (const t of targets) {
      const age = this.fx.wreckAge(t.id, t.hp);
      if (age === undefined) continue;
      let wreck = this.wrecks.get(t.id);
      if (!wreck)
        this.wrecks.set(
          t.id,
          (wreck = {
            spec: wreckOf(t.id),
            seen: Number.isFinite(age) ? 0 : age,
            flame: 0,
            smoke: 0,
          }),
        );
      for (const c of cookOffsBetween(wreck.spec, wreck.seen, age))
        this.cookOff(t, c.size);
      wreck.seen = age;
      const level = fireLevel(age);
      const pose = this.fx.poseOf(t);
      const vents = VENTS[t.kind];
      const { up } = this.hullAxes(pose);
      // Somewhere the fire is: mostly the turret's hatches and the engine.
      const somewhere = () => {
        const pick = Math.random();
        if (pick < 0.45) {
          const v = vents.turret[Math.floor(random(0, vents.turret.length))];
          return this.wreckPoint(t, pose, v, true);
        }
        if (pick < 0.85) {
          const [r, u, f] = vents.engine;
          return this.wreckPoint(t, pose, [
            r + random(-0.5, 0.5),
            u,
            f + random(-0.4, 0.4),
          ]);
        }
        return this.wreckPoint(
          t,
          pose,
          vents.hull[Math.floor(random(0, vents.hull.length))],
        );
      };
      if (level > 0.2) {
        wreck.flame += dt * 22 * level * this.fx.density;
        while (wreck.flame > 1) {
          wreck.flame -= 1;
          const grow = 0.5 + 0.7 * level;
          this.fx.glow.spawn({
            sprite: "fire",
            position: somewhere().add(
              new THREE.Vector3(random(-0.15, 0.15), 0, random(-0.15, 0.15)),
            ),
            velocity: up
              .clone()
              .multiplyScalar(random(1.4, 2.8))
              .add(new THREE.Vector3(random(-0.3, 0.3), 0, random(-0.3, 0.3))),
            life: random(0.35, 0.6),
            size: [0.8 * grow, random(1.6, 2.2) * grow],
            from: [1.6, 1.35, 1.1, 0.95],
            to: [1, 0.7, 0.55, 0.4],
            gravity: -1.2,
          });
        }
      } else wreck.flame = 0;
      wreck.smoke += dt * (1.2 + 5 * level) * this.fx.density;
      while (wreck.smoke > 1) {
        wreck.smoke -= 1;
        // Black and oily while it burns, thinning to grey as it dies.
        const tone =
          level > 0.4 ? random(0.05, 0.12) : random(0.18, 0.3) - level * 0.1;
        const grow = 0.6 + 0.5 * level;
        this.fx.smoke.spawn({
          position: somewhere().addScaledVector(up, 0.5),
          velocity: up
            .clone()
            .multiplyScalar(random(1.5, 2.8))
            .add(new THREE.Vector3(random(-0.3, 0.3), 0, random(-0.3, 0.3))),
          life: random(4.5, 7),
          size: [1.1 * grow, random(6, 9) * grow],
          from: [tone, tone * 0.97, tone * 0.94, 0.4 + 0.4 * level],
          to: [0.42, 0.41, 0.4, 0],
          drag: 0.5,
          gravity: -0.45,
          spin: random(-0.4, 0.4),
        });
      }
    }
  }
}

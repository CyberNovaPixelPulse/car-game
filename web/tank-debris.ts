import * as THREE from "three";
import { random, type Particles } from "./tank-particles";
/** What a shell burst on. */
export type BlastSurface = "ground" | "armour" | "cover";

export class BlastDebris {
  /** Clods of earth thrown out of a crater, trailing dust as they fly. */
  clods: {
    p: THREE.Vector3;
    v: THREE.Vector3;
    age: number;
    life: number;
    size: number;
    trail: number;
  }[] = [];
  constructor(
    private smoke: Particles,
    private density: number,
    private n: (count: number) => number,
    private decal: (at: THREE.Vector3, radius: number, life: number) => void,
  ) {}

  burst(at: THREE.Vector3, s: number, floor: number, surface: BlastSurface) {
    if (surface === "ground") this.earthThrown(at, s);
    else this.debris(at, s, surface);
    this.groundShock(at, s, floor, surface);
    this.smokeColumn(at, s, surface);
  }

  /**
   * Earth flung up out of the crater: fingers of soil in a fountain, clods
   * that rain back trailing dust, a dust column climbing behind them.
   */
  private earthThrown(at: THREE.Vector3, s: number) {
    const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
    // Fingers of soil, each a spray sprite running along its own flight.
    for (let i = 0; i < this.n(9); i++) {
      const lean = random(0, 0.85),
        around = random(0, Math.PI * 2);
      const dir = v3(
        Math.sin(lean) * Math.cos(around),
        Math.cos(lean),
        Math.sin(lean) * Math.sin(around),
      );
      const brown = random(0.22, 0.34);
      this.smoke.spawn({
        sprite: "spray",
        position: at.clone().addScaledVector(dir, 1.6 * s),
        velocity: dir.multiplyScalar(random(18, 30) * Math.sqrt(s)),
        life: random(0.9, 1.3),
        size: [random(2.4, 3.4) * s, random(7, 9.5) * s],
        // Sunlit as it thins, so it pales to tan rather than sky-grey.
        from: [brown, brown * 0.8, brown * 0.6, 1],
        to: [0.56, 0.47, 0.35, 0],
        drag: 2.3,
        gravity: 5,
        stretch: 0.1,
      });
    }
    // The dark core of the column: earth and smoke punched straight up.
    for (let i = 0; i < this.n(7); i++) {
      const brown = random(0.17, 0.25);
      this.smoke.spawn({
        position: at
          .clone()
          .add(
            v3(
              random(-0.5, 0.5),
              random(0.5, 2),
              random(-0.5, 0.5),
            ).multiplyScalar(s),
          ),
        velocity: v3(
          random(-1.5, 1.5),
          random(12, 20) * Math.sqrt(s),
          random(-1.5, 1.5),
        ),
        life: random(2.2, 3.4),
        size: [random(2, 3) * s, random(7, 9) * s],
        from: [brown, brown * 0.85, brown * 0.68, 0.9],
        to: [brown + 0.22, brown + 0.18, brown + 0.14, 0],
        drag: 2.6,
        gravity: -0.3,
        spin: random(-0.4, 0.4),
      });
    }
    // Clods arcing out; each trails a thread of dust (flyClods).
    for (let i = 0; i < this.n(16); i++) {
      const lean = random(0.1, 0.95),
        around = random(0, Math.PI * 2);
      const v = v3(
        Math.sin(lean) * Math.cos(around),
        Math.cos(lean),
        Math.sin(lean) * Math.sin(around),
      ).multiplyScalar(random(8, 19) * Math.sqrt(s));
      const size = random(0.22, 0.5) * Math.sqrt(s);
      const life = random(1.4, 2.4);
      this.clods.push({
        p: at.clone(),
        v: v.clone(),
        age: 0,
        life,
        size,
        trail: 0,
      });
      const brown = random(0.14, 0.24);
      this.smoke.spawn({
        sprite: "dirt",
        position: at.clone(),
        velocity: v,
        life,
        size: [size, size],
        from: [brown, brown * 0.8, brown * 0.6, 1],
        to: [brown, brown * 0.8, brown * 0.6, 1],
        drag: 0.15,
        gravity: 9.8,
        spin: random(-6, 6),
      });
    }
    // Fine earth raining back, smeared by its own speed.
    for (let i = 0; i < this.n(26); i++)
      this.smoke.spawn({
        sprite: "dirt",
        position: at.clone(),
        velocity: v3(
          random(-6, 6),
          random(8, 20),
          random(-6, 6),
        ).multiplyScalar(Math.sqrt(s)),
        life: random(1.2, 2),
        size: [random(0.12, 0.3), random(0.12, 0.3)],
        from: [0.14, 0.11, 0.08, 1],
        to: [0.14, 0.11, 0.08, 1],
        gravity: 11,
        spin: random(-6, 6),
        stretch: 0.02,
      });
    // The dust column the spray leaves standing.
    for (let i = 0; i < this.n(12); i++) {
      const brown = random(0.28, 0.38);
      this.smoke.spawn({
        position: at
          .clone()
          .add(
            v3(random(-1, 1), random(0.5, 2), random(-1, 1)).multiplyScalar(s),
          ),
        velocity: v3(
          random(-2.5, 2.5),
          random(6, 14) * Math.sqrt(s),
          random(-2.5, 2.5),
        ),
        life: random(3.5, 5.5),
        size: [random(2.5, 3.5) * s, random(9, 12) * s],
        from: [brown, brown * 0.85, brown * 0.66, 0.82],
        to: [brown + 0.2, brown + 0.15, brown + 0.1, 0],
        drag: 2.2,
        gravity: -0.4,
        spin: random(-0.4, 0.4),
      });
    }
  }

  /** Off armour or a wall: steel or stone flying, and a puff of grit. */
  private debris(at: THREE.Vector3, s: number, surface: BlastSurface) {
    const stone = surface === "cover";
    for (let i = 0; i < this.n(stone ? 22 : 10); i++) {
      const tone = stone ? random(0.35, 0.5) : random(0.12, 0.2);
      this.smoke.spawn({
        sprite: "dirt",
        position: at.clone(),
        velocity: new THREE.Vector3(
          random(-1, 1),
          random(0.2, 1.3),
          random(-1, 1),
        )
          .normalize()
          .multiplyScalar(random(7, 17) * Math.sqrt(s)),
        life: random(1.2, 2.2),
        size: [random(0.15, 0.4), random(0.15, 0.4)],
        from: [tone, tone * 0.97, tone * 0.93, 1],
        to: [tone, tone * 0.97, tone * 0.93, 1],
        drag: 0.2,
        gravity: 9.8,
        spin: random(-8, 8),
        stretch: 0.015,
      });
    }
  }

  /**
   * The blast's breath along the ground. The pressure wave itself shows only
   * in what it lifts: a thin ring of dust whipped off the ground that races
   * out and stalls within a few metres, then the heavier skirt of dust
   * rolling after it, over whatever the ground does; and the scorch.
   */
  private groundShock(
    at: THREE.Vector3,
    s: number,
    floor: number,
    surface: BlastSurface,
  ) {
    const earth = surface === "ground";
    const near = at.y - floor < 2.5 * s;
    if (!near) return;
    const tone = earth ? [0.56, 0.49, 0.38] : [0.6, 0.58, 0.55];
    const whip = this.n(36);
    for (let i = 0; i < whip; i++) {
      const a = (i / whip) * Math.PI * 2 + random(-0.09, 0.09);
      const out = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
      const x = at.x + out.x * 0.8 * s,
        z = at.z + out.z * 0.8 * s;
      this.smoke.spawn({
        position: new THREE.Vector3(x, this.smoke.ground(x, z) + 0.3, z),
        velocity: out
          .multiplyScalar(random(28, 40) * Math.sqrt(s))
          .setY(random(0.6, 1.6)),
        life: random(0.6, 1),
        size: [0.6 * s, random(2.6, 3.6) * s],
        from: [tone[0] + 0.06, tone[1] + 0.06, tone[2] + 0.06, 0.5],
        to: [tone[0] + 0.14, tone[1] + 0.14, tone[2] + 0.15, 0],
        drag: 5.5,
        gravity: -0.3,
        spin: random(-0.5, 0.5),
      });
    }
    const ring = this.n(24);
    for (let i = 0; i < ring; i++) {
      const a = (i / ring) * Math.PI * 2 + random(-0.1, 0.1);
      const out = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
      const x = at.x + out.x * 1.2 * s,
        z = at.z + out.z * 1.2 * s;
      this.smoke.spawn({
        position: new THREE.Vector3(x, this.smoke.ground(x, z) + 0.5, z),
        velocity: out.multiplyScalar(random(9, 16) * s).setY(random(0.5, 1.5)),
        life: random(1.8, 2.8),
        size: [1.8 * s, random(6, 7.5) * s],
        from: [tone[0], tone[1], tone[2], 0.6],
        to: [tone[0] + 0.1, tone[1] + 0.11, tone[2] + 0.12, 0],
        drag: 2.6,
        gravity: -0.15,
        spin: random(-0.4, 0.4),
      });
    }
    if (surface !== "armour") this.decal(at, 2.4 * s, 16);
  }

  /** Smoke left hanging: dark and oily off burning steel, browner off earth. */
  private smokeColumn(at: THREE.Vector3, s: number, surface: BlastSurface) {
    const oily = surface !== "ground";
    for (let i = 0; i < this.n(oily ? 8 : 5); i++) {
      const dark = oily ? random(0.07, 0.12) : random(0.18, 0.26);
      this.smoke.spawn({
        position: at
          .clone()
          .add(
            new THREE.Vector3(
              random(-2, 2),
              random(1, 3),
              random(-2, 2),
            ).multiplyScalar(s),
          ),
        velocity: new THREE.Vector3(
          random(-2.5, 2.5),
          random(3, 7),
          random(-2.5, 2.5),
        ),
        delay: random(0.15, 0.6),
        life: random(7, 11),
        size: [3 * s, random(11, 14) * s],
        from: [dark, dark * 0.96, dark * 0.92, 0.88],
        to: [0.42, 0.4, 0.38, 0],
        drag: 1.2,
        gravity: -2.2,
        spin: random(-0.3, 0.3),
      });
    }
  }

  /** Thrown clods fly on, each trailing dust; a landing kicks up a puff. */
  flyClods(dt: number) {
    this.clods = this.clods.filter((c) => {
      c.age += dt;
      // Same flight as the clod's sprite (Particles.step, drag 0.15).
      const damping = Math.exp(-0.15 * dt);
      c.v.multiplyScalar(damping);
      c.p.addScaledVector(c.v, dt);
      c.v.y -= 9.8 * dt;
      const floor = this.smoke.ground(c.p.x, c.p.z);
      if (c.p.y <= floor + 0.05 && c.v.y < 0) {
        this.smoke.spawn({
          position: c.p.clone().setY(floor + 0.3),
          velocity: new THREE.Vector3(c.v.x * 0.2, 1.2, c.v.z * 0.2),
          life: random(1, 1.6),
          size: [c.size * 2, c.size * 7],
          from: [0.5, 0.44, 0.34, 0.55],
          to: [0.6, 0.55, 0.46, 0],
          drag: 2,
          gravity: -0.2,
        });
        return false;
      }
      c.trail += dt;
      while (c.trail > 0.045) {
        c.trail -= 0.045;
        if (Math.random() > this.density) continue;
        const fade = 1 - c.age / c.life;
        this.smoke.spawn({
          position: c.p.clone(),
          velocity: c.v.clone().multiplyScalar(0.08),
          life: random(0.8, 1.3),
          size: [c.size * 2, c.size * 6.5],
          from: [0.38, 0.32, 0.25, 0.65 * fade + 0.2],
          to: [0.56, 0.51, 0.43, 0],
          drag: 1.8,
          gravity: -0.15,
          spin: random(-0.5, 0.5),
        });
      }
      return c.age < c.life;
    });
  }
}

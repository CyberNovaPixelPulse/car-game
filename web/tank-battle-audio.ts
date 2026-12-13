import type { CrewRole } from "./crew";
import type { TankState } from "./tank-core";
import type { OneShot } from "./tank-audio-synth";
import { cookOffsBetween, wreckOf } from "./tank-wreck";

/** Speed of sound: far guns are heard after their flash. */
const SOUND_SPEED = 343;

export interface PlayOptions {
  gain?: number;
  pan?: number;
  detune?: number;
  /** Low-pass cutoff for distance; omitted means unfiltered. */
  lowpass?: number;
  /** A battlefield sound: muffled by the hull, open-air when the loader is up top. */
  world?: boolean;
  /** Name of a recorded sample (public/audio/manifest.json) to use instead, if loaded. */
  sample?: string;
  /** Recorded takes to prefer (`name` or `name-1`, `name-2`…); synthesis if none loaded. */
  prefer?: string;
  /** Extra level for a preferred recording, to sit as loud as the synthesis it replaces. */
  preferGain?: number;
  /** Route straight here instead of by kind and listener position. */
  destination?: AudioNode;
  /** Play only this stretch of the recording, seconds; it fades out at the end. */
  slice?: [from: number, to: number];
}
export type Play = (kind: OneShot, at: number, options?: PlayOptions) => void;

export interface Listener {
  role: CrewRole;
  outside: boolean;
}

/**
 * Battlefield sounds read from snapshot edges: enemy guns, incoming rounds,
 * our shell impacts, knocked-out tanks, the roof machine gun, repair tools
 * and the distant front. Presentation only.
 */
export class BattleSounds {
  private enemyFlash = new Map<number, number>();
  private enemyHp = new Map<number, number>();
  /** Knocked-out tanks: battle time they went up, and how far we have heard. */
  private wrecks = new Map<number, { died: number; heard: number }>();
  private impacts = new Set<number>();
  private passed = new Set<number>();
  private hitAt = -100;
  private bowShots = 0;
  private nextArtillery = 0;
  private nextRepair = 0;

  remember(state: TankState) {
    for (const t of state.weapon.targets) {
      this.enemyFlash.set(t.id, t.flashUntil);
      this.enemyHp.set(t.id, t.hp);
    }
    for (const i of state.weapon.impacts) this.impacts.add(i.id);
    for (const p of state.battle.projectiles) this.passed.add(p.id);
    this.hitAt = state.battle.lastHitAt;
    this.bowShots = state.weapon.bow?.shots ?? 0;
  }

  present(state: TankState, listener: Listener, now: number, play: Play) {
    const { tank, weapon: w, battle, turret } = state;
    const facing =
      tank.yaw +
      (listener.role === "driver"
        ? 0
        : listener.outside
          ? w.mg.yaw
          : turret.yaw);
    const place = (x: number, z: number) => {
      const dx = x - tank.x;
      const dz = z - tank.z;
      const distance = Math.hypot(dx, dz);
      const bearing = Math.atan2(dx, -dz) - facing;
      return {
        distance,
        pan: Math.sin(bearing) * 0.85,
        // Behind the listener sounds a touch duller, as the head shadows it.
        lowpass:
          (600 + 15000 * Math.exp(-distance / 28)) *
          (Math.cos(bearing) < 0 ? 0.7 : 1),
        gain: Math.max(0.18, Math.min(1, 14 / Math.max(1, distance))),
        at: now + distance / SOUND_SPEED,
      };
    };

    for (const t of w.targets) {
      const flash = this.enemyFlash.get(t.id);
      if (
        flash !== undefined &&
        t.flashUntil > flash &&
        t.flashUntil > state.time
      ) {
        const p = place(t.x, t.z);
        // The recorded gun, heard across the field, layered over the synthesis.
        play("enemy-cannon", p.at, {
          sample: "cannon",
          world: true,
          gain: p.gain * 0.8,
          pan: p.pan,
          lowpass: p.lowpass * 0.6,
          detune: t.kind === "tiger" ? -250 : -100,
        });
        play("enemy-cannon", p.at, {
          world: true,
          gain: p.gain * 1.1,
          pan: p.pan,
          lowpass: p.lowpass,
          // The Tiger's 88 is deeper than the Panzer IV's 75.
          detune: t.kind === "tiger" ? -250 : 0,
        });
      }
      const hp = this.enemyHp.get(t.id);
      if (hp !== undefined && hp > 0 && t.hp <= 0) {
        const p = place(t.x, t.z);
        // The recorded roar of a tank going up (manifest "wreck-blast"),
        // else the synthesis.
        play("cook-off", p.at, {
          prefer: "wreck-blast",
          preferGain: 1.7,
          world: true,
          gain: p.gain * 1.2,
          pan: p.pan,
          lowpass: p.lowpass,
        });
        this.wrecks.set(t.id, { died: state.time, heard: 0 });
      }
      // Its rounds cooking off on the wreck's schedule (tank-wreck.ts), the
      // same moments the jets of flame blow out of its hatches: a muffled
      // thump inside the hull and the crackle of the charges going.
      const wreck = this.wrecks.get(t.id);
      if (wreck && t.hp <= 0) {
        const age = state.time - wreck.died;
        for (const c of cookOffsBetween(wreckOf(t.id), wreck.heard, age)) {
          const p = place(t.x, t.z);
          play("cook-off", p.at, {
            world: true,
            gain: p.gain * (0.35 + 0.3 * c.size),
            pan: p.pan,
            lowpass: Math.min(p.lowpass, 2600),
            detune: -200 + Math.random() * 300,
            slice: [0.38, 0.38 + 0.9 + 0.9 * c.size],
          });
          if (c.size > 0.9)
            play("explosion", p.at, {
              prefer: "explosion",
              preferGain: 2.5,
              world: true,
              gain: p.gain * 0.35 * c.size,
              pan: p.pan,
              lowpass: Math.min(p.lowpass, 900),
              detune: -300,
            });
        }
        wreck.heard = age;
      }
      this.enemyFlash.set(t.id, t.flashUntil);
      this.enemyHp.set(t.id, t.hp);
    }

    for (const id of this.wrecks.keys())
      if (!w.targets.some((t) => t.id === id)) this.wrecks.delete(id);

    for (const impact of w.impacts) {
      if (this.impacts.has(impact.id)) continue;
      this.impacts.add(impact.id);
      const p = place(impact.x, impact.z);
      play(
        impact.shell === "he"
          ? "explosion"
          : impact.shell === "ap"
            ? "ap-impact"
            : "smoke-pop",
        p.at,
        {
          world: true,
          gain: p.gain * 1.2,
          pan: p.pan,
          lowpass: p.lowpass,
          // A recorded shell burst (manifest "explosion", "explosion-1"…,
          // one picked at random) replaces the synthesis when listed.
          ...(impact.shell === "he"
            ? { prefer: "explosion", preferGain: 2.5 }
            : {}),
        },
      );
    }
    if (this.impacts.size > 64)
      this.impacts = new Set(w.impacts.map((i) => i.id));

    // Enemy rounds that miss but pass close by crack overhead.
    for (const shot of battle.projectiles) {
      if (this.passed.has(shot.id)) continue;
      const p = place(shot.x, shot.z);
      if (p.distance < 7) {
        this.passed.add(shot.id);
        play("near-miss", now, { world: true, gain: 0.9, pan: p.pan });
      }
    }
    if (this.passed.size > 64)
      this.passed = new Set(battle.projectiles.map((p) => p.id));

    if (battle.lastHitAt !== this.hitAt && battle.lastDamage) {
      // Struck armour rings through the whole crew compartment.
      play("armour-hit", now, {
        gain: 0.75 + 0.03 * battle.lastDamage,
        detune: battle.lastDamage >= 10 ? -150 : 0,
      });
    }
    this.hitAt = battle.lastHitAt;

    // The loader's M2 is voiced round by round by TankVehicleAudio.

    // The bow gun itself is voiced round by round by TankVehicleAudio, like
    // the M2. Its rounds glancing off armour whine away.
    const bow = w.bow;
    if (bow) {
      for (const t of bow.tracers.filter((t) => t.id > this.bowShots)) {
        if (t.hit) {
          const p = place(t.endX, t.endZ);
          play("ricochet", p.at, {
            world: true,
            gain: Math.min(0.7, p.gain),
            pan: p.pan,
            lowpass: p.lowpass,
            detune: (Math.random() - 0.5) * 500,
          });
        }
      }
      this.bowShots = bow.shots;
    }

    if (state.repair.status === "repairing") {
      if (now >= this.nextRepair) {
        play(Math.random() < 0.6 ? "wrench" : "hammer", now, {
          gain: 0.6,
          pan: -0.3 + Math.random() * 0.2,
        });
        this.nextRepair = now + 0.55 + Math.random() * 0.7;
      }
    } else this.nextRepair = now + 0.2;

    // The wider front: guns far beyond this field, every so often.
    if (!battle.failed && !battle.won) {
      if (this.nextArtillery === 0)
        this.nextArtillery = now + 5 + Math.random() * 8;
      if (now >= this.nextArtillery) {
        const salvo = 1 + Math.floor(Math.random() * 3);
        const pan = (Math.random() - 0.5) * 1.4;
        for (let i = 0; i < salvo; i++)
          play("artillery", now + i * (0.4 + Math.random() * 0.9), {
            // The recorded shell bursts, dulled and deepened by the miles.
            prefer: "explosion",
            preferGain: 2.5,
            world: true,
            gain: 0.22 + Math.random() * 0.22,
            pan: pan + (Math.random() - 0.5) * 0.2,
            lowpass: 700,
            detune: -150 - Math.random() * 250,
          });
        this.nextArtillery = now + 9 + Math.random() * 18;
      }
    }
  }
}

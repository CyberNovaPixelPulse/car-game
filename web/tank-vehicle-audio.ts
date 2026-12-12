import type { CrewRole } from "./crew";
import type { TankState } from "./tank-core";
import {
  AIMING,
  BOW_MG,
  DRIVING,
  ENGINE,
  MG_RELOAD_MOTION,
  MG_RULES,
} from "./tank-settings";
import { M2Voice, parseM2Burst, type M2Burst } from "./tank-m2-audio";
import type { ShellType } from "./tank-weapons";
import { BattleSounds, type PlayOptions } from "./tank-battle-audio";
import { VARIANTS, renderOneShot, type OneShot } from "./tank-audio-synth";
import { CrewChatter } from "./tank-crew-chatter";
import { audioOutput, volume } from "./tank-volume";

export interface TankAudioFrame {
  role: CrewRole;
  /** The crew member's own sound switch. */
  enabled: boolean;
  /** False while the battle is paused; continuous layers fall silent. */
  active: boolean;
}

/** M4A3 Sherman, Ford GAA V8: idle and governed speeds. */
/**
 * Continental R975 9-cylinder radial (M4 / M4A1 Sherman). Matched to a
 * startup recording: idle crank ~18.5 Hz with the firing peak at 4.5x crank
 * (~83 Hz), high idle ~23 Hz, a raspy spectrum centred near 1 kHz and a
 * heavy cycle-to-cycle lope.
 */
/** Audible track-link spacing on the sprocket, metres. */
const LINK_PITCH = 0.34;
/**
 * The crew's own engine recording (public/audio, cut by
 * tools/audio/make_recorded_sfx.py): a cold start that catches 1.5 s in, the
 * run-up from idle to cruise, and a loop of the cruise. Levels are relative to
 * the synthesized engine, which stays underneath as the idle bed.
 */
const ENGINE_TAKE = {
  catchAt: 1.5,
  /**
   * The run-up starts here in its file, just before the throttle opens
   * (2.0 s); it then climbs through a gear change to cruise by 10.5 s.
   */
  runUpFrom: 1.7,
  /** rpm (in this model's scale) at which the cruise loop plays at its own pitch. */
  cruiseRpm: ENGINE.idle + (ENGINE.governed - ENGINE.idle) * 0.55,
  start: 1,
  runUp: 0.95,
  cruise: 0.9,
} as const;
/** Sounds made inside the turret are not muffled by the armour. */
const INTERIOR = new Set<OneShot>([
  "recoil",
  "runout",
  "rattle",
  "breech",
  "ram",
  "rack",
  "handle",
  "case",
  "tick",
  "clunk",
  "click",
  "armour-hit",
]);

const clamp01 = (value: number) => Math.max(0, Math.min(1, value));

interface Graph {
  master: GainNode;
  /** Weapons, impacts and explosions, at the player's combat volume. */
  combat: GainNode;
  /** Engine, tracks, turret drive and wind, at the vehicle volume. */
  machine: GainNode;
  /** The crew's recorded call-outs, at the voice volume. */
  voiceLevel: GainNode;
  /** Hull muffling for combat sounds. */
  cabin: BiquadFilterNode;
  /** The same muffling for the vehicle's own noise. */
  machineCabin: BiquadFilterNode;
  /** The bow gun, panned toward the ball mount for the driver beside it. */
  bowPan: StereoPannerNode;
  space: ConvolverNode;
  spaceSend: GainNode;
  wind: GainNode;
  voice: AudioNode;
  sources: AudioScheduledSourceNode[];
  engine: {
    firing: OscillatorNode;
    lope: OscillatorNode;
    exhaust: BiquadFilterNode;
    drive: GainNode;
    tone: BiquadFilterNode;
    level: GainNode;
    fan: BiquadFilterNode;
    fanLevel: GainNode;
  };
  tracks: {
    rumble: GainNode;
    grind: GainNode;
    squeal: GainNode;
  };
  turret: {
    whine: OscillatorNode;
    whineHigh: OscillatorNode;
    whineLevel: GainNode;
    gearRate: OscillatorNode;
    gearLevel: GainNode;
  };
}

/**
 * Presentation-only tank sound. Continuous layers follow the snapshot's
 * motion; one-shots fire on snapshot edges. Nothing here feeds back into rules.
 */
export class TankVehicleAudio {
  private context?: AudioContext;
  private graph?: Graph;
  private buffers = new Map<string, AudioBuffer>();
  private recorded = new Map<string, AudioBuffer | null>();
  private recordedLoad?: Promise<void>;
  private primed = false;
  private enabled = true;
  private timers: number[] = [];
  private last = {
    time: 0,
    speed: 0,
    shots: 0,
    mgShots: 0,
    bowShots: 0,
    chamber: "empty" as TankState["weapon"]["chamber"],
    mode: "loading" as TankState["weapon"]["mode"],
    step: 0,
    failed: false,
    /** When the M2's belt change under way ends; 0 if none. */
    reload: 0,
  };
  private load = 0;
  private strain = 0;
  private rpm: number = ENGINE.idle;
  private rpmPeak: number = ENGINE.idle;
  private nextPop = 0;
  private ignitionAt = Number.POSITIVE_INFINITY;
  private nextClack = 0;
  private nextTick = 0;
  private traversing = false;
  private duckUntil = 0;
  private outside = false;
  private battle = new BattleSounds();
  /** The crew's intercom: fire commands, sensings and shouting. */
  private chatter = new CrewChatter();
  private recordedReady = false;
  /** The M2 burst recording, sliced round by round (public/audio/mg-burst.wav). */
  private m2Burst?: M2Burst;
  private m2?: M2Voice;
  private bow?: M2Voice;
  /** Recorded engine layers; they belong to the current graph. */
  private cruise?: { source: AudioBufferSourceNode; gain: GainNode };
  private runUp?: {
    source: AudioBufferSourceNode;
    gain: GainNode;
    endsAt: number;
    fading: boolean;
  };
  private stillFor = 0;
  /** After a recorded start the synthesized engine fades in under its tail. */
  private synthFade = { from: 0, to: 0 };

  /** Danger beeps must stay audible over the engine: dip the tank briefly. */
  duck(seconds = 0.45) {
    if (!this.context || !this.graph) return;
    this.duckUntil = this.context.currentTime + seconds;
    this.graph.master.gain.setTargetAtTime(
      1.24 * 0.4,
      this.context.currentTime,
      0.015,
    );
  }

  /** Station changed or battle left: tear down the graph; the next frame rebuilds it. */
  reset() {
    this.stop();
    this.primed = false;
    this.battle = new BattleSounds();
    this.chatter.reset();
  }

  stop() {
    this.m2?.stop();
    this.bow?.stop();
    for (const timer of this.timers) clearTimeout(timer);
    this.timers = [];
    this.chatter.stop();
    const graph = this.graph;
    this.graph = undefined;
    const runUp = this.runUp;
    this.runUp = undefined;
    this.cruise = undefined;
    if (!graph || !this.context) return;
    if (runUp)
      try {
        runUp.source.stop(this.context.currentTime + 0.25);
      } catch {
        /* already stopped */
      }
    const now = this.context.currentTime;
    graph.master.gain.cancelScheduledValues(now);
    graph.master.gain.setTargetAtTime(0, now, 0.04);
    setTimeout(() => {
      for (const source of graph.sources)
        try {
          source.stop();
        } catch {
          /* already stopped */
        }
      graph.master.disconnect();
    }, 250);
  }

  present(
    state: TankState,
    audio: AudioContext | undefined,
    frame: TankAudioFrame,
  ) {
    if (!audio || audio.state !== "running") {
      this.remember(state);
      return;
    }
    if (audio !== this.context) {
      this.stop();
      this.context = audio;
      this.buffers.clear();
    }
    const fresh = !this.graph;
    const graph = (this.graph ??= this.build(audio));
    const now = audio.currentTime;
    this.m2Voice()?.heartbeat(state.time, now);
    this.bowVoice()?.heartbeat(state.time, now);
    const w = state.weapon;
    const outside = frame.role === "loader" && w.mode === "machine-gun";
    this.outside = outside;

    if (this.enabled !== frame.enabled) {
      this.enabled = frame.enabled;
      this.chatter.setEnabled(frame.enabled);
    }
    const ducked = now < this.duckUntil ? 0.4 : 1;
    graph.master.gain.setTargetAtTime(
      frame.enabled ? 1.24 * ducked : 0,
      now,
      ducked < 1 ? 0.015 : 0.12,
    );
    // Closed hatches cut the highs; a loader up on the machine gun hears the open field.
    graph.cabin.frequency.setTargetAtTime(outside ? 15000 : 2600, now, 0.12);
    graph.machineCabin.frequency.setTargetAtTime(
      outside ? 15000 : 2600,
      now,
      0.12,
    );
    // The player's volume per part, eased so a dragged slider never clicks.
    const volumes = volume();
    graph.combat.gain.setTargetAtTime(volumes.combat, now, 0.05);
    graph.machine.gain.setTargetAtTime(volumes.vehicle, now, 0.05);
    graph.voiceLevel.gain.setTargetAtTime(volumes.voice, now, 0.05);
    graph.spaceSend.gain.setTargetAtTime(outside ? 0.55 : 0.06, now, 0.12);
    // Wind over the hull: barely there behind armour, a steady gust outside.
    graph.wind.gain.setTargetAtTime(outside ? 0.09 : 0.012, now, 0.3);

    if (fresh) {
      this.synthFade = { from: 0, to: 0 };
      this.stillFor = 0;
      // A new battle starts with a cold engine; a station switch mid-battle does not.
      if (state.time < 1.5) this.coldStart(now);
      else this.ignitionAt = now;
    }
    if (!this.primed) {
      this.primed = true;
      this.remember(state);
      this.continuous(state, frame, graph, now, 0);
      return;
    }
    const dt = state.time - this.last.time;
    this.continuous(state, frame, graph, now, dt);
    if (frame.enabled) {
      this.events(state, frame.role, outside, now);
      this.battle.present(
        state,
        { role: frame.role, outside },
        now,
        (kind, at, options) => this.play(kind, at, options),
      );
    } else this.battle.remember(state);
    if (frame.active) this.chatter.present(state);
    this.remember(state);
  }

  /** The recorded start if it has decoded (waiting briefly for it), else the synthesized one. */
  private coldStart(now: number) {
    const graph = this.graph!;
    const take = this.recorded.get("engine-start");
    if (take) return this.recordedStart(now, take);
    if (this.recordedReady || !this.recordedLoad) return this.synthStart(now);
    // The first battle can open before the recordings decode: hold the engine
    // for them, never longer than a moment.
    this.ignitionAt = Number.POSITIVE_INFINITY;
    const waiting = () =>
      this.graph === graph && this.ignitionAt === Number.POSITIVE_INFINITY;
    const giveUp = window.setTimeout(() => {
      if (waiting()) this.synthStart(this.context!.currentTime);
    }, 2500);
    this.timers.push(giveUp);
    void this.recordedLoad.then(() => {
      if (!waiting()) return;
      clearTimeout(giveUp);
      const at = this.context!.currentTime;
      const late = this.recorded.get("engine-start");
      if (late) this.recordedStart(at, late);
      else this.synthStart(at);
    });
  }

  private recordedStart(now: number, take: AudioBuffer) {
    this.play("starter", now, {
      sample: "engine-start",
      gain: ENGINE_TAKE.start,
      destination: this.graph!.machineCabin,
      detune: 0,
    });
    this.ignitionAt = now + ENGINE_TAKE.catchAt;
    this.synthFade = {
      from: now + take.duration - 2.8,
      to: now + take.duration - 0.4,
    };
  }

  private synthStart(now: number) {
    this.play("starter", now + 0.05, { gain: 0.8 });
    this.ignitionAt = now + 1.45;
    // The radial catches with a ragged volley of exhaust pops.
    for (let i = 0; i < 4; i++)
      this.play("backfire", now + 1.45 + i * (0.12 + Math.random() * 0.22), {
        world: true,
        gain: 0.55 + Math.random() * 0.3,
        pan: 0.25,
      });
  }

  /**
   * Recorded engine while driving: the run-up from idle to cruise when the
   * tank pulls away from a halt, then the cruise loop, its pitch following
   * the revs. Returns how much of the engine the recordings now carry.
   */
  private recordedEngine(
    state: TankState,
    graph: Graph,
    now: number,
    dt: number,
    running: boolean,
    rpm: number,
  ) {
    const context = this.context!;
    const loop = this.recorded.get("engine-run");
    const runUpTake = this.recorded.get("engine-drive");
    if (!loop && !runUpTake) return 0;
    const moving = Math.abs(state.tank.speed);
    // While the recorded start is still idling, it is the engine.
    const starting = now < this.synthFade.to;
    if (
      runUpTake &&
      running &&
      !starting &&
      !this.runUp &&
      this.stillFor > 1.5 &&
      moving > 0.25 &&
      this.load > 0.2
    ) {
      const source = context.createBufferSource();
      source.buffer = runUpTake;
      const gain = context.createGain();
      gain.gain.value = ENGINE_TAKE.runUp;
      source.connect(gain).connect(graph.machineCabin);
      source.start(now, ENGINE_TAKE.runUpFrom);
      source.onended = () => gain.disconnect();
      this.runUp = {
        source,
        gain,
        endsAt: now + runUpTake.duration - ENGINE_TAKE.runUpFrom,
        fading: false,
      };
    }
    if (moving < 0.15) this.stillFor += Math.max(0, dt);
    else this.stillFor = 0;
    let runUpMix = 0;
    const r = this.runUp;
    if (r) {
      const left = r.endsAt - now;
      if (left <= 0) this.runUp = undefined;
      else if (!r.fading && (!running || (moving < 0.4 && this.load < 0.02))) {
        // Pulled up short: let the run-up die away instead of revving on.
        r.fading = true;
        r.gain.gain.setTargetAtTime(0, now, 0.15);
        r.source.stop(now + 0.7);
        r.endsAt = now + 0.7;
      } else if (!r.fading) {
        runUpMix = clamp01(left / 1.2);
        r.gain.gain.setTargetAtTime(ENGINE_TAKE.runUp * runUpMix, now, 0.1);
      }
    }
    if (loop && !this.cruise) {
      const source = context.createBufferSource();
      source.buffer = loop;
      source.loop = true;
      const gain = context.createGain();
      gain.gain.value = 0;
      source.connect(gain).connect(graph.machineCabin);
      source.start(now, Math.random() * loop.duration);
      graph.sources.push(source);
      this.cruise = { source, gain };
    }
    const cruise = running && !starting ? clamp01(moving / 1.2) : 0;
    const rev = clamp01((rpm - ENGINE.idle) / (ENGINE.governed - ENGINE.idle));
    if (this.cruise) {
      this.cruise.gain.gain.setTargetAtTime(
        ENGINE_TAKE.cruise * cruise * (0.6 + 0.4 * rev) * (1 - runUpMix),
        now,
        0.25,
      );
      this.cruise.source.playbackRate.setTargetAtTime(
        Math.max(0.8, Math.min(1.25, rpm / ENGINE_TAKE.cruiseRpm)),
        now,
        0.15,
      );
    }
    return Math.max(cruise, runUpMix);
  }

  private remember(state: TankState) {
    this.battle.remember(state);
    const w = state.weapon;
    this.last = {
      time: state.time,
      speed: state.tank.speed,
      shots: w.shotsFired,
      mgShots: w.mg.shots,
      bowShots: w.bow?.shots ?? 0,
      chamber: w.chamber,
      mode: w.mode,
      step: Math.floor(w.loadProgress * 4),
      failed: state.battle.failed,
      reload: w.mg.belt?.reloadUntil ?? 0,
    };
  }

  private continuous(
    state: TankState,
    frame: TankAudioFrame,
    graph: Graph,
    now: number,
    dt: number,
  ) {
    const { tank, turret } = state;
    const alive = !state.battle.failed;
    const running = alive && frame.active && now >= this.ignitionAt;
    const speed = clamp01(Math.abs(tank.speed) / DRIVING.forward);
    const turn = clamp01(Math.abs(tank.turnRate) / DRIVING.turnRate);

    // Engine load: acceleration, steering and pushing against a wall.
    if (dt > 0) {
      const accel = (Math.abs(tank.speed) - Math.abs(this.last.speed)) / dt;
      const k = Math.min(1, dt * 6);
      this.load += (clamp01(accel / DRIVING.acceleration) - this.load) * k;
      this.strain = tank.blocked ? 1 : Math.max(0, this.strain - dt * 1.5);
    }
    const effort = clamp01(
      0.55 * speed + 0.5 * this.load + 0.2 * turn + 0.6 * this.strain,
    );
    let rpm = ENGINE.idle + (ENGINE.governed - ENGINE.idle) * effort;
    const sinceIgnition = now - this.ignitionAt;
    // Catching on the starter: stumble, flare to ~2000 rpm, settle to idle.
    if (sinceIgnition >= 0 && sinceIgnition < 2.4)
      rpm = Math.max(
        rpm,
        ENGINE.idle +
          950 *
            Math.exp(-sinceIgnition / 0.7) *
            Math.min(1, sinceIgnition / 0.35),
      );
    // A cold radial at idle hunts and chugs; it smooths out under load.
    rpm *= 1 + (Math.random() - 0.5) * (0.07 - 0.05 * effort);
    // Lifting off after revving makes the exhaust pop and crackle.
    if (frame.enabled && running && now >= this.nextPop) {
      const lift = this.rpmPeak - rpm > 380;
      const idlePop = effort < 0.15 && Math.random() < 0.006;
      if (lift || idlePop) {
        const pops = lift ? 1 + Math.floor(Math.random() * 3) : 1;
        for (let i = 0; i < pops; i++)
          this.play("backfire", now + i * (0.08 + Math.random() * 0.15), {
            world: true,
            gain: (lift ? 0.6 : 0.35) * (0.7 + Math.random() * 0.5),
            pan: 0.25,
            detune: (Math.random() - 0.5) * 400,
          });
        this.nextPop = now + 0.6 + Math.random() * 0.8;
        this.rpmPeak = rpm;
      }
    }
    this.rpmPeak = Math.max(rpm, this.rpmPeak - (dt > 0 ? dt * 900 : 0));
    this.rpm = rpm;
    // The oscillator runs at cam speed (half crank) so its harmonic series
    // holds the half-orders that give a radial its lumpy, uneven beat.
    const cam = rpm / 120;
    const firing = (rpm / 60) * ENGINE.order;
    const rev = clamp01((rpm - ENGINE.idle) / (ENGINE.governed - ENGINE.idle));
    const e = graph.engine;
    const ramp = 0.07;
    e.firing.frequency.setTargetAtTime(cam, now, ramp);
    e.lope.frequency.setTargetAtTime(rpm / 60, now, ramp);
    e.exhaust.frequency.setTargetAtTime(firing * 10, now, ramp);
    // Stumbling first seconds, then a steady but rough chug.
    const stumble =
      sinceIgnition >= 0 && sinceIgnition < 0.9 && Math.random() < 0.35
        ? 0.3
        : 1;
    const chug = 1 + (Math.random() - 0.5) * 0.3 * (1 - effort);
    e.drive.gain.setTargetAtTime(
      (0.9 + 1.4 * this.load + this.strain) * chug * stumble,
      now,
      0.03,
    );
    e.tone.frequency.setTargetAtTime(
      1100 + rev * 2600 + this.load * 1200,
      now,
      0.1,
    );
    e.fan.frequency.setTargetAtTime(380 + rpm * 0.32, now, 0.2);
    e.fanLevel.gain.setTargetAtTime(running ? 0.018 + 0.03 * rev : 0, now, 0.2);
    if (!alive && !this.last.failed) {
      // Knocked out: the engine winds down and dies.
      e.firing.frequency.setTargetAtTime(2, now, 0.5);
      e.lope.frequency.setTargetAtTime(4, now, 0.5);
    }
    // Recorded layers carry the engine when they can; the synthesis recedes
    // to an idle bed under them and waits out the recorded start.
    const recorded = this.recordedEngine(state, graph, now, dt, running, rpm);
    const fade =
      this.synthFade.to > this.synthFade.from
        ? clamp01(
            (now - this.synthFade.from) /
              (this.synthFade.to - this.synthFade.from),
          )
        : 1;
    e.level.gain.setTargetAtTime(
      running
        ? (0.2 + 0.16 * rev + 0.08 * this.load) * fade * (1 - 0.7 * recorded)
        : 0,
      now,
      alive ? 0.08 : 0.6,
    );

    const t = graph.tracks;
    const moving = running ? speed : 0;
    t.rumble.gain.setTargetAtTime(0.5 * moving, now, 0.1);
    t.grind.gain.setTargetAtTime(0.16 * moving, now, 0.1);
    t.squeal.gain.setTargetAtTime(
      running ? 0.09 * turn * (0.35 + 0.65 * speed) : 0,
      now,
      0.12,
    );
    // Individual link impacts, scheduled a little ahead of the audio clock.
    const linkRate = (Math.abs(tank.speed) / LINK_PITCH) * (running ? 1 : 0);
    if (linkRate < 0.6 || !frame.enabled) this.nextClack = now + 0.05;
    else {
      if (this.nextClack < now) this.nextClack = now + 0.01;
      let alternate = 0;
      while (this.nextClack < now + 0.12) {
        this.play("clack", this.nextClack, {
          gain: (0.08 + 0.12 * speed) * (alternate++ % 2 ? 0.7 : 1),
          pan: (Math.random() - 0.5) * 0.7,
          detune: (Math.random() - 0.5) * 200,
        });
        this.nextClack += (1 / linkRate) * (0.85 + Math.random() * 0.3);
      }
    }

    // Hydraulic turret traverse: pump whine rises with speed, gears chatter.
    // The motor turns the turret on its ring, so holding it on its bearing
    // while the hull turns under it drives the motor too.
    const traverse = running
      ? clamp01(Math.abs(turret.yawRate - tank.turnRate) / AIMING.maxYawRate)
      : 0;
    const r = graph.turret;
    r.whine.frequency.setTargetAtTime(150 + 330 * traverse, now, 0.06);
    r.whineHigh.frequency.setTargetAtTime(
      (150 + 330 * traverse) * 2.03,
      now,
      0.06,
    );
    r.whineLevel.gain.setTargetAtTime(0.13 * Math.sqrt(traverse), now, 0.05);
    r.gearRate.frequency.setTargetAtTime(14 + 34 * traverse, now, 0.06);
    r.gearLevel.gain.setTargetAtTime(0.05 * traverse, now, 0.05);
    if (frame.enabled) {
      if (!this.traversing && traverse > 0.08) {
        this.traversing = true;
        this.play("clunk", now, { gain: 0.5 });
      } else if (this.traversing && traverse < 0.03) {
        this.traversing = false;
        this.play("clunk", now, { gain: 0.35, detune: -300 });
      }
      // Elevation is cranked by hand: ratchet ticks at the wheel speed.
      const elevation = running
        ? clamp01(Math.abs(turret.pitchRate) / AIMING.maxPitchRate)
        : 0;
      if (elevation < 0.05) this.nextTick = now + 0.02;
      else
        while (this.nextTick < now + 0.1) {
          this.play("tick", Math.max(now, this.nextTick), { gain: 0.6 });
          this.nextTick += 1 / (4 + 16 * elevation);
        }
    }
  }

  private events(
    state: TankState,
    role: CrewRole,
    outside: boolean,
    now: number,
  ) {
    const w = state.weapon;
    if (w.shotsFired > this.last.shots) {
      // The gunner already hears the shot through TankMechanicalAudio.
      if (role !== "gunner") this.cannon(outside, now);
      this.play("recoil", now + 0.035, { gain: 0.6 });
      this.play("runout", now + 0.36, { gain: 0.45 });
    }
    const rounds = w.mg.shots - this.last.mgShots;
    if (rounds > 0) this.m2Rounds(Math.min(rounds, 4), outside, now);
    const bowRounds = (w.bow?.shots ?? 0) - this.last.bowShots;
    if (bowRounds > 0)
      this.bowRounds(Math.min(bowRounds, 4), role, outside, now);
    // Up on the M2 the loader racks the retracting slide twice to chamber a round.
    if (w.mode === "machine-gun" && this.last.mode !== "machine-gun") {
      const graph = this.graph!;
      const destination = outside ? graph.combat : graph.cabin;
      if (this.recorded.get("mg-charge"))
        this.play("handle", now, {
          sample: "mg-charge",
          gain: outside ? 0.95 : 0.45,
          destination,
          detune: 0,
        });
      else
        for (const at of [0.15, 0.44, 1.02, 1.32])
          this.play("handle", now + at, { gain: 0.6, destination });
    }
    // A fresh belt going into the M2: each of its sounds is cued as its
    // moment comes up on the shared clock, so a pause holds the rest back.
    const reloadUntil = w.mg.belt?.reloadUntil ?? 0;
    if (reloadUntil > 0) {
      const start = reloadUntil - MG_RULES.reload;
      // Its first frame cues everything up to now, early sounds included.
      const from =
        reloadUntil === this.last.reload ? this.last.time - start : -Infinity;
      this.m2Reload(from, state.time - start, outside, now);
    }
    // The semi-automatic breech throws the case when the ejection completes.
    if (this.last.chamber === "ejecting" && w.chamber !== "ejecting") {
      // Breech block drops open, the extractor flicks the case out, and it
      // clangs onto the turret floor, bounces and rolls.
      this.play("breech", now, { gain: 0.35, detune: 500 });
      this.play("case", now + 0.09, { gain: 1, pan: -0.3 });
    }
    if (w.chamber === "loading" && this.last.chamber === "empty")
      this.play("rack", now, { gain: 0.5 });
    const step = Math.floor(w.loadProgress * 4);
    if (w.chamber === "loading" && step > this.last.step && step < 4)
      this.play("handle", now, { gain: 0.45 });
    if (w.chamber === "loaded" && this.last.chamber !== "loaded") {
      this.play("ram", now, { gain: 0.5 });
      this.play("breech", now + 0.13, { gain: 0.55 });
      this.callout(w.chamberShell ?? "he", now + 0.5);
    }
  }

  /**
   * A fresh belt going into the M2, between `from` and `to` seconds after it
   * began, in step with the loader's hands (MG_RELOAD_MOTION): the feed cover
   * unlatched, the belt dragged up out of the can, the cover banged shut on
   * it, then one pull of the slide, the first of the recorded pair.
   */
  private m2Reload(from: number, to: number, outside: boolean, now: number) {
    const graph = this.graph!;
    const destination = outside ? graph.combat : graph.cabin;
    const { grab, cover, pull, release } = MG_RELOAD_MOTION;
    const ahead = 0.1;
    const cue = (at: number, kind: OneShot, options: PlayOptions) => {
      // Each sound is scheduled once, a moment ahead; one long past is dropped.
      if (at - ahead > from && at - ahead <= to && at >= to - 0.05)
        this.play(kind, now + at - to, { destination, ...options });
    };
    const level = outside ? 1 : 0.5;
    cue(0.02, "clunk", { gain: 0.5 * level, detune: 700 });
    cue(grab, "rack", { gain: 0.55 * level, detune: 350 });
    cue(cover, "breech", { gain: 0.5 * level, detune: 800 });
    if (this.recorded.get("mg-charge"))
      // The recording's first pull starts 0.12 s in; it is quiet again by 0.85.
      cue(pull - 0.12, "handle", {
        sample: "mg-charge",
        slice: [0, 0.85],
        gain: outside ? 0.95 : 0.45,
        detune: 0,
      });
    else {
      cue(pull + 0.03, "handle", { gain: 0.6 });
      cue(release + 0.02, "handle", { gain: 0.6 });
    }
  }

  /**
   * The gunner's own shot, cued by TankMechanicalAudio on the frame it is
   * accepted: the recorded report the rest of the crew hear. False until the
   * recording and the audio graph are ready.
   */
  gunnerShot() {
    if (!this.graph || !this.context || !this.recorded.get("cannon"))
      return false;
    this.cannon(this.outside, this.context.currentTime);
    return true;
  }

  private cannon(outside: boolean, now: number) {
    const graph = this.graph!;
    if (this.recorded.get("cannon")) {
      // A recorded shot leads; the synthesized blast is blended underneath,
      // low-passed, so it only adds the chest-thumping pressure wave.
      this.play("cannon", now, {
        sample: "cannon",
        gain: outside ? 1.15 : 1,
        destination: graph.combat,
      });
      if (outside)
        this.play("cannon", now, {
          sample: "cannon",
          gain: 0.7,
          destination: graph.space,
        });
      this.play("cannon", now, {
        gain: 0.9,
        lowpass: 240,
        destination: graph.combat,
      });
    } else if (outside) {
      // Head out of the hatch: full crack plus the countryside answering back.
      this.play("cannon", now, { gain: 1.6, destination: graph.combat });
      this.play("cannon", now, { gain: 0.9, destination: graph.space });
    } else this.play("cannon", now, { gain: 1.6 });
    this.play("rattle", now + 0.05, { gain: 0.4 });
  }

  private callout(shell: ShellType, at: number) {
    const graph = this.graph!;
    const context = this.context!;
    this.play("click", at, { gain: 0.8 });
    const recorded =
      this.recorded.get(`loader-ready-${shell}`) ??
      this.recorded.get("loader-ready");
    if (recorded) {
      const source = context.createBufferSource();
      source.buffer = recorded;
      source.connect(graph.voice);
      source.start(at + 0.06);
      return;
    }
    const delay = Math.max(0, (at + 0.06 - context.currentTime) * 1000);
    this.timers.push(
      window.setTimeout(() => {
        if (this.enabled && this.graph) this.chatter.loaded(shell);
      }, delay),
    );
  }

  private play(kind: OneShot, at: number, options: PlayOptions = {}) {
    const graph = this.graph;
    const context = this.context;
    if (!graph || !context) return;
    // A requested recording that is not available plays nothing; callers
    // layer it over synthesis rather than relying on it.
    const recorded = options.sample
      ? this.recorded.get(options.sample)
      : undefined;
    if (options.sample && !recorded) return;
    const preferred = options.prefer
      ? this.pickRecorded(options.prefer)
      : undefined;
    const buffer =
      recorded ??
      preferred ??
      this.buffer(kind, Math.floor(Math.random() * VARIANTS[kind]));
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.detune.value = options.detune ?? (Math.random() - 0.5) * 60;
    const level = context.createGain();
    level.gain.value =
      (options.gain ?? 1) * (preferred ? (options.preferGain ?? 1) : 1);
    const nodes: AudioNode[] = [source, level];
    let tail: AudioNode = source.connect(level);
    if (options.lowpass) {
      const lowpass = context.createBiquadFilter();
      lowpass.type = "lowpass";
      lowpass.frequency.value = options.lowpass;
      lowpass.Q.value = 0.5;
      tail = tail.connect(lowpass);
      nodes.push(lowpass);
    }
    if (options.pan) {
      const pan = context.createStereoPanner();
      pan.pan.value = Math.max(-1, Math.min(1, options.pan));
      tail = tail.connect(pan);
      nodes.push(pan);
    }
    if (options.destination) tail.connect(options.destination);
    else if (INTERIOR.has(kind)) tail.connect(graph.combat);
    else if (options.world && this.outside) {
      tail.connect(graph.combat);
      // A recording already rings with the field it was made in.
      if (!preferred) tail.connect(graph.space);
    } else tail.connect(graph.cabin);
    const start = Math.max(context.currentTime, at);
    if (options.slice) {
      const [from, to] = options.slice;
      const length = to - from;
      level.gain.setValueAtTime(level.gain.value, start + length - 0.03);
      level.gain.linearRampToValueAtTime(0, start + length);
      source.start(start, from, length);
    } else source.start(start);
    source.onended = () => {
      for (const node of nodes) node.disconnect();
    };
  }

  private m2Voice() {
    if (!this.m2Burst || !this.context) return undefined;
    if (this.m2?.context !== this.context)
      this.m2 = new M2Voice(this.context, this.m2Burst);
    return this.m2;
  }

  /** The same recording for the bow gun, on its own cadence. */
  private bowVoice() {
    if (!this.m2Burst || !this.context) return undefined;
    if (this.bow?.context !== this.context)
      this.bow = new M2Voice(this.context, this.m2Burst, BOW_MG.interval);
    return this.bow;
  }

  /**
   * The driver's bow gun voiced like the roof M2, from the same recording on
   * its own faster cadence; no charging and no belt changes. Its receiver is
   * inside the hull, so the crew hear it unfiltered: loudest for the driver,
   * off to his right, and from the front for a loader up in the hatch.
   */
  private bowRounds(
    count: number,
    role: CrewRole,
    outside: boolean,
    now: number,
  ) {
    const graph = this.graph!;
    const driver = role === "driver";
    graph.bowPan.pan.setValueAtTime(driver ? 0.35 : 0, now);
    const level = driver ? 0.95 : outside ? 0.5 : 0.6;
    const voice = this.bowVoice();
    if (!voice) {
      for (let i = 0; i < count; i++)
        this.play("m2", now + i * BOW_MG.interval, {
          gain: level,
          destination: graph.bowPan,
        });
      return;
    }
    for (const at of voice.fire(count, now, graph.bowPan, level))
      this.play("m2", at, {
        gain: 0.55 * level,
        lowpass: 200,
        detune: -200,
        destination: graph.bowPan,
      });
  }

  /**
   * The loader's M2, round by round from the burst recording, on the gun's
   * own cadence; a low thump under each report gives it weight in the chest.
   * Out in the hatch it is right beside the loader; inside it is the roof.
   */
  private m2Rounds(count: number, outside: boolean, now: number) {
    const graph = this.graph!;
    const out = outside ? graph.combat : graph.cabin;
    const voice = this.m2Voice();
    if (!voice) {
      for (let i = 0; i < count; i++)
        this.play("m2", now + i * MG_RULES.interval, {
          world: outside,
          gain: outside ? 0.95 : 0.6,
          pan: outside ? 0.1 : 0,
        });
      return;
    }
    for (const at of voice.fire(count, now, out, outside ? 1 : 0.55))
      this.play("m2", at, {
        gain: outside ? 0.5 : 0.3,
        lowpass: 200,
        detune: -200,
        destination: out,
      });
  }

  /** A random loaded take of `family` (`family` itself or `family-1`, `family-2`…). */
  private pickRecorded(family: string) {
    const takes: AudioBuffer[] = [];
    for (const [name, buffer] of this.recorded)
      if (buffer && (name === family || name.startsWith(`${family}-`)))
        takes.push(buffer);
    return takes.length
      ? takes[Math.floor(Math.random() * takes.length)]
      : undefined;
  }

  private buffer(kind: OneShot, take: number) {
    const key = `${kind}:${take}`;
    let buffer = this.buffers.get(key);
    if (!buffer) {
      const context = this.context!;
      const samples = renderOneShot(kind, context.sampleRate, take);
      buffer = context.createBuffer(1, samples.length, context.sampleRate);
      buffer.copyToChannel(samples, 0);
      this.buffers.set(key, buffer);
    }
    return buffer;
  }

  private noise(context: AudioContext, brown: boolean) {
    const length = context.sampleRate * 3;
    const buffer = context.createBuffer(1, length, context.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      last = brown ? (last + 0.02 * white) / 1.02 : white;
      data[i] = brown ? last * 3.5 : white;
    }
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    return source;
  }

  private build(context: AudioContext): Graph {
    const sources: AudioScheduledSourceNode[] = [];
    const start = <T extends AudioScheduledSourceNode>(node: T) => {
      sources.push(node);
      node.start();
      return node;
    };
    const gain = (value: number) => {
      const node = context.createGain();
      node.gain.value = value;
      return node;
    };
    const filter = (type: BiquadFilterType, frequency: number, q = 0.7) => {
      const node = context.createBiquadFilter();
      node.type = type;
      node.frequency.value = frequency;
      node.Q.value = q;
      return node;
    };

    // Soft-knee ceiling instead of a compressor: WebAudio compressors add
    // make-up gain, which would lift the engine bed over the danger beeps.
    const limiter = context.createWaveShaper();
    limiter.curve = ceiling();
    // No oversampling: its resampling filter rings past full scale on clamped peaks.
    limiter.oversample = "none";
    // Through the player's master volume, after the ceiling, so turning the
    // game down never changes how the mix itself is limited.
    limiter.connect(audioOutput(context));
    const master = gain(0);
    // The ceiling curve spans ±2 over WebAudio's ±1 input, so halve first.
    master.connect(gain(0.5)).connect(limiter);
    const volumes = volume();
    const combat = gain(volumes.combat);
    combat.connect(master);
    const machine = gain(volumes.vehicle);
    machine.connect(master);
    const voiceLevel = gain(volumes.voice);
    voiceLevel.connect(master);
    const cabin = filter("lowpass", 2600, 0.5);
    cabin.connect(combat);
    const machineCabin = filter("lowpass", 2600, 0.5);
    machineCabin.connect(machine);
    const bowPan = context.createStereoPanner();
    bowPan.connect(combat);
    const space = context.createConvolver();
    const ir = renderOneShot("outdoor-space", context.sampleRate);
    const irBuffer = context.createBuffer(1, ir.length, context.sampleRate);
    irBuffer.copyToChannel(ir, 0);
    space.buffer = irBuffer;
    const spaceSend = gain(0.06);
    space.connect(spaceSend).connect(combat);
    // Crew intercom: narrow band, slightly overdriven.
    const voiceHigh = filter("highpass", 320);
    const voiceLow = filter("lowpass", 3300);
    const voiceGrit = context.createWaveShaper();
    voiceGrit.curve = curve(1.8);
    voiceHigh
      .connect(voiceLow)
      .connect(voiceGrit)
      .connect(gain(1.1))
      .connect(voiceLevel);

    const white = start(this.noise(context, false));
    const whiteB = start(this.noise(context, false));
    const brown = start(this.noise(context, true));

    // Engine: firing pulses + half-order lope through a saturating exhaust.
    const firing = start(context.createOscillator());
    firing.setPeriodicWave(radialWave(context));
    const lope = start(context.createOscillator());
    lope.setPeriodicWave(wave(context, [1, 0.5, 0.3, 0.6, 0.25]));
    const drive = gain(1);
    const shaper = context.createWaveShaper();
    shaper.curve = curve(2.4);
    shaper.oversample = "2x";
    const tone = filter("lowpass", 400, 0.9);
    const level = gain(0);
    firing.connect(gain(0.45)).connect(drive);
    lope.connect(gain(0.12)).connect(drive);
    const exhaust = filter("bandpass", 800, 0.8);
    const pulsed = gain(0.55);
    firing.connect(gain(0.5)).connect(pulsed.gain);
    white.connect(exhaust).connect(pulsed).connect(drive);
    drive.connect(shaper).connect(tone).connect(level).connect(machineCabin);
    const fan = filter("bandpass", 600, 5);
    const fanLevel = gain(0);
    whiteB.connect(fan).connect(fanLevel).connect(machineCabin);

    // Tracks: ground rumble, gravel grind and the turning squeal.
    const rumble = gain(0);
    brown.connect(filter("lowpass", 150)).connect(rumble).connect(machineCabin);
    const grind = gain(0);
    whiteB
      .connect(filter("bandpass", 480, 1.2))
      .connect(grind)
      .connect(machineCabin);
    const squealBand = filter("bandpass", 2300, 14);
    const wobble = start(context.createOscillator());
    wobble.frequency.value = 2.7;
    wobble.connect(gain(220)).connect(squealBand.frequency);
    const squeal = gain(0);
    white.connect(squealBand).connect(squeal).connect(machineCabin);

    // Turret: hydraulic pump whine and gear-train chatter.
    const whine = start(context.createOscillator());
    whine.type = "sawtooth";
    const whineHigh = start(context.createOscillator());
    whineHigh.type = "square";
    const whineBand = filter("bandpass", 420, 2.5);
    whine.connect(whineBand);
    whineHigh.connect(gain(0.25)).connect(whineBand);
    const whineLevel = gain(0);
    whineBand.connect(whineLevel).connect(machineCabin);
    const gearRate = start(context.createOscillator());
    gearRate.type = "square";
    const gated = gain(0.5);
    gearRate.connect(gain(0.5)).connect(gated.gain);
    const gearLevel = gain(0);
    whiteB
      .connect(filter("bandpass", 1150, 1.6))
      .connect(gated)
      .connect(gearLevel)
      .connect(machineCabin);

    const gust = gain(0.5);
    const gustSlow = start(context.createOscillator());
    gustSlow.frequency.value = 0.09;
    gustSlow.connect(gain(0.35)).connect(gust.gain);
    const gustFast = start(context.createOscillator());
    gustFast.frequency.value = 0.37;
    gustFast.connect(gain(0.12)).connect(gust.gain);
    const wind = gain(0);
    white
      .connect(filter("lowpass", 520, 0.6))
      .connect(gust)
      .connect(wind)
      .connect(machine);

    void this.loadRecorded(context);
    return {
      master,
      combat,
      machine,
      voiceLevel,
      cabin,
      machineCabin,
      bowPan,
      space,
      spaceSend,
      wind,
      voice: voiceHigh,
      sources,
      engine: { firing, lope, exhaust, drive, tone, level, fan, fanLevel },
      tracks: { rumble, grind, squeal },
      turret: { whine, whineHigh, whineLevel, gearRate, gearLevel },
    };
  }

  /**
   * Real recordings listed in public/audio/manifest.json: the loader's
   * call-outs, the cannon, the engine and the M2. Each is optional; without
   * one, speech or synthesis stands in.
   */
  private loadRecorded(context: AudioContext) {
    this.recordedLoad ??= (async () => {
      const base = `${import.meta.env?.BASE_URL ?? "/"}audio/`;
      let files: Record<string, string> = {};
      try {
        const response = await fetch(`${base}manifest.json`);
        if (response.ok) {
          const manifest = await response.json();
          files = { ...manifest.callouts, ...manifest.samples };
          const burst = parseM2Burst(manifest.m2Burst);
          if (burst)
            void fetch(base + burst.file)
              .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject()))
              .then((data) => context.decodeAudioData(data))
              .then((buffer) => {
                this.m2Burst = { ...burst, buffer };
              })
              .catch(() => {
                /* synthesis stands in */
              });
        }
      } catch {
        return;
      }
      for (const [name, file] of Object.entries(files)) {
        if (typeof file !== "string" || !file) continue;
        try {
          const response = await fetch(base + file);
          if (response.ok)
            this.recorded.set(
              name,
              await context.decodeAudioData(await response.arrayBuffer()),
            );
        } catch {
          /* undecodable: fall back to speech */
        }
      }
    })().finally(() => {
      this.recordedReady = true;
    });
    return this.recordedLoad;
  }
}

/**
 * Cam-rate harmonic series for a 9-cylinder radial: a raspy 1/n^0.7 body
 * with strong peaks at the firing order (every 9th cam harmonic) and a few
 * lumpy low orders, each slightly randomised so no two cycles sound alike.
 */
function radialWave(context: AudioContext) {
  const count = 220;
  const real = new Float32Array(count + 1);
  const imag = new Float32Array(count + 1);
  for (let n = 1; n <= count; n++) {
    let a = 0.55 * Math.pow(n, -0.7);
    if (n % 9 === 0) a *= n === 9 ? 3.2 : n === 18 ? 2.2 : 1.6;
    else if (n === 8 || n === 10) a *= 1.8;
    else if (n <= 4) a *= 1.4;
    a *= 0.75 + Math.random() * 0.5;
    const phase = Math.random() * Math.PI * 2;
    real[n] = a * Math.cos(phase);
    imag[n] = a * Math.sin(phase);
  }
  return context.createPeriodicWave(real, imag);
}

function wave(context: AudioContext, harmonics: number[]) {
  const imag = new Float32Array(harmonics.length + 1);
  harmonics.forEach((amplitude, i) => (imag[i + 1] = amplitude));
  return context.createPeriodicWave(new Float32Array(imag.length), imag);
}

/** Linear to 0.6, then a tanh knee that never exceeds full scale. */
function ceiling() {
  const points = new Float32Array(2048);
  for (let i = 0; i < points.length; i++) {
    const x = (i / (points.length - 1)) * 4 - 2;
    const a = Math.abs(x);
    points[i] =
      Math.sign(x) * (a < 0.6 ? a : 0.6 + 0.4 * Math.tanh((a - 0.6) / 0.4));
  }
  return points;
}

function curve(drive: number) {
  const points = new Float32Array(1024);
  for (let i = 0; i < points.length; i++) {
    const x = (i / (points.length - 1)) * 2 - 1;
    points[i] = Math.tanh(drive * x) / Math.tanh(drive);
  }
  return points;
}

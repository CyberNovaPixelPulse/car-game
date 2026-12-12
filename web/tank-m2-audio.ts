import { MG_RULES } from "./tank-settings";

/** A slice of the burst recording: start and length in seconds. */
type Slice = readonly [offset: number, duration: number];

export interface M2Burst {
  buffer: AudioBuffer;
  /** The first round of a burst, out of silence. */
  first: Slice;
  /** One-cycle slices from inside the bursts, in recorded order. */
  mid: readonly Slice[];
  /** The echo dying away after the last round. */
  tail: Slice;
}

const slice = (value: unknown): value is Slice =>
  Array.isArray(value) &&
  value.length === 2 &&
  value.every((n) => typeof n === "number" && Number.isFinite(n) && n >= 0) &&
  value[1] > 0;

/** The manifest's "m2Burst" entry, if it is well formed. */
export function parseM2Burst(entry: unknown) {
  if (!entry || typeof entry !== "object") return undefined;
  const e = entry as Record<string, unknown>;
  if (
    typeof e.file !== "string" ||
    !e.file ||
    !slice(e.first) ||
    !slice(e.tail) ||
    !Array.isArray(e.mid) ||
    !e.mid.length ||
    !e.mid.every(slice)
  )
    return undefined;
  return {
    file: e.file,
    first: e.first,
    mid: e.mid as Slice[],
    tail: e.tail,
  };
}

interface Voice {
  source: AudioBufferSourceNode;
  gain: GainNode;
  start: number;
  level: number;
}

/**
 * A machine gun played from the crew's own M2 recording, a round at a time:
 * the loader's M2, and the driver's bow gun on its own faster cadence.
 * Each round starts the next one-cycle slice of a recorded burst (its report
 * plus the echo of the rounds before it) and cuts the previous one where it
 * begins; when the firing stops, the burst's own ring-out carries on. The
 * rounds are laid on an even grid a few milliseconds behind the shared
 * state, so the cadence is the gun's own however unevenly frames or network
 * snapshots arrive.
 */
export class M2Voice {
  private grid = Number.NEGATIVE_INFINITY;
  private next = 0;
  private round?: Voice;
  private tail?: Voice;
  private seenAt = Number.NEGATIVE_INFINITY;
  private seenTime = Number.NaN;
  /** Longest recent wait between fresh states, seconds. */
  private gap = 1 / 60;

  constructor(
    readonly context: AudioContext,
    private burst: M2Burst,
    /** Seconds between rounds: the gun's own cadence. */
    private interval: number = MG_RULES.interval,
  ) {}

  /** Note each fresh state, to keep the grid behind the slowest arrivals. */
  heartbeat(stateTime: number, now: number) {
    if (stateTime === this.seenTime) return;
    if (Number.isFinite(this.seenAt))
      this.gap = Math.max(
        Math.min(0.25, now - this.seenAt),
        this.gap * 0.995,
        1 / 60,
      );
    this.seenAt = now;
    this.seenTime = stateTime;
  }

  /**
   * `count` new rounds noticed at audio time `now`. Returns when each will
   * sound, for layers that should land with it.
   */
  fire(count: number, now: number, out: AudioNode, level: number) {
    const interval = this.interval;
    const lag = Math.max(0.03, Math.min(0.14, this.gap * 1.3 + 0.008));
    const times: number[] = [];
    for (let i = 0; i < count; i++) {
      const continuing = now + lag - this.grid < interval * 1.7;
      const at = continuing ? Math.max(now, this.grid + interval) : now + lag;
      let piece: Slice;
      if (continuing)
        piece = this.burst.mid[this.next++ % this.burst.mid.length];
      else {
        piece = this.burst.first;
        // Each burst picks up the recording at a different round.
        this.next = Math.floor(Math.random() * this.burst.mid.length);
      }
      this.cut(this.round, at);
      this.cut(this.tail, at);
      this.round = this.play(piece, at, out, level);
      this.tail = this.play(this.burst.tail, at + piece[1], out, level);
      this.grid = at;
      times.push(at);
    }
    return times;
  }

  /** Silence everything at once (the battle view closed). */
  stop() {
    const now = this.context.currentTime;
    this.cut(this.round, now);
    this.cut(this.tail, now);
    this.round = this.tail = undefined;
    this.grid = Number.NEGATIVE_INFINITY;
  }

  private play(piece: Slice, at: number, out: AudioNode, level: number) {
    const source = this.context.createBufferSource();
    source.buffer = this.burst.buffer;
    const gain = this.context.createGain();
    gain.gain.value = level;
    source.connect(gain).connect(out);
    source.start(at, piece[0], piece[1]);
    source.onended = () => {
      source.disconnect();
      gain.disconnect();
    };
    return { source, gain, start: at, level };
  }

  /** Fade a slice out over a few milliseconds from `at`; one not yet begun never plays. */
  private cut(voice: Voice | undefined, at: number) {
    if (!voice) return;
    if (at <= voice.start) {
      voice.source.stop(voice.start);
      return;
    }
    const g = voice.gain.gain;
    g.cancelScheduledValues(at);
    g.setValueAtTime(voice.level, at);
    g.linearRampToValueAtTime(0, at + 0.006);
    voice.source.stop(at + 0.008);
  }
}

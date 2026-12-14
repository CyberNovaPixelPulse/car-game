/** The player's volume, 0 to 1 per part, kept between visits. */
export interface VolumePreferences {
  /** Everything the game plays. */
  master: number;
  /** Weapons, explosions and impacts. */
  combat: number;
  /** Engine, tracks, turret and the gun's machinery. */
  vehicle: number;
  /** The crew's spoken reports. */
  voice: number;
}

const KEY = "tank-volume-v1";
export const DEFAULT_VOLUME: VolumePreferences = {
  master: 1,
  combat: 1,
  vehicle: 1,
  voice: 1,
};

/** The parts below the master volume. */
export type VolumeGroup = Exclude<keyof VolumePreferences, "master">;

let current: VolumePreferences = { ...DEFAULT_VOLUME };
const outputs = new Map<BaseAudioContext, GainNode>();
const buses = new Map<BaseAudioContext, Map<VolumeGroup, GainNode>>();

const clamp = (v: unknown, fallback: number) =>
  typeof v === "number" && Number.isFinite(v)
    ? Math.max(0, Math.min(1, v))
    : fallback;

export function loadVolume(): VolumePreferences {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<
      Record<keyof VolumePreferences, unknown>
    > | null;
    current = {
      master: clamp(saved?.master, 1),
      combat: clamp(saved?.combat, 1),
      vehicle: clamp(saved?.vehicle, 1),
      voice: clamp(saved?.voice, 1),
    };
  } catch {
    current = { ...DEFAULT_VOLUME };
  }
  return current;
}

export function saveVolume(volume: VolumePreferences) {
  setVolume(volume);
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    // Private windows may refuse storage; the setting still holds for now.
  }
}

/** Apply a volume now, smoothly, to every audio context's output. */
export function setVolume(volume: VolumePreferences) {
  current = {
    master: clamp(volume.master, 1),
    combat: clamp(volume.combat, 1),
    vehicle: clamp(volume.vehicle, 1),
    voice: clamp(volume.voice, 1),
  };
  for (const [context, gain] of outputs)
    gain.gain.setTargetAtTime(current.master, context.currentTime, 0.03);
  for (const [context, groups] of buses)
    for (const [group, gain] of groups)
      gain.gain.setTargetAtTime(current[group], context.currentTime, 0.03);
}

export function volume(): VolumePreferences {
  return current;
}

/**
 * Where a context's sound goes: through the master volume to the speakers.
 * A context without gain nodes (a test double) plays straight out.
 */
export function audioOutput(context: BaseAudioContext): AudioNode {
  let gain = outputs.get(context);
  if (!gain) {
    if (typeof context.createGain !== "function") return context.destination;
    gain = context.createGain();
    gain.gain.value = current.master;
    gain.connect(context.destination);
    outputs.set(context, gain);
  }
  return gain;
}

/** Where one part of a context's sound goes: its own volume, then the master. */
export function audioBus(
  context: BaseAudioContext,
  group: VolumeGroup,
): AudioNode {
  if (typeof context.createGain !== "function") return context.destination;
  let groups = buses.get(context);
  if (!groups) buses.set(context, (groups = new Map()));
  let gain = groups.get(group);
  if (!gain) {
    gain = context.createGain();
    gain.gain.value = current[group];
    gain.connect(audioOutput(context));
    groups.set(group, gain);
  }
  return gain;
}

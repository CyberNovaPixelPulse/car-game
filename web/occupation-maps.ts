import {
  currentObjective,
  type OccupationLevel,
  type OccupationLevelId,
  type OccupationState,
} from "./tank-occupation";

type MapPoint = readonly [x: number, z: number];

/** How long one radio message stays on screen, battle seconds. */
export const RADIO_SECONDS = 8;
export type RadioCue = "briefing" | "counterattack" | "victory";
/** A subtitled radio message (no voice). */
export interface RadioLine {
  readonly speaker: string;
  readonly text: string;
}

/** Menu, HUD and navigation copy for each playable occupation battlefield. */
export interface OccupationMap {
  readonly level: OccupationLevel;
  /** Short place name, e.g. for "已控制 …". */
  readonly place: string;
  /** Menu button and preparation heading. */
  readonly title: string;
  readonly briefing: string;
  /** Names of the two objectives on a level with a checkpoint. */
  readonly objectives?: { readonly checkpoint: string; readonly final: string };
  /**
   * Radio subtitles: at the start, when the checkpoint falls (the
   * counterattack) and on victory. Maps without them stay silent.
   */
  readonly radio?: Readonly<Record<RadioCue, RadioLine>>;
  readonly roads: readonly {
    readonly width: number;
    readonly points: readonly MapPoint[];
  }[];
  readonly fields: readonly {
    readonly x: number;
    readonly z: number;
    readonly width: number;
    readonly depth: number;
    readonly kind: "plough" | "pasture" | "stubble";
  }[];
}

type MenuMap = Omit<OccupationMap, "level" | "roads" | "fields"> & {
  id: OccupationLevelId;
};
export const OCCUPATION_MAPS: readonly MenuMap[] = [
  {
    id: "hill-192",
    place: "192 高地",
    title: "192 高地占領戰",
    briefing:
      "先奪下小地圖上標記的 A 點南側農莊路口，再攻上 B 點 192 高地頂，守住直到進度完成。",
    objectives: { checkpoint: "A 點・南側農莊路口", final: "B 點・192 高地頂" },
    radio: {
      briefing: {
        speaker: "營部",
        text: "鐵砧呼叫鐵錘三號。先拿下南側農莊路口，再攻上 192 高地。德軍戰車守在路口與高地上，注意樹籬後方。完畢。",
      },
      counterattack: {
        speaker: "營部",
        text: "鐵錘三號注意！偵察回報兩輛四號戰車從高地南側沿大路北上，朝 A 點反撲。守住路口，繼續向高地推進。完畢。",
      },
      victory: {
        speaker: "營部",
        text: "幹得好，鐵錘三號！192 高地已在我軍手中，步兵正上來接防。原地待命。通話完畢。",
      },
    },
  },
  {
    id: "bocage-village",
    place: "樹籬村莊十字路口",
    title: "樹籬村莊突破戰",
    briefing:
      "穿過樹籬田野與低窪農路，奪下教堂旁的村莊十字路口。虎式守在教堂墓園，留意東側巡邏車。",
  },
];

export function mapDetails(id: OccupationLevelId) {
  return OCCUPATION_MAPS.find((map) => map.id === id)!;
}

const loaded = new Map<OccupationLevelId, OccupationMap>();
const pending = new Map<OccupationLevelId, Promise<OccupationMap>>();

async function readMap(id: OccupationLevelId): Promise<OccupationMap> {
  const details = mapDetails(id);
  if (id === "hill-192") {
    await (await import("./hill192-height")).prepareHeight();
    const hill = await import("./hill192-level");
    return {
      ...details,
      level: hill.HILL_192_LEVEL,
      roads: hill.HILL_192_ROADS,
      fields: hill.HILL_192_FIELDS,
    };
  }
  const village = await import("./bocage-level");
  return {
    ...details,
    level: village.BOCAGE_LEVEL,
    roads: village.BOCAGE_ROADS,
    fields: village.BOCAGE_FIELDS,
  };
}

export function loadOccupationMap(id: OccupationLevelId) {
  const existing = loaded.get(id);
  if (existing) return Promise.resolve(existing);
  const request = pending.get(id);
  if (request) return request;
  const loading = readMap(id)
    .then((map) => {
      loaded.set(id, map);
      return map;
    })
    .finally(() => pending.delete(id));
  pending.set(id, loading);
  return loading;
}

export function occupationMap(id: OccupationLevelId) {
  const map = loaded.get(id);
  if (!map) throw new Error("尚未載入關卡 " + id);
  return map;
}

/** The short mark of an objective name: 「A 點」 from 「A 點・南側農莊路口」. */
export function objectiveMark(name: string) {
  return name.split("・")[0];
}

/** The zone the crew works on now, with the name the HUD shows for it. */
export function occupationObjective(
  occupation: Pick<OccupationState, "levelId" | "stage">,
) {
  const map = occupationMap(occupation.levelId);
  const zone = currentObjective(occupation, map.level);
  const name = !map.objectives
    ? map.place
    : occupation.stage === "checkpoint"
      ? map.objectives.checkpoint
      : map.objectives.final;
  return { ...zone, name };
}

const PHASE_LABELS: Record<OccupationState["phase"], string> = {
  approach: "前往占領區",
  capturing: "占領中",
  contested: "爭奪中",
  retreating: "撤出・進度倒退",
  secured: "已占領",
};

/** Status-bar line: current objective, phase and percent. */
export function occupationStatusText(
  occupation: OccupationState,
  failed: boolean,
) {
  const status = failed ? "占領失敗" : PHASE_LABELS[occupation.phase];
  const percent = Math.floor(occupation.progress * 100);
  return `${occupationObjective(occupation).name}・${status} ${percent}%`;
}

/**
 * The radio message on air now: the briefing for the first seconds, the
 * counterattack warning after the checkpoint falls, and the victory call.
 */
export function occupationRadio(state: {
  readonly time: number;
  readonly occupation?: OccupationState;
  readonly battle: { readonly won: boolean; readonly failed: boolean };
}): (RadioLine & { readonly cue: RadioCue }) | undefined {
  const { occupation, time } = state;
  const radio = occupation && occupationMap(occupation.levelId).radio;
  // A lost battle freezes the clock; the defeat screen speaks for itself.
  if (!radio || state.battle.failed) return undefined;
  const cue: RadioCue | undefined = state.battle.won
    ? "victory"
    : occupation.checkpointAt !== undefined
      ? time - occupation.checkpointAt < RADIO_SECONDS
        ? "counterattack"
        : undefined
      : time < RADIO_SECONDS
        ? "briefing"
        : undefined;
  return cue && { cue, ...radio[cue] };
}

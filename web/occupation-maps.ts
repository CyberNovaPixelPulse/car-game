import {
  BOCAGE_FIELDS,
  BOCAGE_LEVEL,
  BOCAGE_ROADS,
} from "./bocage-level";
import {
  HILL_192_FIELDS,
  HILL_192_LEVEL,
  HILL_192_ROADS,
} from "./hill192-level";
import type { OccupationLevel, OccupationLevelId } from "./tank-occupation";

type MapPoint = readonly [x: number, z: number];

/** Menu, HUD and navigation copy for each playable occupation battlefield. */
export interface OccupationMap {
  readonly level: OccupationLevel;
  /** Short place name, e.g. for "已控制 …". */
  readonly place: string;
  /** Menu button and preparation heading. */
  readonly title: string;
  readonly briefing: string;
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

export const OCCUPATION_MAPS: readonly OccupationMap[] = [
  {
    level: HILL_192_LEVEL,
    place: "192 高地",
    title: "192 高地占領戰",
    briefing: "前往小地圖上標記的占領區，守住高地直到進度完成。",
    roads: HILL_192_ROADS,
    fields: HILL_192_FIELDS,
  },
  {
    level: BOCAGE_LEVEL,
    place: "樹籬村莊十字路口",
    title: "樹籬村莊突破戰",
    briefing:
      "穿過樹籬田野與低窪農路，奪下教堂旁的村莊十字路口。虎式守在教堂墓園，留意東側巡邏車。",
    roads: BOCAGE_ROADS,
    fields: BOCAGE_FIELDS,
  },
];

export function occupationMap(id: OccupationLevelId) {
  return OCCUPATION_MAPS.find((map) => map.level.id === id)!;
}

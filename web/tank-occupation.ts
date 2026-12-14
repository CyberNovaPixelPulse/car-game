import type { Structure } from "./tank-structures";
import type { TerrainHeightGrid } from "./tank-terrain";
import type { EnemyTarget } from "./tank-weapons";

export interface TankBattlefield {
  readonly limit: number;
  readonly tankRadius: number;
  readonly terrain?: TerrainHeightGrid;
  readonly cover: readonly (Position & {
    readonly y?: number;
    readonly structure?: Structure;
    readonly width: number;
    readonly depth: number;
    readonly height: number;
  })[];
}

interface Position {
  readonly x: number;
  readonly z: number;
}

export type OccupationLevelId = "hill-192" | "bocage-village";

export const FIRST_OCCUPATION_ENEMY_ID = 1000;
export interface OccupationEnemy extends Position {
  readonly kind: EnemyTarget["kind"];
  readonly readyAfter?: number;
  readonly yaw?: number;
  /**
   * Garrison that holds the approach to the level's checkpoint. When the crew
   * restarts from the secured checkpoint, the ones they destroyed stay down.
   */
  readonly beforeCheckpoint?: boolean;
  /** Its own sighting and firing range, metres (default ENEMY_RULES.fireRange). */
  readonly range?: number;
  readonly deployment?:
    | {
        readonly mode: "guard";
        /** Furthest it will leave its post to fight, metres. */
        readonly leash?: number;
      }
    | {
        readonly mode: "patrol";
        readonly points: readonly [Position, ...Position[]];
      }
    | {
        /**
         * Counterattack: off the field until the checkpoint falls, then drives
         * along `points` (ending on the checkpoint) and fights whatever it meets.
         */
        readonly mode: "reserve";
        readonly points: readonly [Position, ...Position[]];
      };
}

export interface OccupationZone extends Position {
  readonly radius: number;
}

export interface OccupationLevel {
  readonly id: OccupationLevelId;
  readonly battlefield: TankBattlefield;
  readonly spawn: Position & { readonly yaw: number };
  /** The final objective; holding it to 100% wins the level. */
  readonly zone: OccupationZone;
  readonly captureSeconds: number;
  /**
   * Optional first objective. The final zone only opens once it is secured,
   * and it then stays secured: the crew can restart from it after a defeat.
   */
  readonly checkpoint?: OccupationZone & { readonly captureSeconds: number };
  /** Fraction of a full capture lost per second outside the zone. */
  readonly decayPerSecond: number;
  readonly enemies: readonly OccupationEnemy[];
}

export interface OccupationState {
  levelId: OccupationLevel["id"];
  progress: number;
  phase: "approach" | "capturing" | "contested" | "retreating" | "secured";
  /** Present on two-objective levels: which objective `progress` measures. */
  stage?: "checkpoint" | "final";
  /** Battle time the checkpoint was secured (or the restart from it began). */
  checkpointAt?: number;
}

type Objective = NonNullable<OccupationLevel["checkpoint"]>;
const FINAL_OBJECTIVES = new WeakMap<OccupationLevel, Objective>();

/**
 * The zone the crew is currently working on. Read every frame, so each stage
 * hands back the same object.
 */
export function currentObjective(
  occupation: Pick<OccupationState, "stage">,
  level: OccupationLevel,
): Objective {
  const checkpoint = occupation.stage === "checkpoint" && level.checkpoint;
  if (checkpoint) return checkpoint;
  let final = FINAL_OBJECTIVES.get(level);
  if (!final)
    FINAL_OBJECTIVES.set(
      level,
      (final = { ...level.zone, captureSeconds: level.captureSeconds }),
    );
  return final;
}

export function stepOccupation(
  occupation: OccupationState,
  level: OccupationLevel,
  tank: Position,
  enemies: readonly EnemyTarget[],
  dt: number,
): "checkpoint" | undefined {
  const zone = currentObjective(occupation, level);
  const inZone = ({ x, z }: Position) =>
    Math.hypot(x - zone.x, z - zone.z) <= zone.radius;
  if (!inZone(tank)) {
    occupation.progress = Math.max(
      0,
      occupation.progress - level.decayPerSecond * dt,
    );
    occupation.phase = occupation.progress > 0 ? "retreating" : "approach";
  } else if (enemies.some((enemy) => enemy.hp > 0 && inZone(enemy))) {
    occupation.phase = "contested";
  } else {
    occupation.progress = Math.min(
      1,
      occupation.progress + dt / zone.captureSeconds,
    );
    occupation.phase = occupation.progress === 1 ? "secured" : "capturing";
    if (occupation.phase === "secured" && occupation.stage === "checkpoint") {
      occupation.stage = "final";
      occupation.progress = 0;
      occupation.phase = "approach";
      return "checkpoint";
    }
  }
  return undefined;
}

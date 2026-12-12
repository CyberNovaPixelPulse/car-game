import { writeFileSync } from "node:fs";
import {
  HILL_192_FIELDS,
  HILL_192_HEDGE,
  HILL_192_HEDGES,
  HILL_192_LEVEL,
  HILL_192_ROADS,
  HILL_192_RUINS,
  HILL_192_SURVEY_TERRAIN,
  HILL_192_WALL,
  HILL_192_WALLS,
  HILL_192_WRECKS,
  HILL_192_WRECK_SIZE,
  hill192Cover,
} from "../web/hill192-level.ts";
import dem from "../web/levels/hill192-dem.json" with { type: "json" };

const output = process.argv[2];
if (!output) throw new Error("Supply a path for the Hill 192 art layout");
writeFileSync(
  output,
  JSON.stringify({
    origin: dem.origin,
    terrain: HILL_192_SURVEY_TERRAIN,
    fields: HILL_192_FIELDS,
    roads: HILL_192_ROADS,
    cover: hill192Cover(HILL_192_SURVEY_TERRAIN),
    // Authored shapes for placing hedge banks, walls, ruins and wrecks.
    hedge: HILL_192_HEDGE,
    hedges: HILL_192_HEDGES,
    wall: HILL_192_WALL,
    walls: HILL_192_WALLS,
    ruins: HILL_192_RUINS,
    wrecks: HILL_192_WRECKS,
    wreckSize: HILL_192_WRECK_SIZE,
    spawn: HILL_192_LEVEL.spawn,
    zone: HILL_192_LEVEL.zone,
    checkpoint: HILL_192_LEVEL.checkpoint,
  }),
);

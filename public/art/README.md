# Exterior art sources

The battlefield scenery is an original map built by our own Blender scripts (see **Map** below); the older primitive scenery in `web/tank-environment-procedural.ts` remains as the fallback and for software (CPU) WebGL. The three tanks are original models built by our own Blender scripts, not downloaded models (see **Vehicles** below). The older primitive tanks in `web/tank-vehicle-procedural.ts` remain only as a fallback if a model fails to load. Main dimensions follow published figures (see **Vehicles**); detail is a game model, not a museum-quality measurement survey. No national insignia or claimed real unit identity. Tank markings are fictional turret numbers (21, 524, 317), a crew-painted name (BRAMBLE) and generic bridge-class discs. This compressed Caen-area battlefield is not an exact historical engagement.

Local texture assets from [Poly Haven](https://polyhaven.com/license), CC0-1.0. No paid APIs or runtime provider requests. `asset-manifest.json` retains each author, exact official asset/map URLs, color space, original checksums and the shipping SHA256 after embedding source metadata. Normal maps use OpenGL +Y; only diffuse maps use sRGB. Green Metal Rust is shared with the loader interior at `public/assets/interior/`, with no second copy under `art/metal`. Embedded provenance changes container metadata but not texture pixels.

- Charlotte Baglioni: [Old Stone Wall 02](https://polyhaven.com/a/old_stone_wall_02), masonry cover and stone buildings.
- Amal Kumar: [Farm Soil](https://polyhaven.com/a/farm_soil), farm ground, fields and road variation.
- Rob Tuytel: [Green Metal Rust](https://polyhaven.com/a/green_metal_rust), subdued painted steel roughness/normal variation. This is not an asserted British historical paint specification.
- Greg Zaal / Jarod Guest: [Kloofendal 48d Partly Cloudy (Pure Sky)](https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky), 1K HDR sky/environment. See `sky/asset-manifest.json` for exact URL, authors, CC0, bytes, MD5 and SHA256. It is a lighting asset, not a Normandy photograph.

Research references (not shipped image/film assets):

- [The Tank Museum: M4 Sherman](https://tankmuseum.org/tank-nuts/tank-collection/m4-sherman): M4A4 is British Sherman V; welded hull distinct from M4A1 cast hull. We use a normal 75mm barrel and rounded turret, not Firefly's 17-pounder, rear radio extension or later M4A3E8 suspension.
- [IWM A70 107-5, 31 July 1944](https://film.iwmcollections.org.uk/record/404/media_id/7847): M4A4 and Browning roof machine-gun reference. Not proof of a specific Goodwood tank.
- [IWM A70 96-4, 25 July 1944](https://film.iwmcollections.org.uk/record/1493): Panzer IV Ausf H (7.5cm L/48) and Tiger I Ausf E (8.8cm L/56) around Emieville after Goodwood. IWM media is © IWM; no frames were copied into this repository.
- [The Tank Museum: Panzer IV](https://tankmuseum.org/tank-nuts/tank-collection/panzer-iv) distinguishes the museum's D/D-H instructional conversion with L/43. That vehicle's footer is not used as an H/L48 blueprint.

The visible solid stone cover occupies the original authoritative cover boxes. Low plants do not become phantom blockers. Tall trees and distant pitched-roof farms stay outside the playable boundary. The in-bounds farm store has a slate roof enclosed by its stone parapet so there is no roof geometry above the authoritative box. No destructible scenery or extra combat rules were introduced.

## Vehicles

`vehicles/{sherman,panzer,tiger}.glb` are generated, not hand-edited. `npm run art:tanks` runs `tools/blender/build_all.sh`, which:

1. Fetches and checksums the source textures listed in `tools/blender/sources/manifest.tsv`.
2. Runs Blender 5.4 in the background on `tools/blender/build_tank.py`, or, without a Blender install, the same script on the `bpy` 5.3 wheel (`pip install bpy==5.3.1`, Python 3.13). A bake takes about 40 minutes on two CPU cores.

`tools/blender/preview_model.py` renders review stills straight from the parametric build without the bake (about a minute per view on a CPU), including the gunner's camera with `--gunner 0.35,0.46 --elevate 20`.

The Sherman (`tools/blender/sherman.py`) is an M4A4 / Sherman V as fielded in Normandy, with its main dimensions taken from Hunnicutt's tables (via [afvdatabase.com](https://afvdatabase.com/usa/m4sherman.html)): 6.06 m hull, 2.62 m width, 2.74 m over the hatch, 2.11 m track centres, 0.43 m ground clearance, 2.24 m fire height, bogie centres 1.62 m apart, 83 T48 shoes per track and a 13-tooth sprocket. The 75 mm gun M3 is 3.007 m from muzzle to the rear face of the breech ([gun data](https://www.theshermantank.com/wp-content/uploads/M3-gun-Data.pdf)), which puts its muzzle at the front of the hull. Fit: direct-vision hoods, one-piece cast differential housing, heavy-duty VVSS bogies with trailing return rollers and pressed-spoke wheels, D50878 low-bustle turret with pistol port, cheek appliqué and split commander's hatch, M34A1 mount (telescope right of the gun, coaxial MG left), sponson appliqué plates, the M4A4 radiator bulge and square air cleaners, British stowage bins, plain olive drab. The side-view layout follows the M4A4 cutaway drawing on Wikimedia Commons (`M4A4_cutaway.svg`, an M4-proportioned drawing re-spaced to the M4A4 bogies): hull roof 1.86 m with the turret 0.82 m above it, a turret roof only about 1.2 m long between the steep front slope and the chamfered bustle, sprocket and idler centres 0.77 m and 0.70 m up so the track outline is a trapezoid, 0.84 m between the wheels of a bogie, a gently sloped rear deck over an angled lower rear plate and the bow gun under the co-driver's hood. The split commander's hatch is thrown open (front half at 125°, rear half lying back on the roof) because the gunner rides head and shoulders out of it. The .50 cal is cocked up on a short pintle at the turret's left rear (node `roof_m2`), where the loader stands to work it in the game; the official M4A4 photographs show it behind the commander's hatch, and it moved to the loader's side so that he works it clear of the gunner's hatch, looking out over his own hull. The No. 19 set's two aerial whips are bowed back and tied to the stowage bin, as crews tied them down, so they do not stand across his view. The Panzer IV's L/48 and the Tiger's L/56 are sized to their published overall lengths (7.02 m and 8.45 m), and the Tiger carries the low 1944 cupola.

Each model:

- Is built from parametric primitives.
- Has its paint, camouflage, chipping, streaks, dust, mud and zimmerit baked into one 2K atlas: base colour, ORM and normal maps, stored as WebP.
- Ships as one GLB of about 6.8–7 MB, including a decimated `_lod1` copy of each mesh for distant enemies.

The node contract (`turret`, `elevation`, `muzzle`, `wheel_*`, `track_link`, the root track-path extras and the Sherman's `roof_m2` under `turret`, hidden while the loader works the gun from the roof) is documented at the top of `build_tank.py` and read by `web/tank-vehicle-model.ts`. Overall dimensions follow the game's authority hit boxes. To check a model, render review stills with `tools/blender/render_preview.py`.

Bake inputs are not shipped; they are only Blender inputs. All are [Poly Haven](https://polyhaven.com/license) CC0-1.0 2K maps (diffuse, roughness, OpenGL normal):

- Rob Tuytel:
  - [Green Metal Rust](https://polyhaven.com/a/green_metal_rust): paint grain.
  - [Blue Metal Plate](https://polyhaven.com/a/blue_metal_plate): scratches.
  - [Brown Mud 02](https://polyhaven.com/a/brown_mud_02): mud.
- Amal Kumar: [Rusty Painted Metal](https://polyhaven.com/a/rusty_painted_metal): rust streaks and bare steel.

The SHA-256 of each file is in `manifest.tsv`. Only the photographs' luminance and the rust tones reach the bake; paint colours are our own.

## Ammunition, turret interior and effects

`ammo/shells.glb` comes from `tools/blender/ammo.py` (`python3 tools/blender/ammo.py`): the 75 mm M61 APC-T, M48 HE and M64 WP rounds in the M18 (75 x 350R) brass case, the spent case, and the flying projectiles including the German 7.5 cm and 8.8 cm Pzgr.39, modelled at their real sizes with plain PBR materials (axis along -Z, nose first). `web/tank-ammo-art.ts` loads it once for every scene.

`interior/sherman_turret.glb` comes from `tools/blender/interior.py`: the loader's station inside the M4A4 turret at true scale, mirrored so the loader stays on the right of the gun, baked to a 2K atlas with ambient occlusion multiplied into the base colour. Nodes `recoil`, `breech_block`, `rack_slot_N`, `rack_take`, `floor_case_N` and `lamp` drive `web/tank-interior-scene.ts`; `--preview out.png --ghosts 1` renders the game's camera view with the loader's round path drawn in.

`fx/glow.png` and `fx/smoke.png` come from `tools/fx/make_fx_textures.py` (numpy, no inputs): a 64-frame fireball flipbook, flame-petal flashes, glow, shock ring and spark streak (additive RGB), ray-marched lit smoke puffs and earth clods (straight alpha). `tools/fx/make_explosion_textures.py` then bakes the volumetric explosion cells in C (`tools/fx/explosion_bake.c`, about 45 s): a 32-frame rolling fireball (glow, bottom half), billowing self-shadowed smoke puffs that replace the first script's, the same puffs lit from below by fire, and four sprays of thrown earth; it widens `smoke.png` to 2048×1024. Run the two in that order. Their cell layout is mirrored in `SPRITES` in `web/tank-battle-effects.ts`.

`weapons/m2hb.glb` comes from `tools/blender/m2hb.py`: the loader's Browning M2HB on its roof pintle cradle at true scale (TM 9-1225 proportions), with the M2 ammunition can, a linked belt rising into the left-hand feedway and the right-hand retracting slide, baked to a 2K atlas with a small-arms version of the surface graph (Parkerized steel, walnut grips, olive drab cradle and can, brass and gilding-metal rounds). Nodes `barrel` (recoils inside its support with every round), `muzzle` (on the barrel), `eject`, `charging_handle` (on the left side plate, where the loader can see it) with `charging_knob`, the belt prototypes `belt_round_ap` / `belt_round_tracer` and the belt curve `belt_p0`–`belt_p2` drive `web/tank-m2-mount.ts` and `web/tank-m2-belt.ts`; `--preview out.png [--angle eye|side|right]` renders the loader's view or a three-quarter view without baking.

`crew/hands.glb` comes from `tools/blender/crew_hands.py`: the crew's own arms for the first-person views. A leather work glove (finger and palm volumes fused by a voxel remesh, stitched points on the back, a welted cuff) carries the shape keys `relaxed`, `grip` (round a 38 mm handle: the driver's levers, the M2's spade grips), `cradle` (round a 75 mm case), `fist` and `hook`, each the open glove skinned to its finger joints and posed; the grip and cradle curls are solved onto their cylinders, marked by `glove_R_grip` / `glove_R_cradle` (and `_L`). `glove_L` is `glove_R` mirrored. `sleeve_upper` and `sleeve_fore` are the tanker jacket's sleeves over a muscled arm (deltoid, biceps, triceps, a forearm thick below the elbow and tapering to the wrist), the forearm ending in the knit cuff that tucks into the glove; baked to a 1K atlas. `web/tank-crew-arm.ts` poses them for the loader (turret and M2) and the driver; `--preview out.png [--pose all|grip|arm] [--view back|palm]` renders the hand shapes or a bent arm without baking.

## Map

`map/normandy.glb`, `map/foliage.glb` and `map/splat_{a,b}.png` are generated, not hand-edited. `npm run art:map` runs `tools/blender/build_map.sh`, which:

1. Fetches and checksums the inputs listed in `tools/blender/sources/map-sources.json`.
2. Runs Blender 5.4 in the background on `tools/blender/build_map.py --stage final` (about 12 minutes of baking).

`--stage blockout` and `--stage detail` with `--render DIR` render review stills instead.

What is in it:

- **Cover:** the four `BATTLEFIELD.cover` boxes (`web/tank-core.ts`) become a drystone wall course and a rubble-stone farm store. They are parsed from the source, and the build refuses to run if they change. Masonry relief is pushed inward only, so every visible cover surface stays inside its authoritative box; only low rubble and weeds sit outside, and neither blocks anything.
- **Playable square:** ±46 m is exactly flat at height 0, so tanks, shells and sight lines are unchanged.
- **Outside the boundary:** bocage hedge banks, farms, a fictional village and church, a lane, poplars, a telegraph line, a burnt-out lorry and a tipped cart. Nothing carries national or unit markings.
- **Foliage:** trees and hedges are generated branches with leaf-cluster cards. The leaf atlas is rendered from generated leaf outlines.
- **Poly Haven CC0 scanned models**, decimated: rocks, stumps, dead wood, weeds, barrels and a plain crate. The stencilled `old_military_crate` was downloaded but deliberately left out.
- **Instancing:** placements ship as root extras on `foliage.glb`. `web/tank-environment.ts` instances them in 50 m culling cells.
- **Ground:** the runtime shader blends tiled 1K diffuse sets with the two splat maps:
  - `splat_a`: lane mud, ploughed soil, burnt ground.
  - `splat_b`: leaf litter, stubble, wet ruts.
- **Baked atlases:** covers 4K, buildings 2K, holding base colour, ORM and normal maps.
- **Download:** geometry is Draco-compressed, decoded by `public/draco/` (three.js's copy of Google Draco, Apache-2.0). The total is about 19 MB.

Shipped ground textures (1K, downscaled from the 2K sources):

- Charlotte Baglioni: [Leafy Grass](https://polyhaven.com/a/leafy_grass)
- Amal Kumar: [Muddy Tracks](https://polyhaven.com/a/muddy_tracks)
- Rob Tuytel:
  - [Burned Ground 01](https://polyhaven.com/a/burned_ground_01)
  - [Brown Mud Leaves 01](https://polyhaven.com/a/brown_mud_leaves_01)

Bake and model inputs (not shipped; listed with authors, URLs and SHA-256 in `map-sources.json`). Textures:

- Rustic Stone Wall
- Castle Wall Slates
- Plastered Stone Wall
- Roof Slates 02
- Clay Roof Tiles 02
- Old Planks 02
- Bark Brown 02

Models:

- Rock Moss Set 01/02
- Tree Stump 01
- Dead Tree Trunk 02
- Dry Branches Medium 01
- Nettle Plant
- Fern 02
- Weed Plant 02
- Wooden Barrels 01
- Wooden Crate 02

## Hill 192

The authority terrain, roads and cover are exported read-only from the game with
`node --import tsx tools/export-hill192-art.ts /tmp/hill192-layout.json`. The
survey is IGN RGE ALTI under Licence Ouverte 2.0. The field layout and sunken
lanes are an interpretation of the bocage around Saint-Lô. [US Army Center of Military History](https://history.army.mil/portals/143/Images/Publications/catalog/100-13.pdf)

`tools/blender/hill192-art.blend` holds the editable terrain, prototype library,
assemblies, world lighting and three ground-level camera checkpoints plus a
survey camera. The reusable oak comes from the Cambridge Oak growth preset in
[Sapling Tree Gen 1.0.0](https://extensions.blender.org/add-ons/sapling-tree-gen/),
with the editable tree retained in the source and the bark and leaf-tip clusters
reduced for instancing. The sun vector is authored with
[Sun Position 4.4.0](https://extensions.blender.org/add-ons/sun-position/) at
49.1387° N, 0.9875° W, 15:30 UTC+2 on 11 July 1944. The add-ons are external
authoring tools and their source code is not included in the project.
The pre-existing Poly Haven photos and HDRI used here retain their CC0-1.0
provenance listed above.

Rebuild with Sapling in the selected Blender user extensions directory and an
unpacked Sun Position extension in a temporary directory containing the
`sun_position` package. Run Blender in background factory-startup mode with
`--python tools/blender/build_hill192.py -- --layout /tmp/hill192-layout.json
--sun-addon-root /path/to/scratch/extension-dir`. An optional `--render DIR`
exports review stills from the road, ridge and survey cameras. No extensions
are installed by the build.

The original Blender exports under `hill192/` package a compact vegetation prototype library,
world placements, field/lane/rut weights, and flint shoulder weights.
That scene uses the original terrain triangles, textured exact-cover boxes and
56 m instancing cells. Scattered vegetation and the far horizon landform are
visual scenery. The main approach stays open between the flanking bocage
banks. The panorama remains fixed through the round.

The game’s Unreal-derived Hill 192 trial uses `hill192/pasture-blend/`.
Its 600 m terrain includes elevations from IGN RGE ALTI / Géoplateforme
under Licence Ouverte 2.0. The ground scans use the CC0 Poly Haven
assets listed above, with Meadow Detail derived from Leafy Grass. Hazel,
rowan, beech, silver birch, aspen, sedge, ivy and wild grass use the Tevy
CC0 1.0 models. Weathered gate geometry and texture inputs are derived
from Grab3D Farm Gate under CC0 1.0. [Tevy model catalog](https://tevy.dev/models) · [Grab3D Farm Gate](https://grab3d.com/models/props/farm-gate/)

“Oak Tree” by vinish.dev is used for the leaning wet-bank oak under
CC BY 4.0. The Hill 192 adaptation adjusts the crown, trunk, scale and root
placement and includes simplified levels of detail. [Original model](https://vinish.dev/free-3d-models/trees#oak-tree) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) · [Unreal export and local play](../../docs/hill192-unreal.md)

### Hill 192 cover

`hill192/cover.glb` is generated, not hand-edited. `npm run art:cover` runs
`tools/blender/build_hill192_cover.py` (Blender 5.x, or a Python with the bpy
5.3 wheel via `PYTHON=...`; about 15 s, `-- --render DIR` adds review stills).
It downloads and checks the SHA-256 of its inputs, listed in
`tools/blender/sources/manifest.tsv`, and ships about 6.8 MB with 1K WebP
textures (512 px for the plant and wood maps).

- **Earth banks:** three 4 m segment variants and a tapering end with one shared
  end profile, so any order tiles. At runtime (`web/hill192-cover.ts`) they are
  bent along the rounded hedge polylines, laid on the terrain and merged per
  48 m stretch. The world's own hazel, rowan, beech, aspen, birch and oak
  prototypes are scattered along them (`web/hill192-cover-layout.ts`), scaled
  so the hedge stands over its collision box (3.5–5 m), with thicket in the
  corners of diagonal box staircases, ferns, nettles, grass and roots on the
  bank faces.
- **Drystone walls:** intact and broken coursed fieldstone with a cock-and-hen
  coping, filling the 7 × 1.2 × 1.5 m collision box.
- **Ruins:** the gutted stone farm and barn at A and the summit farmhouse at B,
  roofless, with ragged wall-heads, charred lintels, fallen roof timbers and
  rubble. Their outer faces stand on the collision box; only low rubble strays
  up to about a metre outside.
- **Wrecks** reuse `vehicles/*.glb`, darkened like a knocked-out tank and set a
  few degrees off level.

Poly Haven CC0-1.0 inputs (author per `manifest.tsv`):
[Forest Leaves 02](https://polyhaven.com/a/forest_leaves_02) (bank soil),
[Broken Wall](https://polyhaven.com/a/broken_wall) (ruin masonry),
[Rock Boulder Dry](https://polyhaven.com/a/rock_boulder_dry) (fieldstone),
[Rough Wood](https://polyhaven.com/a/rough_wood) (charred timber), and the
scanned models [Fern 02](https://polyhaven.com/a/fern_02),
[Nettle Plant](https://polyhaven.com/a/nettle_plant),
[Root Cluster 01](https://polyhaven.com/a/root_cluster_01) and
[Dead Tree Trunk](https://polyhaven.com/a/dead_tree_trunk), decimated.
Weathering (moss, grime, soot) is vertex colour multiplied over the photos.

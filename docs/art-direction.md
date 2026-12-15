# Room404 art direction (style bible)

Stylized miniature dollhouse. Cozy, readable at phone size, warm inside, cool outside, Vietnamese
apartment-block life (chung cư): narrow rooms, pastel painted walls, tiled lobbies, rooftop terrace with plants.

## Primary families (decided)

| Role                 | Choice                                                                                                    | Why                                                                                                                                                                                                                                                                                                              |
| -------------------- | --------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Environment style    | **Kenney** (Furniture Kit, Building Kit, Modular Buildings, City Kit Suburban/Roads, Car Kit, Nature Kit) | One author, one shading model (flat colors from a tiny palette atlas), rounded low-poly, CC0, glTF included. Interior wall/floor modules share scale with the furniture.                                                                                                                                         |
| Humanoid rig         | **Kenney Mini Characters**, rig family `kenney-mini-7`                                                    | 20 skinned characters on one 7-joint rig (`root, leg-left, leg-right, torso, arm-left, arm-right, head`), 32 embedded clips, accessories. Same palette/shading as the environment. The pipeline verifies every character against the reference rig (joint order + inverse bind matrices within 0.005 rig units). |
| Lighting / materials | **Poly Haven** 1k HDRIs + 1k PBR floor sets                                                               | CC0, low resolution, used only for environment light and floor surfaces.                                                                                                                                                                                                                                         |

Everything else is adapted to these: unit scale to meters, bottom-center pivot, +Z = front.

## Compatibility matrix (downloaded packs)

Measured by `pnpm assets:import` (bounds) and `pnpm assets:report` (stats); see `docs/asset-report.md`.

| Pack                                                                                    | Geometry style                              | Native scale -> meters                   | Materials                                | Rig                                     | Animation                                                          | License                   | Compatibility                                                                                                                                                               |
| --------------------------------------------------------------------------------------- | ------------------------------------------- | ---------------------------------------- | ---------------------------------------- | --------------------------------------- | ------------------------------------------------------------------ | ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Kenney Furniture Kit                                                                    | Rounded low-poly, 50-500 tris               | 1 unit = 2 m (doorway 1.01 -> 2.02 m)    | Flat PBR colors, no textures             | -                                       | -                                                                  | CC0                       | **Primary** interior + wall/floor/stair modules                                                                                                                             |
| Kenney Building Kit                                                                     | Blocky modular                              | already meters (wall 2 x 2.4 m)          | Flat colors                              | -                                       | -                                                                  | CC0                       | Compatible; spare modules (doors, roofs, stairs)                                                                                                                            |
| Kenney Modular Buildings                                                                | Facade blocks                               | 1 unit = 4 m (door 0.5 -> 2 m)           | Palette atlas                            | -                                       | -                                                                  | CC0                       | Compatible; neighbor buildings / skyline                                                                                                                                    |
| Kenney City Kit Suburban                                                                | Map-scale miniatures                        | 1 unit = 8 m (tree 0.77 -> 6 m)          | Palette atlas                            | -                                       | -                                                                  | CC0                       | Compatible; trees, fences, houses                                                                                                                                           |
| Kenney City Kit Roads                                                                   | Tile-based                                  | 1 unit = 8 m (road tile 8 m)             | Palette atlas                            | -                                       | -                                                                  | CC0                       | Compatible; street + street furniture                                                                                                                                       |
| Kenney Car Kit                                                                          | Chunky toy cars                             | 1 unit = 1.3 m (sedan ~2 x 3.3 m)        | Palette atlas                            | -                                       | -                                                                  | CC0                       | Compatible; parked/driving cars                                                                                                                                             |
| Kenney Nature Kit                                                                       | Faceted low-poly                            | 1 unit = 3 m (tree 1.7 -> 5 m)           | Flat colors                              | -                                       | -                                                                  | CC0                       | Compatible; plants, bushes, rocks                                                                                                                                           |
| Kenney Mini Characters                                                                  | Chibi, big heads, ~700-950 tris             | 1 unit = 1.9 m (characters 1.3-1.5 m)    | One shared palette atlas                 | 7 joints, identical across 20 chars     | 32 clips (idle, walk, sprint, sit, pick-up, interact, emotes, ...) | CC0                       | **Primary** characters                                                                                                                                                      |
| KayKit Furniture Bits                                                                   | Softer, rounder, more detail (~300 tris)    | 1 unit = 0.7 m (double bed 3.1 -> 2.2 m) | Gradient texture atlas                   | -                                       | -                                                                  | CC0                       | Secondary. Shading differs (gradient vs flat); kept in the catalog, **not** used in the demo                                                                                |
| KayKit Restaurant Bits                                                                  | Same as above                               | 0.7                                      | Gradient atlas                           | -                                       | -                                                                  | CC0                       | Secondary food props (eat/drink), 3 over prop budget                                                                                                                        |
| Poly Haven HDRIs (studio_small_09, kloofendal_48d_partly_cloudy_puresky, moonless_golf) | -                                           | -                                        | 1k Radiance HDR                          | -                                       | -                                                                  | CC0                       | Lighting only                                                                                                                                                               |
| Poly Haven textures (wood_floor, floor_tiles_06, concrete_floor_02, plastered_wall_04)  | -                                           | 2 m per tile                             | 1k diffuse / normal (GL) / roughness JPG | -                                       | -                                                                  | CC0                       | Floor slabs; plaster kept for later wall work                                                                                                                               |
| Quaternius UMC / UBC / UAL 1+2                                                          | Semi-realistic proportions (per pack pages) | not measured                             | not inspected                            | Quaternius humanoid rig (not inspected) | per pack pages                                                     | CC0 (pages link CC0 deed) | **Pending manual download** (Drive folder / itch.io dialog). Different style and rig: would be a separate rig family, never mixed with `kenney-mini-7` without retargeting. |

Rules that came out of this:

- Never mix Kenney flat-color props and KayKit gradient props in one room.
- Never combine skinned parts across rig families. The registry's `skeleton.rigFamily` is the gate.
- Scale is fixed per pack in `assets/manifests/sources.json` (`unitScale`), never per asset by hand.

## Character proportions

- Chibi: head ~45% of height. Resident height 1.3-1.5 m (door 2.0 m, wall 2.7 m interior).
- Silhouette readability > realism: hair/hat shapes and body color carry identity.
- Guard: navy uniform tint (`#7d8db8`) + sunglasses accessory. Visitors from live events use the same rig.

## Architectural scale

- Module grid 2 m (Kenney furniture-kit wall). Room widths are multiples of 2 m; depth 4 m.
- Floor-to-floor 3.0 m: 0.3 m slab + 2.7 m interior (walls stretched 4.7% from 2.58 m).
- Walking lane 1 m from the open front (`laneZ = 3`); furniture may not block it (validated).
- Stairs: 4 m run x 3 m rise, switchback per floor, in a 4 m stairwell.

## Color palette

Style: **Cozy Cinematic Miniature 3D** (see `docs/visual-redesign.md`). Brand tokens live in `apps/shared/tokens.css`.

| Token        | Hex       | Use                                             |
| ------------ | --------- | ----------------------------------------------- |
| Midnight     | `#121D29` | night ambience, UI surfaces, sign panels        |
| Slate        | `#293E4B` | cut structure (slab edges, columns: `#2b3742`)  |
| Warm Cream   | `#F2E4CD` | wall paint base, sheets, UI text                |
| Natural Wood | `#BD926C` | all wood (palette `wood` = `#c49a72`), counters |
| Amber        | `#F4C477` | interior light, brand accent, signs, focus      |
| Muted Sage   | `#789685` | upholstery, shop sign, visitor tags             |
| Terracotta   | `#BC7864` | upholstery (`carpet`), rugs                     |
| Soft Red     | `#D16C68` | Room 404, plastic stools, alerts only           |

- Wall paints are warm creams per room purpose (`#e6dccb`...`#efd6aa`); stairwells recede (`#cdbfa8`); Room 404 is
  desaturated grey-green `#8e9184`. No saturated pastel walls.
- Stronger colours are reserved for meaningful focal points (signs, 404, live events).

## Materials

- **Material families** (`configs/art/palette.json`): Kenney material names (`wood`, `carpet`, `carpetBlue`,
  `carpetWhite`, `metal`...) are recoloured to the palette at load in the game, so every pack shares one look. The
  Asset Studio shows source colours.
- Matte response: roughness >= 0.6, metalness <= 0.1 unless the material is named metal/steel/chrome; glass untouched.
- Object `tint` replaces upholstery (`carpet*` except `carpetWhite`) and multiplies light paint; never trims, sheets or glass.
- PBR textures only on large planes (floor slabs), 1k, 2 m per repeat; road/sidewalk are flat-colour structure.

## Lighting

- Key sun from the **open cutaway side** (azimuth -70...+75 deg over the day) so light and shadows enter the rooms;
  the only shadow caster (2048 map, 1024 on `low`).
- Hemisphere ambient kept low (0.35-0.5) for contrast; HDRI (Poly Haven) for reflections, day/night swap.
- Interior point lights per room, no shadows, follow the `interior` factor; Room 404 flickers (cold blue + red).
- Street lamps (`exterior.lights`) switch on at dusk with emissive bulbs.
- Tone mapping: Khronos PBR Neutral (keeps palette hues); exposure 0.88 day / 1.1 night; sky = vertical gradient.
- Post (three's bundled passes): MSAA, GTAO (high only), bloom on emissive > 1 (strength 0.32), OutputPass.
- Rain (`weather` in the lighting config, seeded per day, or `?weather=rain`): streaks, lower sun, fog, wet ground.
- Residents get a soft contact-shadow decal; ring highlight when followed or featured.

## Geometry and textures

| Asset type             | Triangle budget (warn only)                                  |
| ---------------------- | ------------------------------------------------------------ |
| Small props            | 100-1,000                                                    |
| Furniture              | 300-3,000                                                    |
| Architecture modules   | 100-2,000                                                    |
| Humanoid character     | 2,000-10,000 (Kenney minis are ~700-950; stylized, accepted) |
| Environment / vehicles | 200-5,000                                                    |

Textures <= 1k. Kenney palette atlases are tiny PNGs and stay PNG: KTX2/ETC1S would blur palette cells.

## Camera

- Production: orthographic dollhouse, 9:16, **12 deg elevation, -9 deg yaw** (reveals the left facade with AC units),
  cutaway (front walls removed). Framing uses the layout bounding box and the presentation aspect.
- LIVE framing keeps the subject inside `configs/presentation/live.json > cameraSafe` (HUD + TikTok overlays).
- Views: building, floor, room, follow (6.5 m frame), auto director, cinematic event shot (follows a new visitor for
  8 s; building shot on gifts). Debug: perspective + orbit (Operator only).

## Animation conventions

- Canonical names (`idle, walk, run, sit, stand, sleep, wake, talk, wave, eat, drink, dance, clap, pickup, carry, interact, surprised, scared`) map to source clips per rig in `packages/character-engine/src/animations.ts` with `exact` / `approximate` / `missing` quality.
- Locomotion is in place; the simulation moves the root.
- Code-authored clips are prefixed `authored:` and never reported as source clips.

## Naming

- Registry id: `<category>.<pack-key>.<slug>` e.g. `furniture.kenney-furniture.bed-single`.
- Processed file: `assets/processed/<category>/<pack-key>.<slug>.glb`; thumbnail `assets/thumbnails/<id>.webp`.
- Slugs are kebab-case of the source file name (`bedSingle` -> `bed-single`).

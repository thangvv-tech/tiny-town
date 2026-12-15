# Architecture standard: Khu Tập Thể 404

This standard defines the building the game renders. Everything listed here is config. The engine (`packages/world-engine`) turns config into geometry, navigation and validation, and React only draws the result. To change the building, edit `configs/worlds/ktt-404.json`; do not change code.

## 1. Files

| What                                                                                                   | Where                                                                                              |
| ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| World selected at load (`?world=<id>` overrides), UI brand and live event text                         | `configs/game.json`                                                                                |
| Character rig family, appearance pool and mock LIVE content                                            | `configs/assets/rigs.json`, `configs/characters/appearance.json`, `configs/presentation/live.json` |
| Building, apartment templates, props, simulation anchors, exterior                                     | `configs/worlds/ktt-404.json`                                                                      |
| Legacy module world (still builds)                                                                     | `configs/worlds/room404-demo.json`                                                                 |
| Residents and homes (apartment id or shared room id), selected per world                               | `configs/characters/residents*.json` via `configs/game.json`                                       |
| Facade, structure, door, window and floor-finish colours; procedural prop colours; cutaway stub height | `configs/art/palette.json` (`architecture`, `floors`, `props`)                                     |
| Camera modes and director shots (`exterior`, `apartment`, …)                                           | `configs/cameras/default.json`                                                                     |
| Daily activities, door timing and schedules                                                            | `configs/characters/routines.json`                                                                 |
| Sunrise/sunset interpolation and occupancy light policy                                                | `configs/lighting/day-night.json`                                                                  |
| Ambient effects and graphics presets                                                                   | `configs/art/effects.json`, `configs/presentation/quality.json`                                    |

## 2. Spatial hierarchy

The hierarchy runs complex → building → floor → shared corridor (gallery) → apartment → room → furniture → interaction slot.

- **Floor:** `elevation`, `height` (slab to slab) and `slab`. Consecutive floors must satisfy `elevation[i+1] = elevation[i] + height[i]`; this is validated.
- **Room:** an axis-aligned rectangle (`position` is the floor-local minimum corner, `size` is `[w, interior h, d]`).
  - Interior height is at most `height − slab`.
  - Rooms on the same floor must not overlap. This is checked in 2D.
- **Apartment:** a floor `units[]` entry `{ id, template, x, z, entranceTo }`.
  - It expands to the rooms `<id>-<key>`, the internal doors, and one entrance door to `entranceTo` (a shared room).
  - It also registers `apartments[]` with a number (`apt-404` → `404`).
  - Each unit picks paint and decor by `hash(id)`. Optional `unit.paint`, `unit.door`, and `unit.variants[roomKey]` override paint index, entrance style and furnishing variant. A template room can declare `variants[]` (`objects`, `paint`, `floorFinish`, `label`); absent variants reuse the same furniture in every unit. Current `ktt-404.json` has no room-level variants configured.
- **Public rooms** are rooms without `apartment`: gallery, stairs, lobby, shops, guard room, courtyard and roof. Only the owning residents may enter apartment rooms; the simulation enforces this.

## 3. Dimensions (meters)

| Element                         | Value                                                                                      | Spec range              |
| ------------------------------- | ------------------------------------------------------------------------------------------ | ----------------------- |
| Ground floor height             | 3.4                                                                                        | taller, commercial      |
| Residential floor height        | 3.0                                                                                        | 2.9–3.2                 |
| Slab                            | 0.2                                                                                        | 0.15–0.22               |
| Exterior / interior wall        | 0.22 / 0.12                                                                                | 0.18–0.25 / 0.10–0.15   |
| Gallery (shared corridor) depth | 1.6                                                                                        | 1.5–1.8                 |
| Unit depth                      | 5.2                                                                                        | 6.5–9 (see assumptions) |
| Unit width                      | studio 4.0 (narrow 3.6), one-bed 8.4 incl. balcony, family 9.2 incl. balcony, Room 404 3.6 | 4.2–5.5 per bay         |
| Door / entrance                 | 0.9 × 2.1 (internal 0.7–0.8)                                                               | 2.0–2.2 high            |
| Balcony / loggia depth          | 1.2 (at the building ends)                                                                 | 0.9–1.4                 |
| Railing / parapet               | 1.05 / 1.0                                                                                 | —                       |
| U-stair core                    | 2.6 × 5.2, front landing 1.2, mid landing 1.0, risers ≈ 0.17                               | —                       |

## 4. Construction rules (`construction: "procedural"`)

**Walls**

- Each room edge is an `Edge`: `wall` (default), `open`, `railing`, `shopfront`, `parapet` or `none`.
- A shared edge becomes **one** interior wall centred on the line. An unshared edge becomes an exterior wall placed outside the rectangle, so interiors keep their full size.
- `open` beats a _default_ edge, but an edge declared explicitly on the other side beats `open`. This is how the stair housing keeps its walls next to an open roof terrace.

**Doors** (`floor.doors[]`)

- `between: [roomA, roomB | "exterior"]`, `at` = coordinate along the shared wall.
- A door must lie on a wall between those rooms and must not overlap another opening.
- Doors on side walls (walls running along Z) sit at the rooms' shared lane `z`.

**Windows** (`room.windows[]`)

- `side`, `at` (room-local), `sill`, `height`, `style`: `grille` (security bars on the public side), `plain` or `vent` (louvres).

**Stairs**

- Rooms with the same `stairwell` id on consecutive floors produce a U-stair. The up flight runs on the left half (front → mid landing) and the return flight on the right half (mid landing → next floor's front landing).
- The slab above is opened behind the front landing.
- An enclosed room on the roof gets a cap slab.

**Navigation**

- Each room has a walking lane (`laneZ`).
- Doors and open edges create door nodes linked to both lanes.
- Stairs add `stair:*` nodes: front landing → mid landing → front landing above. Stair edges walk at `STAIR_SPEED`.
- Interaction slots and spots attach to their room's lane.

**Furniture**

- The footprint must stay inside the room.
- Floor-standing solid pieces must also keep half an interior wall of clearance (6 cm). Wall-mounted pieces may touch the wall face.

## 5. Validation (build fails with a list of issues)

Validation fails on any of the following:

- unknown assets or procedural props
- room overlap, or an invalid size or lane
- a room taller than its floor
- floor elevation mismatch
- a door with no wall between its rooms, or overlapping openings
- solid furniture within 0.7 m of a door (blocked doorway)
- a window without a wall
- stairwell rooms with different footprints, or too shallow for a U-stair
- furniture outside a room or in a wall
- a furniture approach that crosses other furniture
- the walking lane blocked
- an apartment with no rooms, or no entrance from shared circulation
- any nav node unreachable from the main entrance (the lobby). This also ensures every apartment, every floor and the roof are reachable.

`tests/architecture.test.ts` covers each failure class plus the private-apartment invariant and legacy-snapshot migration.

## 6. Rendering: visibility, never topology

The geometry is always complete (facade included).

**View modes**

| View mode           | What is shown                                                                                                                             |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `exterior`          | full facade                                                                                                                               |
| `cutaway` (default) | camera-facing walls that have a room behind them are cut to a stub (`palette.architecture.stub`), and wall-mounted props on them hide too |
| `circulation`       | cutaway plus the nav overlay: walk edges, stair edges, doors, anchors, street spots                                                       |

**Camera modes**

- `building`, `exterior`, `floor`, `apartment`, `room`, `follow`, `auto`.
- Floor, apartment and room modes hide floors above the focus.

Collision and navigation never depend on the view.

**URL parameters:** `view=exterior|cutaway|circulation`, `camera=apartment&apartment=201`, `world=<id>`. In the studio, key `v` cycles the view.

## 7. Materials

- Walls are vertex coloured: each face takes the paint of the room it faces, or the facade colour (#DFD0AE) outside, and lower faces carry slight grime.
- Window frames are green (#687E70); grilles and railings are teal-grey. Door styles are wood, old wood (Room 404) and metal.
- Floors are canvas-drawn finishes selected by room type from `configs/art/palette.json` (`floors`). Optional room `floorFinish` chooses another palette key; without configured overrides, rooms of the same type share a finish. Patterns: gạch bông, tile, terrazzo or concrete.
- Slab edges are light concrete; there are no black outlines.
- At night, windows of lit rooms glow and neighbour blocks show scattered lit windows.

## 8. Assumptions and limitations

- **Units are wider and shallower than real KTT units** (depth 5.2 m rather than 6.5–9 m). Rooms of a unit sit side by side along the facade so that every room is visible in a frontal cutaway. Balconies sit at the building ends where the camera can see them, not on the street facade.
- **Character scale:** Kenney chibi characters are about 1.3 m tall against 2.1 m doors. Rigged characters are not rescaled (no destructive transforms); the camera uses contextual close-ups (`apartment`, `follow`) instead.
- **Procedural props** (`proc:*`) are engine-authored low-poly stand-ins with no external license. Real assets to replace them are tracked in `assets/manifests/missing-assets.json`.
- **Kenney double bed** (2.58 m wide) is scaled to 0.75 in the family template to reach a realistic size. This scaling is declared in config.
- **Snapshot migration:** restoring a snapshot from another world or layout re-homes agents to their configured homes and emits `recovered` events with `migrated …`. Residents missing from the snapshot are spawned, and no agent is dropped.

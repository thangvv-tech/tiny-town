# ROOM404 visual redesign (2026-12) — historical snapshot

This document records the earlier `room404-demo` visual redesign. The **current default world is `ktt-404`**, with different geometry, lighting, effects, and auto graphics quality; performance and limitations below are not current benchmarks. For the current architecture see [architecture-standard.md](architecture-standard.md), and for the current code path see [architecture.md](architecture.md).

Direction: **Cozy Cinematic Miniature 3D**, a warm cross-section dollhouse in a Vietnamese street.
Evidence: `artifacts/visual-review/{before,after}/` (same seed `review`, hours, cameras, 1080x1920 / 1600x900) plus
`compare-*.png` side-by-sides and `stats.json` per run. To regenerate: `node scripts/visual-review.ts after --gpu`.

## Audit of the baseline (verified on screenshots)

| Problem                                                       | Cause found                                                                                                       |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Building filled ~1/3 of the 9:16 frame; huge pale-green "sky" | Not sky: the 260 m ground plane behind the building, seen by the elevated ortho camera, fogged                    |
| Flat, washed-out interiors by day                             | Sun came from _behind_ the building (azimuth 120-245 deg), so the slabs shaded every room; high hemi + env + ACES |
| Random pastel colours                                         | Per-room pastel wall tints (mint, butter, blush, lavender) + pack defaults (salmon sofas, blue sofas)             |
| Rooms like a showroom, little purpose                         | 1-3 pieces per room, no wall decor, no room types beyond apartments                                               |
| Weak architecture                                             | Thin light-grey slab edges, no columns or facade, bare stairwells (28 % of the facade)                            |
| Blue-grey band under the ground floor                         | Kenney road tiles seen from above, unreadable                                                                     |
| Neighbour towers taller than the subject                      | Skyline scaled above our roofline                                                                                 |
| Follow shot too tight (4.5 m)                                 | Only the resident visible                                                                                         |
| LIVE mode had no presentation layer                           | No brand, clock, weather, events or onboarding                                                                    |
| Operator UI = generic dashboard panel                         | Narrow 9:16 viewport, stacked form controls                                                                       |

## What changed

**Scene composition** (`configs/worlds/room404-demo.json`, still config-driven): 5 levels. Ground floor: Quán phở
Cô Ba (stove, hood, stools, bowls, fan, PHỞ sign), Tạp hóa 404 (shelves, counter, drinks fridge, boxes), lobby +
security post (counter, CCTV TV, BẢO VỆ sign). Floor 2: bedroom, living room, bathroom. Floor 3: home office, kitchen

- dining, corridor. Floor 4: **Phòng 404** (dim, flickering blue/red light, TV on a stool-table, boxes, crooked
  frames), community room (sofa, TV, speaker, plastic stools). Rooftop: benches, plants, washer, AC condensers,
  railing, ROOM404 sign on the stair housing. Street: sidewalk stools/table in front of the phở shop, facade AC units,
  lamps, a sedan. Engine rule added: pieces mounted above 1 m (fans, shelves, hoods) don't block walking.

**Architecture** (`Structure`, derived from the layout, no hardcoded positions): slate cut faces on slabs and
columns at every room boundary, plaster side walls with slate cut strip, sidewalk + road, rooftop railings.

**Materials**: palette families (`configs/art/palette.json`) recolour pack materials by name at load; matte
normalisation; tints now reach upholstery. Result: one wood, one terracotta, one sage across all packs.

**Lighting/rendering**: sun from the cutaway side; lower ambient; PBR Neutral tone mapping; sky gradient; ground
limited behind the skyline; street lamps; emissive signs with bloom; GTAO; MSAA; contact-shadow decals under
residents; deterministic evening rain (streaks, fog, wet ground, lower sun). Quality presets `low|medium|high`.

**Camera**: 12 deg elevation, -9 deg yaw, yaw-aware fit, safe bands for HUD/platform overlays, wider follow shot,
event camera (new visitor 8 s, gifts building shot).

**LIVE HUD** (`ui/LiveHud.tsx`): wordmark + tagline, sim clock, rendered weather, resident/visitor counts, shot
caption from real state (who, activity, room), arrival and gift toasts (deduplicated), rotating onboarding that
describes what live events really do, legibility scrims, configurable safe zones. No voting/countdown: the
simulation has no such data yet.

**Operator Studio**: toolbar / hierarchy / viewport / inspector / log layout; room and resident inspectors; weather,
time and quality controls; 9:16 frame overlay; server status. All earlier controls kept (save, OBS link, nav graph).

**Asset Studio**: shared tokens and fonts, accessible category buttons, grid density S/M/L, license and processing
badges on cards, wide-object preview framing fix. Pipeline untouched.

**Design system**: `apps/shared/tokens.css` (palette, Be Vietnam Pro + Manrope bundled via @fontsource under OFL,
spacing, radius, elevation, motion, focus ring, reduced motion), inline SVG icon set (`apps/game/src/ui/icons.tsx`).

## Performance (AMD Radeon 880M integrated GPU, Chromium ANGLE/GL, 1080x1920, DPR 1)

| Shot                                                                       | Draw calls / frame | Triangles / frame | FPS                                               |
| -------------------------------------------------------------------------- | ------------------ | ----------------- | ------------------------------------------------- |
| Before: building LIVE                                                      | 968                | 51 k              | 60 (vsync-capped; uncapped baseline not recorded) |
| After, high (manual preset at that time): building LIVE day / night / rain | 916-918            | 158-162 k         | 82-84 uncapped                                    |
| After, medium (MSAA + bloom)                                               | 463                | 79 k              | 161                                               |
| After, low                                                                 | 450                | 79 k              | 266                                               |
| After, room close-up day / night                                           | 368 / 475          | 77 k / 95 k       | 88                                                |
| After, resident close-up                                                   | 661                | 130 k             | 69                                                |

Counts include every pass (main, shadow, GTAO normals). Static batching cut the redesigned scene from 3,706 to 918
draw calls per frame. Triangles roughly tripled: more furniture plus GTAO re-rendering normals; `medium` drops GTAO.

## Tests

`pnpm test` 46/46 (new: weather determinism, lighting gradient, safe-band framing, presentation configs, mounted
pieces vs walking lane). `pnpm test:e2e` 3/3 (adds Operator hierarchy -> inspector, LIVE HUD + no buttons in OBS).
`pnpm typecheck`, `pnpm lint`, `pnpm build` clean.

## Known limitations

- Missing detailed Vietnamese props (scooters, laundry, water tank, curtains, altar...): `assets/manifests/missing-assets.json`. Procedural scooters/steam/fans/screens were added later; this list reflects the older visual baseline.
  Stand-ins are listed there; signs are procedural canvas panels, not authored models.
- Kenney Mini Characters stay chunky and small in the full-building shot; names appear in close shots, for visitors
  and for the featured resident only.
- Single-material Kenney atlases (neighbour buildings, roads, KayKit) can't be recoloured per part; neighbours stay
  muted with tint only.
- Window glow is seen from inside only (cutaway); no exterior facade with lit windows.
- GTAO + 2x DPR on `high` is the costly path; on weaker GPUs use `?quality=medium`.
- FPS above comes from one integrated AMD GPU on Linux; Apple Silicon was not measured.

# Architecture

```
assets/manifests/sources.json ──► tools/asset-pipeline ──► assets/processed/*.glb + assets/manifests/registry.json
                                                                       │
configs/worlds/*.json ──► world-engine.buildWorld(config, registry) ──► WorldLayout (pieces, slabs, lights, signs, slots, nav graph)
configs/characters/{residents,routines}.json ─┐                       │
                                               ▼                        ▼
                               simulation-engine.Simulation (fixed 0.1 s steps, seeded, serializable)
                                               │  snapshots + commands + observations
          apps/game (React Three Fiber) ◄──────┘  renders layout + agents, camera, lighting
          apps/server (Fastify + node:sqlite) ◄── snapshots, mock live SSE, agent command/state relay
          apps/asset-studio ◄── registry browser, 3D inspection, character generator, missing-asset report
```

## Packages

| Package                        | Responsibility                                                                                                                                     | Depends on                                                              |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `@scene-kit/asset-core`        | Zod schemas (sources, downloads, registry, appearance, LiveEvent), `AssetRegistry` queries, seeded PRNG                                            | zod                                                                     |
| `@scene-kit/world-engine`      | World config schema, validation against the registry, layout generation, nav graph + A*                                                            | asset-core                                                              |
| `@scene-kit/character-engine`  | Canonical animation map, appearance generation/restore; `./three`: GLB loader (meshopt), `AnimationController`, character assembly, authored clips | asset-core, three                                                       |
| `@scene-kit/simulation-engine` | Deterministic resident simulation, reservations, recovery, snapshots, live-event handling, mock live source                                        | asset-core, world-engine                                                |
| `tools/asset-pipeline`         | discover/download/import/optimize/validate/thumbnails/report                                                                                       | glTF Transform, meshoptimizer, sharp, gltf-validator, yauzl, Playwright |

Camera and lighting live in `apps/game/src/scene` (only one consumer; no separate package yet).

## Separation of concerns

- **World configuration**: JSON only (`configs/worlds`), selected by `configs/game.json` or `?world=`. Room404/KTT 404 is a sample config, never an engine identifier. UI branding, mock live text, character selection and rig validation also read config files. No building-specific positions in React components.
- **Procedural construction** (`construction: "procedural"`, e.g. `ktt-404`): walls/openings/U-stairs/railings generated from room topology in `world-engine/src/architecture.ts`; apartments expanded from templates (`templates.ts`). Standard: [architecture-standard.md](architecture-standard.md).
- **Runtime world state**: `Simulation` (agents, reservations, clock, RNG state). Plain data; `snapshot()`/`restore()`.
- **Scene rendering**: React components read layout + simulation state each frame and interpolate.
- **Simulation logic**: game starts a 50 ms timer with fixed 0.1 s steps and bounded catch-up (50 steps) **after** snapshot restore. It keeps running when OBS throttles rendering. Daily behavior comes from weighted schedules in `configs/characters/routines.json`; external agents can override it with validated JSON commands. No LLM is bundled.

## World config essentials

- Room origin = room min corner; objects are room-local meters, rotation radians, `+Z` is the open (camera) side.
- Legacy `room404-demo`: modules define walls via `walls.back[]` / `walls.left` / `walls.right` on a 2 m grid.
- Procedural `ktt-404`: room rectangles and `edges`, `windows`, floor `doors[]`, apartment templates/units and `stairwell` generate walls, openings and U-stairs. Slab openings come from stairs. `exterior.spots` connect the street.
- Slabs have per-room top material; procedural floor finish defaults by room type in `configs/art/palette.json`, optional `floorFinish` selects another palette key.
- Validation checks unknown asset ids, overlapping rooms, dimensions, door/window placement, furniture clearance, interaction approaches and disconnected nav nodes. Details: [architecture-standard.md](architecture-standard.md).

## Navigation

Generated graph: each room has a center node on the walking lane; doorways between adjacent rooms become nodes;
interaction points and spots get a perpendicular approach from the lane; stairs are edges between floors. Agents
only move along graph edges, which is how "never through walls" is enforced (tested).

## Simulation states

`IDLE, WALKING, SITTING, INTERACTING, RESTING, AWAY`. Interaction slots are exclusive; scheduled activities select reachable slots/nodes under room privacy rules. Residents sleep/commute by time, guard uses configured patrol points. Door leaves open when an agent approaches and close after a configured delay. Recovery rehomes an agent on missing path or 90 s walking watchdog and emits `recovered`. `ai` control mode waits for commands rather than daily schedules ([agents.md](agents.md)).

## Live events (TikTok boundary)

`LiveEvent { id, source, type, userId, username, timestamp, payload }`. Phase 1 handles `join` (spawns a visitor,
max 6, who leaves after 1-2 min), `like` (wave), `comment` (speech bubble, 60 chars), `gift` (everyone waves).
Sources: `MockLiveEventSource` (deterministic), server SSE `/api/live/stream`, and `POST /api/live/events` for a
future adapter. All inputs are Zod-validated at the boundary. No TikTok connectivity is implemented.

## Server API

| Method | Path                             | Purpose                                                   |
| ------ | -------------------------------- | --------------------------------------------------------- |
| GET    | `/api/health`                    | liveness                                                  |
| POST   | `/api/snapshots`                 | store a validated `SimSnapshot` (keeps last 20 per world) |
| GET    | `/api/snapshots/latest?worldId=` | latest snapshot                                           |
| POST   | `/api/live/events`               | inject a validated `LiveEvent`                            |
| GET    | `/api/live/stream`               | SSE: live events plus agent commands                      |
| GET    | `/api/agents/schema`             | JSON Schema of the command contract                       |
| POST   | `/api/agents/commands`           | relay one or up to 50 validated commands to open games    |
| POST   | `/api/agents/state`              | browser pushes observations and command results           |
| GET    | `/api/agents/state`              | latest world state and recent results                     |
| GET    | `/api/agents/:id`                | one agent's latest observation and results                |

Binds to 127.0.0.1 only. No API authentication: do not expose this server to the Internet ([publishing.md](publishing.md)).

## Rendering (game)

- `scene/Building.tsx`: batched static models by floor/material, PBR slab tops, procedural street and facade; cutaway hides floors above selected focus.
- `scene/Architecture.tsx`: procedural walls/stairs/props, merged vertex-coloured geometry, animated instanced door leaves and shader window glow.
- `scene/RoomLights.tsx`, `scene/Ambient.tsx`: occupancy-driven room lights, fixed point-light pool; configurable fans/screens/steam/traffic by quality preset.
- `scene/Lighting.tsx`: sun/hemi/fill and single HDRI, smooth keyframe interpolation and dawn/dusk sky glow; fog and rain.
- `scene/Effects.tsx`: compositor only when preset enables passes (MSAA, optional GTAO/bloom).
- `framing.ts`: yaw/elevation-aware ortho fit with presentation safe bands (unit-tested).
- `ui/LiveHud.tsx` (LIVE), `ui/Overlay.tsx` (Operator Studio panes), shared tokens `apps/shared/tokens.css`.

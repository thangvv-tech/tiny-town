# Animal asset report

## Curated collection

| Species | Registry ID | Source / author | License | Category | Optimized GLB | Triangles | Clips |
|---|---|---|---|---|---:|---:|---|
| Cat | `animals.vuena-animals.animal-cat` | [Vuena Free Low-Poly Animals](https://github.com/Vuena/free-low-poly-animals-cc0), Vuena | CC0-1.0 | pets | 677 KB | 9,640 | idle, walk, run, jump, eat, sit, sleep, attack, call, hit, death |
| Dog (Husky) | `animals.quaternius-ultimate.husky` | [Quaternius Ultimate Animated Animal Pack](https://quaternius.com/packs/ultimateanimatedanimals.html), Quaternius | CC0-1.0 | pets | 558 KB | 1,920 | Idle, Walk, Gallop, Eating, attack, death, jump variants |
| Cow | `animals.quaternius-ultimate.cow` | [Quaternius Ultimate Animated Animal Pack](https://quaternius.com/packs/ultimateanimatedanimals.html), Quaternius | CC0-1.0 | livestock | 596 KB | 2,450 | Idle, Walk, Gallop, Eating, attacks, death, jump variants |
| Deer (Stag) | `animals.quaternius-ultimate.stag` | [Quaternius Ultimate Animated Animal Pack](https://quaternius.com/packs/ultimateanimatedanimals.html), Quaternius | CC0-1.0 | wildlife | 563 KB | 3,670 | Idle, Walk, Gallop, Eating, attacks, death, jump variants |
| Fox | `animals.vuena-animals.animal-fox` | [Vuena Free Low-Poly Animals](https://github.com/Vuena/free-low-poly-animals-cc0), Vuena | CC0-1.0 | wildlife | 651 KB | 9,800 | idle, walk, run, jump, eat, sit, sleep, attack, call, hit, death |
| Owl | `animals.vuena-animals.animal-owl` | [Vuena Free Low-Poly Animals](https://github.com/Vuena/free-low-poly-animals-cc0), Vuena | CC0-1.0 | birds | 568 KB | 10,584 | idle, walk, fly, jump, eat, sit, sleep, attack, call, hit, death |

`pnpm assets:report` is source of truth for generated paths, measured bounds, exact bytes, and validator results. Quaternius archive bundled `License.txt` says `CC0 1.0 Universal (CC0 1.0) Public Domain Dedication`; voluntary credit remains in `assets/licenses/ATTRIBUTION.md`.

## Import and integration

- Downloaded Ultimate Animated Animals public archive to isolated `/tmp/animals-dl/quaternius-ultimate/`; verified bundled license before intake.
- Selected only Husky, Cow, Stag. Source GLTF preserved skeletons and clips. No whole-pack import.
- Existing importer wraps skinned models at bottom-center pivot. `unitScale: 0.3` yields measured animal heights: Husky 0.957 m, Cow 1.376 m, Stag 1.613 m. Relative scale fits 1.3–1.5 m Kenney residents and 2.1 m doors.
- Existing standard optimizer ran dedup, prune, resample, meshopt. Before/after: Husky 2.92 MB / 558 KB, Cow 2.97 MB / 596 KB, Stag 3.08 MB / 563 KB. Each validates with 0 errors and 1 existing-style warning.
- Added per-species Quaternius rig-family references. No humanoid retargeting. Semantic mapping recognizes `Eating` as `eat` and `Gallop` as `run`; renderer chooses declared clip, otherwise semantic idle, then first actual clip. Simulation movement remains separate from clips.
- Existing registry, Catalog search/category filter, thumbnail renderer, GLB renderer, world-editor place/transform/delete/session save-load/undo-redo paths handle animals. No animal behavior or AI added.

## Coverage and gaps

P0 complete: dog, cat.

P0 gaps: rabbit, hamster, chicken, rooster, chick, duck, duckling, goose, pig, goat, sheep, water buffalo.

P1 complete: fox, owl. P1 gaps: pigeon, sparrow, parrot, squirrel, rat, crow, goldfish, koi, fish, turtle, frog.

P2 complete: deer, fox, owl. P2 gaps: butterfly, bee, dragonfly, monkey, boar.

Rejected candidates:

| Candidate | Result |
|---|---|
| Quaternius Farm Animal Pack | Public archive downloaded and CC0 license verified. Archive has FBX/OBJ/Blend only; Blender absent on host, so no GLB conversion. Not imported. |
| Remaining Ultimate Animated Animals models | Source GLTF valid and CC0, but not canonical target species selected here. Kept out to avoid whole-pack junk. |
| OpenGameArt Animal Pack Vol.2, Cute Fish, Kenney Cube Pets, Vertexcat, Left It Running, heyheythere | Not imported. No verified downloaded asset from these candidates in this change; no license or source claim made. |

## Visual validation

Temporary Hẻm Nắng exterior placed Husky, Cow, and Stag beside existing residents, building, trees, road, and props. Actual game renderer captured day scene, then temporary production scene objects were removed.

- `/Users/thangvv/Works/Freelancer/tiny-town/docs/screenshots/animals-catalog.png`
- `/Users/thangvv/Works/Freelancer/tiny-town/docs/screenshots/animals-cow-detail.png`
- `/Users/thangvv/Works/Freelancer/tiny-town/docs/screenshots/animals-hem-nang-day.png`

Game capture had two expected API proxy 502s because server was offline; local mock scene rendered. Night capture was not retained: game UI has no direct night toggle, and no server-backed time control was available during capture.

## Verification

- `pnpm assets:import --only quaternius.ultimate-animated-animals`
- `pnpm assets:optimize --only quaternius.ultimate-animated-animals`
- `pnpm assets:validate` — 826 files, 0 with errors.
- `pnpm assets:thumbnails --force` — 829/829 rendered.
- `pnpm assets:report` — registry v15, 833 assets.
- Focused animal tests — 3 files, 12 tests passed.
- Full `pnpm test` — passed. See final command output for exact suite count.
